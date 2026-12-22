import { rateLimit } from 'express-rate-limit'
import type { RequestHandler } from 'express'

export interface RateLimiterOptions {
  windowMs: number
  limit: number
  skipSuccessfulRequests?: boolean
}

export interface AuthRateLimitOptions {
  windowMs?: number
  loginLimit?: number
  registerLimit?: number
  refreshLimit?: number
}

export const DEFAULT_AUTH_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  loginLimit: 10,
  registerLimit: 5,
  refreshLimit: 60,
} as const

/** Rate limiter with the standard PULSE CONNECT error shape. */
export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' },
        requestId: req.id,
      })
    },
  })
}
