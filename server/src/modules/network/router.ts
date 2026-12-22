import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import { networkAvailabilityQuerySchema } from '../transfers/schemas.ts'
import { getNetworkAvailability } from '../transfers/service.ts'

export interface NetworkRouterDeps {
  client: PrismaClient
}

/** Verified hospital network and aggregate blood component availability. */
export function createNetworkRouter(deps: NetworkRouterDeps): Router {
  const { client } = deps
  const router = Router()

  router.get(
    '/availability',
    createAuthenticate(client),
    requirePermission('transfers.manage'),
    async (req, res) => {
      const query = parseInput(networkAvailabilityQuerySchema, { ...req.query })
      const result = await getNetworkAvailability(client, query)
      res.json(result)
    },
  )

  return router
}
