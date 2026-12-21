import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { env } from './config/env.ts'
import { logger } from './lib/logger.ts'

const app = createApp()
const server = createServer(app)

server.listen(env.PORT, env.HOST, () => {
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : env.PORT
  logger.info({ host: env.HOST, port, mode: env.APP_MODE }, 'PULSE CONNECT API started')
})

function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down API')
  server.close(error => {
    if (error) {
      logger.error({ err: error }, 'Error during shutdown')
      process.exit(1)
    }
    process.exit(0)
  })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
