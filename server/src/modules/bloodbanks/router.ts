import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import {
  getBloodBankProfile,
  linkOrgStaff,
  listMyBloodBanks,
  listOrgStaff,
  registerBloodBank,
  updateBloodBankProfile,
  updateOrgStaff,
  type Actor,
} from '../facilities/service.ts'
import {
  linkOrgStaffSchema,
  registerBloodBankSchema,
  staffParamsSchema,
  updateBloodBankSchema,
  updateOrgStaffSchema,
} from '../facilities/schemas.ts'
import { getBloodBankDashboard } from '../inventory/service.ts'
import { idParamSchema } from '../requests/schemas.ts'

export interface BloodBanksRouterDeps {
  client: PrismaClient
}

function currentActor(req: Express.Request): Actor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return req.auth
}

export function createBloodBanksRouter(deps: BloodBanksRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)

  router.post('/register', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const input = parseInput(registerBloodBankSchema, req.body)
    const result = await registerBloodBank(client, actor, input, requestMeta(req))
    res.status(201).json(result)
  })

  router.get('/mine', authenticate, requirePermission('bloodbanks.manage.own'), async (req, res) => {
    const actor = currentActor(req)
    const result = await listMyBloodBanks(client, actor)
    res.json(result)
  })

  router.get('/:id', authenticate, async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const result = await getBloodBankProfile(client, currentActor(req), id)
    res.json(result)
  })

  router.patch('/:id', authenticate, requirePermission('bloodbanks.manage.own'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(updateBloodBankSchema, req.body)
    const result = await updateBloodBankProfile(client, actor, id, input, requestMeta(req))
    res.json(result)
  })

  router.get('/:id/dashboard', authenticate, requirePermission('bloodbanks.manage.own'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const result = await getBloodBankDashboard(client, actor, id, requestMeta(req))
    res.json(result)
  })

  router.get('/:id/staff', authenticate, requirePermission('bloodbank_staff.manage'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const result = await listOrgStaff(client, actor, 'BLOOD_BANK', id)
    res.json(result)
  })

  router.post('/:id/staff', authenticate, requirePermission('bloodbank_staff.manage'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(linkOrgStaffSchema, req.body)
    const result = await linkOrgStaff(client, actor, 'BLOOD_BANK', id, input, requestMeta(req))
    res.status(201).json(result)
  })

  router.patch('/:id/staff/:staffId', authenticate, requirePermission('bloodbank_staff.manage'), async (req, res) => {
    const actor = currentActor(req)
    const params = parseInput(staffParamsSchema, req.params)
    const input = parseInput(updateOrgStaffSchema, req.body)
    const result = await updateOrgStaff(client, actor, 'BLOOD_BANK', params.id, params.staffId, input, requestMeta(req))
    res.json(result)
  })

  return router
}
