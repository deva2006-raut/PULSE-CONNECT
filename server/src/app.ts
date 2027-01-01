import cors from 'cors'
import express, { type Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import { env } from './config/env.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import type { DatabaseCheck } from './lib/health.ts'
import { prisma } from './lib/prisma.ts'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.ts'
import { requestId } from './middleware/requestId.ts'
import type { AuthRateLimitOptions } from './middleware/rateLimit.ts'
import { createAdminRouter } from './modules/admin/router.ts'
import { createAnalyticsRouter } from './modules/analytics/router.ts'
import { createAssistantRouter } from './modules/assistant/router.ts'
import { createAuthRouter } from './modules/auth/router.ts'
import { createBloodBanksRouter } from './modules/bloodbanks/router.ts'
import { createDocumentsRouter } from './modules/documents/router.ts'
import { createDonorsRouter } from './modules/donors/router.ts'
import {
  createCampaignsRouter,
  createCommandCenterRouter,
  createDigitalTwinRouter,
  createResourceRouter,
} from './modules/ecosystem/router.ts'
import { createHospitalsRouter } from './modules/hospitals/router.ts'
import { createInventoryRouter } from './modules/inventory/router.ts'
import { createMatchesRouter } from './modules/matches/router.ts'
import { createNetworkRouter } from './modules/network/router.ts'
import { createNotificationsRouter } from './modules/notifications/router.ts'
import { createRealtimeRouter } from './modules/realtime/router.ts'
import type { RealtimeHub } from './modules/realtime/hub.ts'
import { getRealtimeHub } from './modules/realtime/publisher.ts'
import { createRequestsRouter } from './modules/requests/router.ts'
import { createTransfersRouter } from './modules/transfers/router.ts'
import { createTrustGuardRouter } from './modules/trustguard/router.ts'
import { createUsersRouter } from './modules/users/router.ts'
import { docsRouter } from './routes/docs.ts'
import { createHealthRouter } from './routes/health.ts'

export interface AppOptions {
  // Tests can inject a database check. Production uses the real PostgreSQL check.
  checkDatabase?: DatabaseCheck
  // Tests can inject an isolated Prisma client (test schema). Production uses the shared client.
  prisma?: PrismaClient
  // Auth rate limits: `false` turns them off, or override the default limits.
  authRateLimit?: AuthRateLimitOptions | false
  // Per-user SOS creation limit: `false` turns it off, or override window/limit.
  requestRateLimit?: { windowMs?: number; limit?: number } | false
  // Per-user AI message limit: `false` turns it off, or override window/limit.
  assistantRateLimit?: { windowMs?: number; limit?: number } | false
  // Per-admin TrustGuard scan limit: `false` turns it off, or override window/limit.
  trustGuardRateLimit?: { windowMs?: number; limit?: number } | false
  // Milestone I: realtime hub used by the ticket endpoint. Omit to use the process hub.
  realtimeHub?: RealtimeHub | null
}

export function createApp(options: AppOptions = {}): Express {
  const app = express()
  const client = options.prisma ?? prisma

  app.disable('x-powered-by')
  app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false)
  app.use(requestId)
  app.use(helmet())
  app.use(
    cors({
      origin(origin, callback) {
        // Same-origin / server-to-server requests have no Origin header.
        if (!origin || env.CORS_ORIGINS.includes(origin)) {
          callback(null, true)
          return
        }
        callback(new Error('Origin not allowed by CORS'))
      },
      credentials: true,
    }),
  )
  app.use(express.json({ limit: '100kb' }))

  if (env.NODE_ENV !== 'test') {
    app.use(
      rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 300,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' } },
      }),
    )
  }

  app.use(
    '/api/v1/health',
    createHealthRouter({
      checkDatabase: options.checkDatabase,
      getRealtimeStatus: () => {
        const hub = options.realtimeHub !== undefined ? options.realtimeHub : getRealtimeHub()
        return hub ? hub.status() : null
      },
    }),
  )
  app.use('/api/v1/docs', docsRouter)
  app.use('/api/v1/auth', createAuthRouter({ client, rateLimit: options.authRateLimit }))
  app.use('/api/v1/users', createUsersRouter({ client }))
  app.use('/api/v1/admin', createAdminRouter({ client }))
  app.use(
    '/api/v1/admin/trust-guard',
    createTrustGuardRouter({
      client,
      ...(options.trustGuardRateLimit !== undefined ? { rateLimit: options.trustGuardRateLimit } : {}),
    }),
  )
  app.use('/api/v1/analytics', createAnalyticsRouter({ client }))
  app.use('/api/v1/digital-twin', createDigitalTwinRouter({ client }))
  app.use('/api/v1/resource-router', createResourceRouter({ client }))
  app.use('/api/v1/campaigns', createCampaignsRouter({ client }))
  app.use('/api/v1/command-center', createCommandCenterRouter({ client }))
  app.use('/api/v1/documents', createDocumentsRouter({ client }))
  app.use('/api/v1/notifications', createNotificationsRouter({ client }))
  app.use(
    '/api/v1/realtime',
    createRealtimeRouter({
      client,
      getHub: () => (options.realtimeHub !== undefined ? options.realtimeHub : getRealtimeHub()),
    }),
  )
  app.use('/api/v1/requests', createRequestsRouter({ client, rateLimit: options.requestRateLimit }))
  app.use('/api/v1/matches', createMatchesRouter({ client }))
  app.use('/api/v1/donors', createDonorsRouter({ client }))
  app.use('/api/v1/hospitals', createHospitalsRouter({ client }))
  app.use('/api/v1/blood-banks', createBloodBanksRouter({ client }))
  app.use('/api/v1/blood-banks/:bankId/inventory', createInventoryRouter({ client }))
  app.use('/api/v1/transfers', createTransfersRouter({ client }))
  app.use('/api/v1/network', createNetworkRouter({ client }))
  app.use(
    '/api/v1/assistant',
    createAssistantRouter({
      client,
      ...(options.assistantRateLimit !== undefined ? { rateLimit: options.assistantRateLimit } : {}),
    }),
  )

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
