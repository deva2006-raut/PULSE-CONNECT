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
import { linkStaffSchema } from '../requests/schemas.ts'
import { linkHospitalStaff } from '../requests/service.ts'
import { listUsers, updateUserRoles, updateUserStatus } from '../users/service.ts'

export interface AdminRouterDeps {
  client: PrismaClient
}

export function createAdminRouter(deps: AdminRouterDeps): Router {
  const { client } = deps
  const router = Router()
  router.use(createAuthenticate(client), requirePermission('users.manage'))

  router.get('/users', async (req, res) => {
    const query = parseInput(adminListUsersQuerySchema, { ...req.query })
    const result = await listUsers(client, query)
    res.json(result)
  })

  router.patch('/users/:id/status', async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(adminSetStatusSchema, req.body)
    const user = await updateUserStatus(client, req.auth.userId, id, input.status, requestMeta(req))
    res.json({ user })
  })

  router.patch('/users/:id/roles', async (req, res) => {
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

  return router
}
