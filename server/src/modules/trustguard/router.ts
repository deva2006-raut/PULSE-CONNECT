import { Router, type Request, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import { createRateLimiter } from '../../middleware/rateLimit.ts'
import { listRuleDefinitions } from './rules.ts'
import {
  trustGuardFlagIdParamSchema,
  trustGuardFlagListQuerySchema,
  trustGuardReviewSchema,
  trustGuardUserIdParamSchema,
} from './schemas.ts'
import {
  assessUserRisk,
  getTrustFlagDetail,
  getTrustGuardOverview,
  listTrustFlags,
  reviewTrustFlag,
  runTrustGuardScan,
  type TrustGuardActor,
} from './service.ts'

export interface TrustGuardRouterDeps {
  client: PrismaClient
  authenticate?: RequestHandler
  // Scan limit per admin: `false` turns it off, or override window/limit.
  rateLimit?: { windowMs?: number; limit?: number } | false
  now?: () => Date
}

function currentActor(req: Request): TrustGuardActor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return { userId: req.auth.userId, roles: req.auth.roles }
}

/**
 * TrustGuard admin API. Every route requires authentication and the database
 * permission `flags.review` (seeded on Super Admin only by default). No route
 * changes an account, SOS request, session or inventory record.
 */
export function createTrustGuardRouter(deps: TrustGuardRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const now = () => deps.now?.() ?? new Date()

  router.use(authenticate)
  router.use(requirePermission('flags.review'))

  const scanLimiter: RequestHandler =
    deps.rateLimit === false
      ? (_req, _res, next) => next()
      : createRateLimiter({
          windowMs: deps.rateLimit?.windowMs ?? 5 * 60 * 1000,
          limit: deps.rateLimit?.limit ?? 5,
          keyGenerator: req => req.auth?.userId ?? 'anonymous',
        })

  router.get('/overview', async (_req, res) => {
    res.json({ overview: await getTrustGuardOverview(client, now()) })
  })

  router.get('/rules', (_req, res) => {
    res.json({ rules: listRuleDefinitions() })
  })

  router.post('/scan', scanLimiter, async (req, res) => {
    const result = await runTrustGuardScan(client, currentActor(req), requestMeta(req), { now: now() })
    res.status(201).json({ scan: result })
  })

  router.get('/flags', async (req, res) => {
    const query = parseInput(trustGuardFlagListQuerySchema, { ...req.query })
    res.json(await listTrustFlags(client, query))
  })

  router.get('/flags/:id', async (req, res) => {
    const { id } = parseInput(trustGuardFlagIdParamSchema, req.params)
    res.json(await getTrustFlagDetail(client, id))
  })

  router.post('/flags/:id/review', async (req, res) => {
    const { id } = parseInput(trustGuardFlagIdParamSchema, req.params)
    const input = parseInput(trustGuardReviewSchema, req.body)
    const result = await reviewTrustFlag(client, currentActor(req), id, input, requestMeta(req), { now: now() })
    res.json(result)
  })

  router.get('/risk/:userId', async (req, res) => {
    const { userId } = parseInput(trustGuardUserIdParamSchema, req.params)
    res.json({ risk: await assessUserRisk(client, userId, { now: now() }) })
  })

  return router
}
