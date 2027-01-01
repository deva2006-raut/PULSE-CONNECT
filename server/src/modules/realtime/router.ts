import { Router, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import { REALTIME_WS_PATH } from './server.ts'
import type { RealtimeHub } from './hub.ts'

export interface RealtimeRouterDeps {
  client: PrismaClient
  getHub: () => RealtimeHub | null
  authenticate?: RequestHandler
  ticketLimitPerMinute?: number
  now?: () => number
}

/** Short in-memory rate limit for ticket issuance, keyed by user id. */
function createTicketLimiter(limit: number) {
  const buckets = new Map<string, number[]>()
  return (userId: string, nowMs: number): boolean => {
    const recent = (buckets.get(userId) ?? []).filter(time => nowMs - time < 60_000)
    if (recent.length >= limit) {
      buckets.set(userId, recent)
      return false
    }
    recent.push(nowMs)
    buckets.set(userId, recent)
    if (buckets.size > 5000) {
      const oldest = buckets.keys().next().value
      if (oldest) buckets.delete(oldest)
    }
    return true
  }
}

export function createRealtimeRouter(deps: RealtimeRouterDeps): Router {
  const { client, getHub } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const allowTicket = createTicketLimiter(deps.ticketLimitPerMinute ?? 60)
  const now = deps.now ?? (() => Date.now())

  router.use(authenticate)

  router.post('/ticket', (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const hub = getHub()
    if (!hub || !hub.enabled) throw new AppError(503, 'REALTIME_UNAVAILABLE', 'Real-time updates are not available.')
    if (!allowTicket(req.auth.userId, now())) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many real-time connection requests. Try again shortly.')
    }
    const ticket = hub.issueTicket(req.auth.userId)
    if (!ticket) throw new AppError(503, 'REALTIME_UNAVAILABLE', 'Real-time updates are not available.')
    res.json({
      ticket,
      expiresInSeconds: hub.ticketTtlSeconds,
      path: REALTIME_WS_PATH,
      tenantId: hub.tenantId,
      heartbeatMs: hub.heartbeatMs,
    })
  })

  router.get('/status', (_req, res) => {
    const hub = getHub()
    const status = hub ? hub.status() : null
    res.json({
      status: status && status.enabled ? 'LIVE' : 'UNAVAILABLE',
      transport: 'websocket',
      tenantId: status?.tenantId ?? null,
      redis: status?.redis ?? 'NOT_CONFIGURED',
      redisHealth: status?.redisHealth ?? null,
      heartbeatMs: status?.heartbeatMs ?? null,
      staleAfterSeconds: status?.staleAfterSeconds ?? null,
      pushProvider: 'NOT_CONFIGURED',
    })
  })

  return router
}
