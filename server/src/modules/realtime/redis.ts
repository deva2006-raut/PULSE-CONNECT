import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { logger } from '../../lib/logger.ts'
import type { RealtimeEvent } from './events.ts'
import type {
  RealtimeHub,
  RealtimeRedisBridge,
  RedisBridgeClientStatus,
  RedisBridgeHealth,
  RedisBridgeStatus,
} from './hub.ts'

export type {
  RedisBridgeClientStatus,
  RedisBridgeHealth,
  RedisBridgeStatus,
} from './hub.ts'

export const REDIS_RETRY_BASE_MS = 500
export const REDIS_RETRY_MAX_MS = 10_000

/** Keeps retrying with a bounded linear backoff. Redis can recover at any time. */
export function redisRetryDelay(times: number): number {
  const attempt = Number.isFinite(times) && times > 0 ? Math.floor(times) : 1
  return Math.min(attempt * REDIS_RETRY_BASE_MS, REDIS_RETRY_MAX_MS)
}

export interface RedisBridgeClientOptions {
  lazyConnect: true
  enableOfflineQueue: false
  maxRetriesPerRequest: 1
  retryStrategy: (times: number) => number
}

export interface RedisBridgeClient {
  on(event: string, listener: (...args: unknown[]) => void): unknown
  connect(): Promise<unknown>
  subscribe(channel: string): Promise<unknown>
  publish(channel: string, message: string): Promise<unknown>
  quit(): Promise<unknown>
}

export interface CreateRedisBridgeOptions {
  url: string | undefined
  channel: string
  hub: RealtimeHub
  instanceId?: string
  createClient?: (url: string, clientOptions: RedisBridgeClientOptions) => RedisBridgeClient
}

/**
 * Optional Redis pub/sub fan-out for multi-instance deployments.
 * When REDIS_URL is empty the API uses in-process delivery only and reports
 * `NOT_CONFIGURED`. Redis is never required for single-instance operation.
 *
 * Publisher and subscriber connections have independent health state. The bridge
 * reports `CONNECTED` only when the publisher is ready, the subscriber is ready,
 * and the subscriber has an active subscription to the fan-out channel.
 */
export function createRedisBridge(options: CreateRedisBridgeOptions): RealtimeRedisBridge | null {
  if (!options.url) return null
  const instanceId = options.instanceId ?? randomUUID()
  const clientOptions: RedisBridgeClientOptions = {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    retryStrategy: (times: number) => redisRetryDelay(times),
  }
  const createClient =
    options.createClient ??
    ((url: string, redisOptions: RedisBridgeClientOptions) => new Redis(url, redisOptions) as unknown as RedisBridgeClient)

  let pub: RedisBridgeClient | null = null
  let sub: RedisBridgeClient | null = null
  let pubState: RedisBridgeClientStatus = 'CONNECTING'
  let subState: RedisBridgeClientStatus = 'CONNECTING'
  let subscribed = false
  let closed = false
  let lastErrorAt: string | null = null
  let subscribePromise: Promise<void> | null = null
  let subscribeAttempt = 0
  let lastWarnAt = 0

  const markError = () => {
    lastErrorAt = new Date().toISOString()
  }

  const logUnavailable = (role: string) => {
    const now = Date.now()
    if (now - lastWarnAt < 30_000) return
    lastWarnAt = now
    logger.warn(
      { role },
      'Redis realtime fan-out is unavailable. Retrying in the background; in-process delivery stays active.',
    )
  }

  const combinedStatus = (): RedisBridgeStatus => {
    if (closed || !pub || !sub) return 'UNAVAILABLE'
    if (pubState === 'CONNECTED' && subState === 'CONNECTED' && subscribed) return 'CONNECTED'
    return 'DEGRADED'
  }

  const health = (): RedisBridgeHealth => ({
    status: combinedStatus(),
    publisher: pubState,
    subscriber: subState,
    subscribed,
    lastErrorAt,
  })

  const ensureSubscribed = () => {
    if (closed || !sub || subState !== 'CONNECTED' || subscribed || subscribePromise) return
    const client = sub
    const attempt = ++subscribeAttempt
    subscribePromise = Promise.resolve(client.subscribe(options.channel))
      .then(() => {
        if (!closed && sub === client && subState === 'CONNECTED' && attempt === subscribeAttempt) {
          subscribed = true
          logger.info({}, 'Redis realtime fan-out subscription is active.')
        }
      })
      .catch(() => {
        if (!closed && attempt === subscribeAttempt) {
          subscribed = false
          markError()
          logUnavailable('subscriber_subscribe')
        }
      })
      .finally(() => {
        if (attempt === subscribeAttempt) subscribePromise = null
      })
  }

  try {
    pub = createClient(options.url, clientOptions)
    sub = createClient(options.url, clientOptions)
  } catch {
    pub = null
    sub = null
    pubState = 'CLOSED'
    subState = 'CLOSED'
    markError()
    return {
      status: () => 'UNAVAILABLE',
      health,
      publish() {
        // No connection could be created. Local delivery already happened.
      },
      async close() {
        closed = true
      },
    }
  }

  pub.on('ready', () => {
    if (closed) return
    pubState = 'CONNECTED'
  })
  pub.on('error', () => {
    if (closed) return
    pubState = 'DEGRADED'
    markError()
    logUnavailable('publisher')
  })
  pub.on('close', () => {
    if (closed) return
    pubState = 'DEGRADED'
    logUnavailable('publisher')
  })
  pub.on('reconnecting', () => {
    if (closed) return
    pubState = 'DEGRADED'
  })
  pub.on('end', () => {
    if (closed) return
    pubState = 'DEGRADED'
  })

  sub.on('ready', () => {
    if (closed) return
    subState = 'CONNECTED'
    ensureSubscribed()
  })
  sub.on('error', () => {
    if (closed) return
    subState = 'DEGRADED'
    markError()
    logUnavailable('subscriber')
  })
  sub.on('close', () => {
    if (closed) return
    subState = 'DEGRADED'
    subscribed = false
    subscribeAttempt += 1
    subscribePromise = null
    logUnavailable('subscriber')
  })
  sub.on('reconnecting', () => {
    if (closed) return
    subState = 'DEGRADED'
    subscribed = false
  })
  sub.on('end', () => {
    if (closed) return
    subState = 'DEGRADED'
    subscribed = false
  })
  sub.on('message', (channel: unknown, message: unknown) => {
    if (closed || channel !== options.channel || typeof message !== 'string') return
    try {
      const parsed = JSON.parse(message) as { origin?: unknown; event?: unknown; channels?: unknown }
      if (parsed.origin === instanceId) return
      options.hub.receiveRemote(parsed.event, parsed.channels)
    } catch {
      // Malformed fan-out messages are ignored; no payload is logged.
    }
  })

  // ioredis auto-reconnects after connect() rejects. Subscription is attached on
  // every subscriber `ready` event so a failed initial connection cannot miss it.
  void pub.connect().catch(() => {
    if (closed) return
    pubState = 'DEGRADED'
    markError()
    logUnavailable('publisher_connect')
  })
  void sub.connect().catch(() => {
    if (closed) return
    subState = 'DEGRADED'
    markError()
    logUnavailable('subscriber_connect')
  })

  return {
    status: combinedStatus,
    health,
    publish(event: RealtimeEvent, channels: string[]) {
      if (closed || !pub || pubState !== 'CONNECTED') return
      const payload = JSON.stringify({ origin: instanceId, event, channels })
      const markPublishFailure = () => {
        if (closed) return
        pubState = 'DEGRADED'
        markError()
        logUnavailable('publish')
      }
      try {
        void Promise.resolve(pub.publish(options.channel, payload)).catch(markPublishFailure)
      } catch {
        markPublishFailure()
      }
    },
    async close() {
      closed = true
      subscribed = false
      subscribeAttempt += 1
      subscribePromise = null
      pubState = 'CLOSED'
      subState = 'CLOSED'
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
