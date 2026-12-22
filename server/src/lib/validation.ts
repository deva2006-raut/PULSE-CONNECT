import type { z } from 'zod'
import { AppError } from './errors.ts'

/**
 * Validates input with a Zod schema. On failure throws a 400 with field paths
 * and messages only (never the rejected values).
 */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input)
  if (!result.success) {
    const details = result.error.issues.map(issue => ({
      path: issue.path.join('.') || '(body)',
      message: issue.message,
    }))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', details)
  }
  return result.data
}
