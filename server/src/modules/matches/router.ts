import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import { declineMatchSchema, idParamSchema } from '../requests/schemas.ts'
import { listDonorMatches, respondToMatch } from '../requests/service.ts'

export interface MatchesRouterDeps {
  client: PrismaClient
}

export function createMatchesRouter(deps: MatchesRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)
  const donorOnly = requirePermission('matches.respond')

  router.get('/', authenticate, donorOnly, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const result = await listDonorMatches(client, req.auth)
    res.json(result)
  })

  router.post('/:id/accept', authenticate, donorOnly, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const result = await respondToMatch(client, req.auth, id, 'ACCEPT', undefined, requestMeta(req))
    res.json(result)
  })

  router.post('/:id/decline', authenticate, donorOnly, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(declineMatchSchema, req.body ?? {})
    const result = await respondToMatch(client, req.auth, id, 'DECLINE', input.reason, requestMeta(req))
    res.json(result)
  })

  return router
}
