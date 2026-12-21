import type { PrismaClient } from '../generated/prisma/client.ts'
import { logger } from './logger.ts'
import { prisma } from './prisma.ts'

export interface HealthCheckResult {
  status: 'up' | 'down'
  latencyMs: number
}

export type DatabaseCheck = () => Promise<HealthCheckResult>

/**
 * Runs a cheap `SELECT 1` with a hard timeout. Never throws: a failed check is
 * reported as `down` so health endpoints can answer without leaking details.
 */
export function createDatabaseCheck(
  client: Pick<PrismaClient, '$queryRaw'>,
  timeoutMs = 2000,
): DatabaseCheck {
  return async () => {
    const started = performance.now()
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        client.$queryRaw`SELECT 1`,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Database check timed out')), timeoutMs)
        }),
      ])
      return { status: 'up', latencyMs: Math.round(performance.now() - started) }
    } catch (error) {
      logger.warn(
        { reason: error instanceof Error ? error.message : 'unknown error' },
        'Database health check failed',
      )
      return { status: 'down', latencyMs: Math.round(performance.now() - started) }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}

export const checkDatabase: DatabaseCheck = createDatabaseCheck(prisma)
