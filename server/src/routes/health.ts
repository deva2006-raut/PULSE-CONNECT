import { Router } from 'express'
import { env } from '../config/env.ts'

const startedAt = Date.now()

export const healthRouter = Router()

// Liveness probe. Readiness (database + Redis checks) is added in Phase 2.
healthRouter.get('/', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'pulse-connect-api',
    version: '0.1.0',
    mode: env.APP_MODE,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  })
})
