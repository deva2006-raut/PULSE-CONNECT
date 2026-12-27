import type { PrismaClient } from '../../generated/prisma/client.ts'
import { logger } from '../../lib/logger.ts'
import type { RealtimeHub } from '../realtime/hub.ts'
import { claimDueJobs, enqueueScheduledWork, processJob, recoverStaleJobs } from './queue.ts'
import { isJobType, type JobDefinition, type JobDefinitions } from './types.ts'

export interface JobRunnerOptions {
  client: PrismaClient
  definitions: JobDefinitions
  now?: () => Date
  intervalMs?: number
  batchSize?: number
  maxAttempts?: number
  retryBaseMs?: number
  lockTtlMs?: number
  getHub?: () => RealtimeHub | null
  onError?: (error: unknown) => void
}

export interface TickSummary {
  enqueued: number
  claimed: number
  succeeded: number
  retried: number
  deadLettered: number
}

/**
 * Polling job runner. One process runs it; multiple instances are safe because
 * jobs are claimed atomically (PENDING -> RUNNING) and every insert is deduped.
 */
export class JobRunner {
  private readonly client: PrismaClient
  private readonly definitions: JobDefinitions
  private readonly now: () => Date
  private readonly intervalMs: number
  private readonly batchSize: number
  private readonly maxAttempts: number
  private readonly retryBaseMs: number
  private readonly lockTtlMs: number
  private readonly getHub?: () => RealtimeHub | null
  private readonly onError: (error: unknown) => void
  private timer: ReturnType<typeof setInterval> | null = null
  private ticking = false

  constructor(options: JobRunnerOptions) {
    this.client = options.client
    this.definitions = options.definitions
    this.now = options.now ?? (() => new Date())
    this.intervalMs = options.intervalMs ?? 15_000
    this.batchSize = options.batchSize ?? 20
    this.maxAttempts = options.maxAttempts ?? 3
    this.retryBaseMs = options.retryBaseMs ?? 30_000
    this.lockTtlMs = options.lockTtlMs ?? 300_000
    this.getHub = options.getHub
    this.onError =
      options.onError ??
      (error => logger.warn({ reason: error instanceof Error ? error.name : 'unknown' }, 'Background job tick failed'))
  }

  async tick(): Promise<TickSummary> {
    const summary: TickSummary = { enqueued: 0, claimed: 0, succeeded: 0, retried: 0, deadLettered: 0 }
    if (this.ticking) return summary
    this.ticking = true
    try {
      const nowDate = this.now()
      await recoverStaleJobs(this.client, { now: nowDate, lockTtlMs: this.lockTtlMs })
      summary.enqueued = await enqueueScheduledWork({ client: this.client, now: this.now, maxAttempts: this.maxAttempts })
      const claimed = await claimDueJobs(this.client, { now: nowDate, limit: this.batchSize })
      summary.claimed = claimed.length
      for (const job of claimed) {
        if (!isJobType(job.type)) {
          await this.markUnregistered(job.id, job.type, 'UNKNOWN_JOB_TYPE')
          summary.deadLettered += 1
          continue
        }
        const definition: JobDefinition | undefined = this.definitions[job.type]
        if (!definition) {
          await this.markUnregistered(job.id, job.type, 'HANDLER_NOT_REGISTERED')
          summary.deadLettered += 1
          continue
        }
        const outcome = await processJob(this.client, job, definition, {
          now: nowDate,
          retryBaseMs: this.retryBaseMs,
          hub: this.getHub ? this.getHub() : undefined,
        })
        if (outcome === 'SUCCEEDED') summary.succeeded += 1
        else if (outcome === 'RETRIED') summary.retried += 1
        else summary.deadLettered += 1
      }
      return summary
    } catch (error) {
      this.onError(error)
      return summary
    } finally {
      this.ticking = false
    }
  }

  private async markUnregistered(jobId: string, type: string, errorCode: string): Promise<void> {
    await this.client.backgroundJob.update({
      where: { id: jobId },
      data: { status: 'DEAD_LETTER', lockedAt: null, lastError: errorCode },
    })
    logger.warn({ jobType: type === '' ? 'unknown' : type.slice(0, 60), errorCode }, 'Background job moved to dead letter')
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      void this.tick().catch(this.onError)
    }, this.intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
