import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { logger } from '../../lib/logger.ts'
import type { RealtimeEvent } from './events.ts'
import type { RealtimeHub, RealtimeRedisBridge } from './hub.ts'

export type RedisBridgeStatus = 'NOT_CONFIGURED' | 'CONNECTED' | 'DEGRADED' | 'UNAVAILABLE'

/**
 * Optional Redis pub/sub fan-out for multi-instance deployments.
 * When REDIS_URL is empty the API uses in-process delivery only and reports
 * `NOT_CONFIGURED`. Redis is never required for single-instance operation.
 */
export function createRedisBridge(options: {
  url: string | undefined
  channel: string
  hub: RealtimeHub
  instanceId?: string
}): RealtimeRedisBridge | null {
  if (!options.url) return null
  const instanceId = options.instanceId ?? randomUUID()
  let state: RedisBridgeStatus = 'UNAVAILABLE'
  let pub: Redis | null = null
  let sub: Redis | null = null
  let closed = false

  try {
    const common = {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy: (times: number) => (times > 5 ? null : Math.min(times * 500, 5000)),
    } as const
    pub = new Redis(options.url, common)
    sub = new Redis(options.url, common)
    pub.on('ready', () => {
      state = 'CONNECTED'
    })
    pub.on('error', () => {
      state = 'DEGRADED'
    })
    pub.on('close', () => {
      if (!closed) state = 'DEGRADED'
    })
    sub.on('ready', () => {
      state = 'CONNECTED'
    })
    sub.on('error', () => {
      state = 'DEGRADED'
    })
    sub.on('close', () => {
      if (!closed) state = 'DEGRADED'
    })
    sub.on('message', (channel: string, message: string) => {
      if (channel !== options.channel) return
      try {
        const parsed = JSON.parse(message) as { origin?: unknown; event?: unknown; channels?: unknown }
        if (parsed.origin === instanceId) return
        options.hub.receiveRemote(parsed.event, parsed.channels)
      } catch {
        // Malformed fan-out messages are ignored; no payload is logged.
      }
    })
    void Promise.all([pub.connect(), sub.connect()])
      .then(() => sub?.subscribe(options.channel))
      .catch(() => {
        state = 'DEGRADED'
        logger.warn({}, 'Redis realtime fan-out is unavailable. Using in-process delivery only.')
      })
  } catch {
    state = 'DEGRADED'
    return null
  }

  return {
    status: () => state,
    publish(event: RealtimeEvent, channels: string[]) {
      if (!pub || state !== 'CONNECTED') return
      pub.publish(options.channel, JSON.stringify({ origin: instanceId, event, channels })).catch(() => {
        state = 'DEGRADED'
      })
    },
    async close() {
      closed = true
      try {
        await sub?.quit()
      } catch {
        // ignore
      }
      try {
        await pub?.quit()
      } catch {
        // ignore
      }
    },
  }
}

export { logger }
