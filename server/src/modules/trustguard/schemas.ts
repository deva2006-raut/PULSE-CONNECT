import { z } from 'zod'
import { ALL_RULE_IDS, FLAG_SEVERITIES, FLAG_STATUSES, REVIEW_DECISIONS } from './service-constants.ts'

export const trustGuardFlagIdParamSchema = z.object({ id: z.string().uuid() }).strict()
export const trustGuardUserIdParamSchema = z.object({ userId: z.string().uuid() }).strict()

export const trustGuardFlagListQuerySchema = z
  .object({
    status: z.enum(FLAG_STATUSES).optional(),
    severity: z.enum(FLAG_SEVERITIES).optional(),
    rule: z.enum(ALL_RULE_IDS).optional(),
    userId: z.string().uuid().optional(),
    requestId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().uuid().optional(),
  })
  .strict()

export const trustGuardReviewSchema = z
  .object({
    decision: z.enum(REVIEW_DECISIONS),
    notes: z
      .string()
      .trim()
      .min(3, 'Review notes must be at least 3 characters.')
      .max(600, 'Review notes must be 600 characters or fewer.'),
  })
  .strict()
