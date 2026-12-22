import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { clearRefreshCookie, readCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from '../../lib/cookies.ts'
import { AppError } from '../../lib/errors.ts'
import { parseInput } from '../../lib/validation.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import {
  createRateLimiter,
  DEFAULT_AUTH_RATE_LIMIT,
  type AuthRateLimitOptions,
} from '../../middleware/rateLimit.ts'
import { getProfile } from '../users/service.ts'
import {
  listSessions,
  loginUser,
  logoutSession,
  refreshSession,
  registerUser,
  revokeAllSessions,
  revokeSession,
} from './service.ts'
import { idParamSchema, loginSchema, registerSchema } from './schemas.ts'

export interface AuthRouterDeps {
  client: PrismaClient
  // `false` turns auth rate limits off (used by most tests). Values override defaults.
  rateLimit?: AuthRateLimitOptions | false
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)

  const limits = deps.rateLimit === false ? null : { ...DEFAULT_AUTH_RATE_LIMIT, ...deps.rateLimit }
  const registerLimiter = limits && createRateLimiter({ windowMs: limits.windowMs, limit: limits.registerLimit })
  const loginLimiter = limits && createRateLimiter({ windowMs: limits.windowMs, limit: limits.loginLimit })
  const refreshLimiter = limits && createRateLimiter({ windowMs: limits.windowMs, limit: limits.refreshLimit })

  router.post('/register', ...(registerLimiter ? [registerLimiter] : []), async (req, res) => {
    const input = parseInput(registerSchema, req.body)
    const result = await registerUser(client, input, requestMeta(req))
    res.status(201).json(result)
  })

  router.post('/login', ...(loginLimiter ? [loginLimiter] : []), async (req, res) => {
    const input = parseInput(loginSchema, req.body)
    const result = await loginUser(client, input, requestMeta(req))
    setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt)
    res.json({
      accessToken: result.accessToken,
      tokenType: 'Bearer',
      expiresIn: result.expiresIn,
      user: result.user,
    })
  })

  router.post('/refresh', ...(refreshLimiter ? [refreshLimiter] : []), async (req, res) => {
    const raw = readCookie(req, REFRESH_COOKIE_NAME)
    try {
      const result = await refreshSession(client, raw, requestMeta(req))
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt)
      res.json({
        accessToken: result.accessToken,
        tokenType: 'Bearer',
        expiresIn: result.expiresIn,
        user: result.user,
      })
    } catch (error) {
      clearRefreshCookie(res)
      throw error
    }
  })

  router.post('/logout', async (req, res) => {
    const raw = readCookie(req, REFRESH_COOKIE_NAME)
    await logoutSession(client, raw, requestMeta(req))
    clearRefreshCookie(res)
    res.json({ status: 'logged_out' })
  })

  router.get('/me', authenticate, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const user = await getProfile(client, req.auth.userId)
    res.json({ user })
  })

  router.get('/sessions', authenticate, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const items = await listSessions(client, req.auth.userId)
    res.json({ items })
  })

  router.delete('/sessions', authenticate, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const revoked = await revokeAllSessions(client, req.auth.userId, requestMeta(req))
    clearRefreshCookie(res)
    res.json({ revoked })
  })

  router.delete('/sessions/:id', authenticate, async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
    const { id } = parseInput(idParamSchema, req.params)
    await revokeSession(client, req.auth.userId, id, requestMeta(req))
    res.json({ status: 'revoked' })
  })

  return router
}
