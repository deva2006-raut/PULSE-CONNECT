import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { env } from './config/env.ts'
import { logger } from './lib/logger.ts'
import { prisma } from './lib/prisma.ts'
import { createJobDefinitions } from './modules/jobs/workers.ts'
import { JobRunner } from './modules/jobs/runner.ts'
import { RealtimeHub } from './modules/realtime/hub.ts'
import { setRealtimeHub } from './modules/realtime/publisher.ts'
import { createRedisBridge } from './modules/realtime/redis.ts'
import { attachRealtimeServer } from './modules/realtime/server.ts'

const hub = new RealtimeHub({
  tenantId: env.TENANT_ID,
  enabled: env.REALTIME_ENABLED,
  heartbeatMs: env.REALTIME_HEARTBEAT_MS,
  staleAfterSeconds: env.REALTIME_STALE_AFTER_SECONDS,
  ticketTtlMs: env.REALTIME_TICKET_TTL_SECONDS * 1000,
  maxConnectionsPerUser: env.REALTIME_MAX_CONNECTIONS_PER_USER,
})
setRealtimeHub(hub)
const redisBridge = createRedisBridge({
  url: env.REDIS_URL,
  channel: env.REALTIME_REDIS_CHANNEL,
  hub,
})
if (redisBridge) hub.setBridge(redisBridge)
hub.start()

const app = createApp({ realtimeHub: hub })
const server = createServer(app)
const realtime = attachRealtimeServer(server, { hub, client: prisma })

const jobs = env.BACKGROUND_JOBS_ENABLED
  ? new JobRunner({
      client: prisma,
      definitions: createJobDefinitions({ getHub: () => hub }),
      intervalMs: env.BACKGROUND_JOBS_INTERVAL_MS,
      maxAttempts: env.BACKGROUND_JOB_MAX_ATTEMPTS,
      retryBaseMs: env.BACKGROUND_JOB_RETRY_BASE_MS,
      lockTtlMs: env.BACKGROUND_JOB_LOCK_TTL_MS,
    })
  : null
jobs?.start()

server.listen(env.PORT, env.HOST, () => {
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : env.PORT
  logger.info(
    {
      host: env.HOST,
      port,
      mode: env.APP_MODE,
      realtime: hub.enabled ? 'enabled' : 'disabled',
      redisFanout: redisBridge ? 'configured' : 'not-configured',
      backgroundJobs: jobs ? 'enabled' : 'disabled',
    },
    'PULSE CONNECT API started',
  )
})

let shuttingDown = false

function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'Shutting down API')
  jobs?.stop()
  realtime.close()
  hub.close()
  void redisBridge?.close()
  server.close(async error => {
    try {
      await prisma.$disconnect()
    } catch (disconnectError) {
      logger.error({ err: disconnectError }, 'Error closing database client')
    }
    if (error) {
      logger.error({ err: error }, 'Error during shutdown')
      process.exit(1)
    }
    process.exit(0)
  })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
