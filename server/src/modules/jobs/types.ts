import { z } from 'zod'
import type { BackgroundJob, PrismaClient } from '../../generated/prisma/client.ts'
import type { RealtimeHub } from '../realtime/hub.ts'

/** Registered background job types. Payloads are strict and bounded. */
export const JOB_TYPES = ['notification.deliver', 'sos.expire', 'inventory.expiry_check', 'operational.alerts'] as const
export type JobType = (typeof JOB_TYPES)[number]

export const JOB_PAYLOAD_SCHEMAS = {
  'notification.deliver': z.object({ notificationId: z.string().uuid() }).strict(),
  'sos.expire': z.object({ requestId: z.string().uuid() }).strict(),
  'inventory.expiry_check': z.object({ bankId: z.string().uuid() }).strict(),
  'operational.alerts': z.object({ bankId: z.string().uuid() }).strict(),
} as const

export function isJobType(value: unknown): value is JobType {
  return typeof value === 'string' && (JOB_TYPES as readonly string[]).includes(value)
}

/** A failure that must not be retried (for example a provider that is NOT_CONFIGURED). */
export class NonRetryableJobError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.name = 'NonRetryableJobError'
    this.code = code
  }
}

export interface JobContext {
  job: BackgroundJob
  client: PrismaClient
  hub: RealtimeHub | null
  now: () => Date
  isFinalAttempt: boolean
}

export type JobResult = Record<string, unknown> | void

export interface JobDefinition {
  run: (ctx: JobContext) => Promise<JobResult>
  onDeadLetter?: (ctx: JobContext, errorCode: string) => Promise<void>
}

export type JobDefinitions = Partial<Record<JobType, JobDefinition>>

/** Safe error code only; raw error text is never stored or audited. */
export function jobErrorCode(error: unknown): string {
  if (error instanceof NonRetryableJobError) return error.code.slice(0, 60)
  return 'JOB_FAILED'
}
