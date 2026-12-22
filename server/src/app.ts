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
import { createAuthRouter } from './modules/auth/router.ts'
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

  app.use('/api/v1/health', createHealthRouter({ checkDatabase: options.checkDatabase }))
  app.use('/api/v1/docs', docsRouter)
  app.use('/api/v1/auth', createAuthRouter({ client, rateLimit: options.authRateLimit }))
  app.use('/api/v1/users', createUsersRouter({ client }))
  app.use('/api/v1/admin', createAdminRouter({ client }))

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
