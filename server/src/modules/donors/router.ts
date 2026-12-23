import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import {
  getDonorCard,
  getDonorProfile,
  listDonorConsents,
  listDonorDonations,
  setDonorConsent,
  updateDonorAvailability,
  type DonorActor,
} from './service.ts'
import { availabilityUpdateSchema, consentUpdateSchema, donationListQuerySchema } from './schemas.ts'

export interface DonorsRouterDeps {
  client: PrismaClient
}

function currentActor(req: Express.Request): DonorActor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return req.auth
}

export function createDonorsRouter(deps: DonorsRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)
  const canManageSelf = requirePermission('donors.manage.self')

  router.get('/me', authenticate, canManageSelf, async (req, res) => {
    res.json(await getDonorProfile(client, currentActor(req)))
  })

  router.patch('/me/availability', authenticate, canManageSelf, async (req, res) => {
    const input = parseInput(availabilityUpdateSchema, req.body)
    res.json(await updateDonorAvailability(client, currentActor(req), input.availability, requestMeta(req)))
  })

  router.get('/me/consents', authenticate, canManageSelf, async (req, res) => {
    res.json(await listDonorConsents(client, currentActor(req)))
  })

  router.post('/me/consents', authenticate, canManageSelf, async (req, res) => {
    const input = parseInput(consentUpdateSchema, req.body)
    res.json(await setDonorConsent(client, currentActor(req), input, requestMeta(req)))
  })

  router.get('/me/donations', authenticate, canManageSelf, async (req, res) => {
    const query = parseInput(donationListQuerySchema, { ...req.query })
    res.json(await listDonorDonations(client, currentActor(req), query.limit))
  })

  router.get('/me/card', authenticate, canManageSelf, async (req, res) => {
    res.json(await getDonorCard(client, currentActor(req)))
  })

  return router
}
