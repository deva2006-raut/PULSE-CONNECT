import { Router } from 'express'
import { env } from '../config/env.ts'
import { checkDatabase, type DatabaseCheck } from '../lib/health.ts'

const startedAt = Date.now()
const SERVICE_NAME = 'pulse-connect-api'
const SERVICE_VERSION = '0.1.0'

export interface HealthRouterDeps {
  checkDatabase?: DatabaseCheck
}

export function createHealthRouter(deps: HealthRouterDeps = {}): Router {
  const runDatabaseCheck = deps.checkDatabase ?? checkDatabase
  const router = Router()

  // Liveness plus a live database status. Always 200 so orchestrators keep the process alive.
  router.get('/', async (_req, res) => {
    const database = await runDatabaseCheck()
    res.json({
      status: database.status === 'up' ? 'ok' : 'degraded',
      service: SERVICE_NAME,
      version: SERVICE_VERSION,
      mode: env.APP_MODE,
      database,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    })
  })

  // Readiness: 200 only when the API can serve requests that need the database.
  router.get('/ready', async (_req, res) => {
    const database = await runDatabaseCheck()
    const ready = database.status === 'up'
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      service: SERVICE_NAME,
      version: SERVICE_VERSION,
      mode: env.APP_MODE,
      checks: { database },
      timestamp: new Date().toISOString(),
    })
  })

  return router
}
