import { Router, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { env } from '../../config/env.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import { createRateLimiter } from '../../middleware/rateLimit.ts'
import {
  cancelRequest,
  confirmRequest,
  createSos,
  escalateRequest,
  expireRequest,
  fulfillRequest,
  getRequestDetail,
  getRequestMatches,
  getRequestTimeline,
  listRequests,
  startMatching,
  verifyRequest,
  type Actor,
} from './service.ts'
import {
  cancelRequestSchema,
  createRequestSchema,
  expireRequestSchema,
  fulfillRequestSchema,
  idParamSchema,
  idempotencyKeySchema,
  requestListQuerySchema,
} from './schemas.ts'

export interface RequestsRouterDeps {
  client: PrismaClient
  // Per-user SOS creation limit: `false` disables it (tests), or override window/limit.
  rateLimit?: { windowMs?: number; limit?: number } | false
}

function currentActor(req: Express.Request): Actor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return req.auth
}

export function createRequestsRouter(deps: RequestsRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)

  const limiter =
    deps.rateLimit === false
      ? null
      : createRateLimiter({
          windowMs: deps.rateLimit?.windowMs ?? 60 * 60 * 1000,
          limit: deps.rateLimit?.limit ?? env.SOS_CREATE_LIMIT_PER_HOUR,
          keyGenerator: req => req.auth?.userId ?? 'anonymous',
        })
  const createGuard: RequestHandler[] = limiter ? [limiter] : []

  router.post('/', authenticate, ...createGuard, requirePermission('requests.create'), async (req, res) => {
    const actor = currentActor(req)
    const header = req.header('idempotency-key')
    const { key } = parseInput(idempotencyKeySchema, { key: header })
    const input = parseInput(createRequestSchema, req.body)
    const result = await createSos(client, actor, input, key, requestMeta(req))
    res.status(result.idempotent ? 200 : 201).json({ request: result.request, idempotent: result.idempotent })
  })

  router.get('/', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const query = parseInput(requestListQuerySchema, { ...req.query })
    const result = await listRequests(client, actor, query)
    res.json(result)
  })

  router.get('/:id', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const request = await getRequestDetail(client, actor, id)
    res.json({ request })
  })

  router.get('/:id/timeline', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const items = await getRequestTimeline(client, actor, id)
    res.json({ items })
  })

  router.get('/:id/matches', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const items = await getRequestMatches(client, actor, id)
    res.json({ items })
  })

  router.post('/:id/verify', authenticate, requirePermission('requests.verify'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const request = await verifyRequest(client, actor, id, requestMeta(req))
    res.json({ request })
  })

  router.post('/:id/matching', authenticate, requirePermission('requests.coordinate'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const request = await startMatching(client, actor, id, requestMeta(req))
    res.json({ request })
  })

  router.post('/:id/escalate', authenticate, requirePermission('requests.coordinate'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const request = await escalateRequest(client, actor, id, requestMeta(req))
    res.json({ request })
  })

  router.post('/:id/confirm', authenticate, requirePermission('requests.coordinate'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const request = await confirmRequest(client, actor, id, requestMeta(req))
    res.json({ request })
  })

  router.post('/:id/fulfill', authenticate, requirePermission('requests.coordinate'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(fulfillRequestSchema, req.body)
    const request = await fulfillRequest(client, actor, id, input.unitsFulfilled, requestMeta(req))
    res.json({ request })
  })

  router.post('/:id/cancel', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(cancelRequestSchema, req.body ?? {})
    const request = await cancelRequest(client, actor, id, input.reason, requestMeta(req))
    res.json({ request })
  })

  router.post('/:id/expire', authenticate, requirePermission('requests.coordinate'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    parseInput(expireRequestSchema, req.body ?? {})
    const request = await expireRequest(client, actor, id, requestMeta(req))
    res.json({ request })
  })

  return router
}
