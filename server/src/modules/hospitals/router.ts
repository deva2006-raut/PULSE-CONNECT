import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import { hospitalListQuerySchema } from '../requests/schemas.ts'
import { listVerifiedHospitals } from '../requests/service.ts'

export interface HospitalsRouterDeps {
  client: PrismaClient
}

export function createHospitalsRouter(deps: HospitalsRouterDeps): Router {
  const { client } = deps
  const router = Router()

  // Verified directory only, minimal public fields. Requires an authenticated session.
  router.get('/', createAuthenticate(client), async (req, res) => {
    const query = parseInput(hospitalListQuerySchema, { ...req.query })
    const result = await listVerifiedHospitals(client, query)
    res.json(result)
  })

  return router
}
