import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import {
  getHospitalDashboard,
  getHospitalProfile,
  linkOrgStaff,
  listHospitalRequests,
  listMyHospitals,
  listOrgStaff,
  registerHospital,
  updateHospitalProfile,
  updateOrgStaff,
  type Actor,
} from '../facilities/service.ts'
import {
  hospitalRequestsQuerySchema,
  linkOrgStaffSchema,
  registerHospitalSchema,
  staffParamsSchema,
  updateHospitalSchema,
  updateOrgStaffSchema,
} from '../facilities/schemas.ts'
import { hospitalListQuerySchema, idParamSchema } from '../requests/schemas.ts'
import { listVerifiedHospitals } from '../requests/service.ts'

export interface HospitalsRouterDeps {
  client: PrismaClient
}

function currentActor(req: Express.Request): Actor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return req.auth
}

export function createHospitalsRouter(deps: HospitalsRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)

  // Verified public directory, minimal fields. Requires an authenticated session.
  router.get('/', authenticate, async (req, res) => {
    const query = parseInput(hospitalListQuerySchema, { ...req.query })
    const result = await listVerifiedHospitals(client, query)
    res.json(result)
  })

  // Any authenticated account can submit a hospital registration for verification.
  router.post('/register', authenticate, async (req, res) => {
    const actor = currentActor(req)
    const input = parseInput(registerHospitalSchema, req.body)
    const result = await registerHospital(client, actor, input, requestMeta(req))
    res.status(201).json(result)
  })

  router.get('/mine', authenticate, requirePermission('hospitals.manage.own'), async (req, res) => {
    const result = await listMyHospitals(client, currentActor(req))
    res.json(result)
  })

  router.get('/:id', authenticate, async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const result = await getHospitalProfile(client, currentActor(req), id)
    res.json(result)
  })

  router.patch('/:id', authenticate, requirePermission('hospitals.manage.own'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(updateHospitalSchema, req.body)
    const result = await updateHospitalProfile(client, actor, id, input, requestMeta(req))
    res.json(result)
  })

  router.get('/:id/dashboard', authenticate, requirePermission('hospitals.manage.own'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const result = await getHospitalDashboard(client, actor, id)
    res.json(result)
  })

  // Incoming requests for authorized staff of this hospital only.
  router.get('/:id/requests', authenticate, requirePermission('hospitals.manage.own'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const query = parseInput(hospitalRequestsQuerySchema, { ...req.query })
    const result = await listHospitalRequests(client, actor, id, query)
    res.json(result)
  })

  router.get('/:id/staff', authenticate, requirePermission('hospital_staff.manage'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const result = await listOrgStaff(client, actor, 'HOSPITAL', id)
    res.json(result)
  })

  router.post('/:id/staff', authenticate, requirePermission('hospital_staff.manage'), async (req, res) => {
    const actor = currentActor(req)
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(linkOrgStaffSchema, req.body)
    const result = await linkOrgStaff(client, actor, 'HOSPITAL', id, input, requestMeta(req))
    res.status(201).json(result)
  })

  router.patch('/:id/staff/:staffId', authenticate, requirePermission('hospital_staff.manage'), async (req, res) => {
    const actor = currentActor(req)
    const params = parseInput(staffParamsSchema, req.params)
    const input = parseInput(updateOrgStaffSchema, req.body)
    const result = await updateOrgStaff(client, actor, 'HOSPITAL', params.id, params.staffId, input, requestMeta(req))
    res.json(result)
  })

  return router
}
