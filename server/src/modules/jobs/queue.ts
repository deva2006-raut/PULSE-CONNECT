import type { BackgroundJob, Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { logger } from '../../lib/logger.ts'
import { writeAuditLog } from '../../services/auditLog.ts'
import { getRealtimeHub } from '../realtime/publisher.ts'
import { jobErrorCode, JOB_PAYLOAD_SCHEMAS, NonRetryableJobError, type JobDefinition, type JobType } from './types.ts'


const CLOSED_SOS_STATUSES = ['FULFILLED', 'CANCELLED', 'EXPIRED'] as const
const RETRY_CAP_MS = 60 * 60 * 1000

async function auditSafe(client: PrismaClient, input: Parameters<typeof writeAuditLog>[0]): Promise<void> {
  try {
    await writeAuditLog(input, client)
  } catch {
    // Audit failures must not stop job processing.
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}

export interface EnqueueJobInput {
  type: JobType
  payload: Record<string, unknown>
  dedupeKey?: string
  entityId?: string
  runAt?: Date
  maxAttempts?: number
}

/**
 * Adds a job once per dedupe key. Re-enqueueing the same work is a no-op, so a
 * retry or a second scheduler tick can never create duplicate work.
 */
export async function enqueueJob(
  client: PrismaClient,
  input: EnqueueJobInput,
  defaults: { maxAttempts?: number; now?: Date } = {},
): Promise<{ job: BackgroundJob; created: boolean }> {
  const schema = JOB_PAYLOAD_SCHEMAS[input.type]
  const parsed = schema.safeParse(input.payload)
  if (!parsed.success) throw new Error(`Invalid payload for job ${input.type}.`)
  if (input.dedupeKey) {
    const existing = await client.backgroundJob.findUnique({ where: { dedupeKey: input.dedupeKey } })
    if (existing) return { job: existing, created: false }
  }
  const rawMax = input.maxAttempts ?? defaults.maxAttempts ?? 3
  const maxAttempts = Math.min(10, Math.max(1, Math.trunc(rawMax)))
  const runAt = input.runAt ?? defaults.now ?? new Date()
  try {
    const job = await client.backgroundJob.create({
      data: {
        type: input.type,
        dedupeKey: input.dedupeKey ?? null,
        entityId: input.entityId ?? null,
        payload: parsed.data as Prisma.InputJsonValue,
        status: 'PENDING',
        attempts: 0,
        maxAttempts,
        runAt,
      },
    })
    return { job, created: true }
  } catch (error) {
    if (isUniqueViolation(error) && input.dedupeKey) {
      const existing = await client.backgroundJob.findUnique({ where: { dedupeKey: input.dedupeKey } })
      if (existing) return { job: existing, created: false }
    }
    throw error
  }
}

/** Atomically claims due PENDING jobs. A job can only be claimed by one worker. */
export async function claimDueJobs(
  client: PrismaClient,
  options: { now: Date; limit?: number },
): Promise<BackgroundJob[]> {
  const candidates = await client.backgroundJob.findMany({
    where: { status: 'PENDING', runAt: { lte: options.now } },
    orderBy: [{ runAt: 'asc' }, { id: 'asc' }],
    take: options.limit ?? 20,
  })
  const claimed: BackgroundJob[] = []
  for (const job of candidates) {
    const result = await client.backgroundJob.updateMany({
      where: { id: job.id, status: 'PENDING' },
      data: { status: 'RUNNING', lockedAt: options.now, attempts: { increment: 1 } },
    })
    if (result.count === 1) {
      claimed.push({ ...job, status: 'RUNNING', lockedAt: options.now, attempts: job.attempts + 1 })
    }
  }
  return claimed
}

/** Jobs stuck in RUNNING after a worker crash are retried or dead-lettered. */
export async function recoverStaleJobs(
  client: PrismaClient,
  options: { now: Date; lockTtlMs: number },
): Promise<number> {
  const cutoff = new Date(options.now.getTime() - options.lockTtlMs)
  const stale = await client.backgroundJob.findMany({
    where: { status: 'RUNNING', lockedAt: { lt: cutoff } },
    take: 20,
    orderBy: [{ lockedAt: 'asc' }],
  })
  let recovered = 0
  for (const job of stale) {
    const dead = job.attempts >= job.maxAttempts
    const changed = await client.backgroundJob.updateMany({
      where: { id: job.id, status: 'RUNNING' },
      data: dead
        ? { status: 'DEAD_LETTER', lockedAt: null, lastError: 'WORKER_TIMEOUT' }
        : { status: 'PENDING', lockedAt: null, lastError: 'WORKER_TIMEOUT', runAt: options.now },
    })
    if (changed.count !== 1) continue
    recovered += 1
    await auditSafe(client, {
      actorId: null,
      actorRole: 'SYSTEM',
      action: dead ? 'BACKGROUND_JOB_DEAD_LETTERED' : 'BACKGROUND_JOB_RETRY_SCHEDULED',
      entityType: 'BackgroundJob',
      entityId: job.id,
      metadata: { jobId: job.id, type: job.type, attempts: job.attempts, errorCode: 'WORKER_TIMEOUT' },
    })
  }
  return recovered
}

export type JobOutcome = 'SUCCEEDED' | 'RETRIED' | 'DEAD_LETTER'

/** Runs one claimed job with bounded retries, backoff and dead-letter handling. */
export async function processJob(
  client: PrismaClient,
  job: BackgroundJob,
  definition: JobDefinition,
  options: { now: Date; retryBaseMs: number; hub?: ReturnType<typeof getRealtimeHub> },
): Promise<JobOutcome> {
  const ctx = {
    job,
    client,
    hub: options.hub !== undefined ? options.hub : getRealtimeHub(),
    now: () => options.now,
    isFinalAttempt: job.attempts >= job.maxAttempts,
  }
  try {
    const result = await definition.run(ctx)
    await client.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: 'SUCCEEDED',
        lockedAt: null,
        lastError: null,
        result: (result ?? {}) as Prisma.InputJsonValue,
      },
    })
    await auditSafe(client, {
      actorId: null,
      actorRole: 'SYSTEM',
      action: 'BACKGROUND_JOB_SUCCEEDED',
      entityType: 'BackgroundJob',
      entityId: job.id,
      metadata: { jobId: job.id, type: job.type, attempts: job.attempts },
    })
    return 'SUCCEEDED'
  } catch (error) {
    const code = jobErrorCode(error)
    const dead = error instanceof NonRetryableJobError || job.attempts >= job.maxAttempts
    if (dead) {
      await client.backgroundJob.update({
        where: { id: job.id },
        data: { status: 'DEAD_LETTER', lockedAt: null, lastError: code.slice(0, 500) },
      })
      try {
        await definition.onDeadLetter?.(ctx, code)
      } catch (handlerError) {
        logger.warn({ jobType: job.type, reason: jobErrorCode(handlerError) }, 'Dead-letter handler failed')
      }
      await auditSafe(client, {
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'BACKGROUND_JOB_DEAD_LETTERED',
        entityType: 'BackgroundJob',
        entityId: job.id,
        metadata: { jobId: job.id, type: job.type, attempts: job.attempts, errorCode: code },
      })
      return 'DEAD_LETTER'
    }
    const delay = Math.min(options.retryBaseMs * 2 ** Math.max(0, job.attempts - 1), RETRY_CAP_MS)
    await client.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: 'PENDING',
        lockedAt: null,
        lastError: code.slice(0, 500),
        runAt: new Date(options.now.getTime() + delay),
      },
    })
    await auditSafe(client, {
      actorId: null,
      actorRole: 'SYSTEM',
      action: 'BACKGROUND_JOB_RETRY_SCHEDULED',
      entityType: 'BackgroundJob',
      entityId: job.id,
      metadata: { jobId: job.id, type: job.type, attempts: job.attempts, errorCode: code },
    })
    return 'RETRIED'
  }
}

export interface JobSchedulerContext {
  client: PrismaClient
  now: () => Date
  maxAttempts?: number
}

/**
 * Adds due work for the scheduler: queued notification deliveries, SOS requests
 * past their needed-by time, daily inventory expiry checks and daily
 * operational alerts. Every insert is idempotent through a dedupe key.
 */
export async function enqueueScheduledWork(ctx: JobSchedulerContext): Promise<number> {
  const { client, now } = ctx
  const nowDate = now()
  const dateKey = nowDate.toISOString().slice(0, 10)
  let created = 0

  const queued = await client.notification.findMany({
    where: { status: 'QUEUED' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 50,
    select: { id: true },
  })
  for (const notification of queued) {
    const result = await enqueueJob(
      client,
      {
        type: 'notification.deliver',
        payload: { notificationId: notification.id },
        dedupeKey: `notification:${notification.id}:deliver`,
        entityId: notification.id,
      },
      { maxAttempts: ctx.maxAttempts ?? 3, now: nowDate },
    )
    if (result.created) created += 1
  }

  const dueRequests = await client.bloodRequest.findMany({
    where: { status: { notIn: [...CLOSED_SOS_STATUSES] }, neededBy: { lt: nowDate } },
    orderBy: [{ neededBy: 'asc' }],
    take: 25,
    select: { id: true },
  })
  for (const request of dueRequests) {
    const result = await enqueueJob(
      client,
      {
        type: 'sos.expire',
        payload: { requestId: request.id },
        dedupeKey: `sos:${request.id}:expire`,
        entityId: request.id,
      },
      { maxAttempts: 2, now: nowDate },
    )
    if (result.created) created += 1
  }

  const banks = await client.bloodBank.findMany({ select: { id: true }, orderBy: { id: 'asc' }, take: 100 })
  for (const bank of banks) {
    const expiry = await enqueueJob(
      client,
      {
        type: 'inventory.expiry_check',
        payload: { bankId: bank.id },
        dedupeKey: `inventory:expiry:${bank.id}:${dateKey}`,
        entityId: bank.id,
      },
      { maxAttempts: 2, now: nowDate },
    )
    if (expiry.created) created += 1
    const alerts = await enqueueJob(
      client,
      {
        type: 'operational.alerts',
        payload: { bankId: bank.id },
        dedupeKey: `operational:alerts:${bank.id}:${dateKey}`,
        entityId: bank.id,
      },
      { maxAttempts: 2, now: nowDate },
    )
    if (alerts.created) created += 1
  }

  return created
}
