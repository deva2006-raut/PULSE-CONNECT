import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import { updateProfileSchema } from '../auth/schemas.ts'
import { getProfile, updateProfile } from './service.ts'

export interface UsersRouterDeps {
  client: PrismaClient
}

export function createUsersRouter(deps: UsersRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)

  router.get('/me', authenticate, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const user = await getProfile(client, req.auth.userId)
    res.json({ user })
  })

  router.patch('/me', authenticate, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const input = parseInput(updateProfileSchema, req.body)
    const user = await updateProfile(client, req.auth.userId, input.fullName, requestMeta(req))
    res.json({ user })
  })

  return router
}
