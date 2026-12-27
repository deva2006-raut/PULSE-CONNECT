import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import {
  adminListUsersQuerySchema,
  adminSetRolesSchema,
  adminSetStatusSchema,
  idParamSchema,
} from '../auth/schemas.ts'
import {
  adminFacilityListQuerySchema,
  verifyFacilitySchema,
} from '../facilities/schemas.ts'
import { listAdminFacilities, reviewFacilityVerification } from '../facilities/service.ts'
import { linkStaffSchema } from '../requests/schemas.ts'
import { linkHospitalStaff } from '../requests/service.ts'
import { listUsers, updateUserRoles, updateUserStatus } from '../users/service.ts'

export interface AdminRouterDeps {
  client: PrismaClient
}

export function createAdminRouter(deps: AdminRouterDeps): Router {
  const { client } = deps
  const router = Router()
  router.use(createAuthenticate(client))

  // --- User administration (users.manage) ---
  router.get('/users', requirePermission('users.manage'), async (req, res) => {
    const query = parseInput(adminListUsersQuerySchema, { ...req.query })
    const result = await listUsers(client, query)
    res.json(result)
  })

  router.patch('/users/:id/status', requirePermission('users.manage'), async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(adminSetStatusSchema, req.body)
    const user = await updateUserStatus(client, req.auth.userId, id, input.status, requestMeta(req))
    res.json({ user })
  })

  router.patch('/users/:id/roles', requirePermission('users.manage'), async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(adminSetRolesSchema, req.body)
    const user = await updateUserRoles(client, req.auth.userId, id, input.roles, requestMeta(req))
    res.json({ user })
  })

  // Links an account as active hospital staff so it can verify and coordinate SOS requests.
  router.post(
    '/hospitals/:id/staff',
    requirePermission('hospital_staff.manage'),
    async (req, res) => {
      if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
      const { id } = parseInput(idParamSchema, req.params)
      const input = parseInput(linkStaffSchema, req.body)
      const result = await linkHospitalStaff(client, req.auth, id, input, requestMeta(req))
      res.status(201).json(result)
    },
  )

  // --- Facility verification review (verifications.review) ---
  router.get('/hospitals', requirePermission('verifications.review'), async (req, res) => {
    const query = parseInput(adminFacilityListQuerySchema, { ...req.query })
    const result = await listAdminFacilities(client, 'HOSPITAL', query)
    res.json(result)
  })

  router.get('/blood-banks', requirePermission('verifications.review'), async (req, res) => {
    const query = parseInput(adminFacilityListQuerySchema, { ...req.query })
    const result = await listAdminFacilities(client, 'BLOOD_BANK', query)
    res.json(result)
  })

  router.post('/hospitals/:id/verification', requirePermission('verifications.review'), async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(verifyFacilitySchema, req.body)
    const result = await reviewFacilityVerification(client, req.auth, 'HOSPITAL', id, input, requestMeta(req))
    res.json(result)
  })

  router.post('/blood-banks/:id/verification', requirePermission('verifications.review'), async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(verifyFacilitySchema, req.body)
    const result = await reviewFacilityVerification(client, req.auth, 'BLOOD_BANK', id, input, requestMeta(req))
    res.json(result)
  })

  // --- Background job status metadata (users.manage) ---
  router.get('/jobs', requirePermission('users.manage'), async (_req, res) => {
    const jobs = await client.backgroundJob.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: {
        id: true,
        type: true,
        entityId: true,
        status: true,
        attempts: true,
        maxAttempts: true,
        runAt: true,
        lockedAt: true,
        lastError: true,
        createdAt: true,
        updatedAt: true,
      },
    })
    res.json({
      items: jobs.map(job => ({
        ...job,
        runAt: job.runAt.toISOString(),
        lockedAt: job.lockedAt?.toISOString() ?? null,
        createdAt: job.createdAt.toISOString(),
        updatedAt: job.updatedAt.toISOString(),
      })),
      notice: 'Background job metadata only. Job payloads are not exposed.',
    })
  })

  return router
}
