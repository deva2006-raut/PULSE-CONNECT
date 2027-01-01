import { EventEmitter } from 'node:events'
import express, { type RequestHandler } from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.ts'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import type { RealtimeEvent } from '../src/modules/realtime/events.ts'
import { RealtimeHub, type RedisBridgeHealth } from '../src/modules/realtime/hub.ts'
import {
  createRedisBridge,
  redisRetryDelay,
  type RedisBridgeClient,
  type RedisBridgeClientOptions,
} from '../src/modules/realtime/redis.ts'
import { createRealtimeRouter } from '../src/modules/realtime/router.ts'

const TENANT = 'pulse-connect'
const CHANNEL = 'pulse:realtime:events'

class FakeRedisClient extends EventEmitter implements RedisBridgeClient {
  connectCalls = 0
  connectError: Error | null = null
  subscribeCalls: string[] = []
  subscribeError: Error | null = null
  published: Array<{ channel: string; message: string }> = []
  publishError: Error | null = null
  quitCalls = 0

  async connect(): Promise<unknown> {
    this.connectCalls += 1
    if (this.connectError) throw this.connectError
    return 'OK'
  }

  async subscribe(channel: string): Promise<unknown> {
    this.subscribeCalls.push(channel)
    if (this.subscribeError) throw this.subscribeError
    return 1
  }

  async publish(channel: string, message: string): Promise<unknown> {
    if (this.publishError) throw this.publishError
    this.published.push({ channel, message })
    return 1
  }

  async quit(): Promise<unknown> {
    this.quitCalls += 1
    return 'OK'
  }
}

function setupBridge(options: {
  configure?: (client: FakeRedisClient, index: number) => void
  channel?: string
} = {}) {
  const clients: FakeRedisClient[] = []
  let clientOptions: RedisBridgeClientOptions | null = null
  const hub = new RealtimeHub({ tenantId: TENANT })
  const bridge = createRedisBridge({
    url: 'redis://127.0.0.1:6379',
    channel: options.channel ?? CHANNEL,
    hub,
    instanceId: 'instance-a',
    createClient: (_url, redisOptions) => {
      clientOptions = redisOptions
      const client = new FakeRedisClient()
      options.configure?.(client, clients.length)
      clients.push(client)
      return client
    },
  })
  if (!bridge) throw new Error('Expected a Redis bridge')
  return {
    hub,
    bridge,
    clients,
    pub: clients[0]!,
    sub: clients[1]!,
    getClientOptions: () => {
      if (!clientOptions) throw new Error('Expected client options')
      return clientOptions
    },
  }
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve))
const healthOf = (bridge: { health?: () => RedisBridgeHealth }): RedisBridgeHealth => {
  if (!bridge.health) throw new Error('Expected bridge health')
  return bridge.health()
}

const SOS_EVENT: RealtimeEvent = {
  id: '00000000-0000-4000-8000-000000000001',
  v: 1,
  type: 'sos.created',
  issuedAt: '2027-01-01T00:00:00.000Z',
  data: {
    requestId: '00000000-0000-4000-8000-0000000000f6',
    code: 'SOS-270101-ABC123',
    status: 'SUBMITTED',
    priority: 'URGENT',
    bloodGroup: 'O_NEG',
    component: 'PACKED_RBC',
    unitsRequired: 2,
  },
}

describe('Redis realtime bridge reliability', () => {
  it('is not configured when REDIS_URL is empty', () => {
    const hub = new RealtimeHub({ tenantId: TENANT })
    expect(createRedisBridge({ url: undefined, channel: CHANNEL, hub })).toBeNull()
    expect(hub.status()).toMatchObject({ redis: 'NOT_CONFIGURED', redisHealth: null })
    hub.close()
  })

  it('keeps retrying with bounded backoff after more than five attempts', async () => {
    const { bridge, getClientOptions } = setupBridge()
    const retry = getClientOptions().retryStrategy
    expect(redisRetryDelay(1)).toBe(500)
    expect(redisRetryDelay(6)).toBe(3000)
    expect(redisRetryDelay(100)).toBe(10_000)
    expect(retry(6)).toBe(3000)
    expect(retry(100)).toBe(10_000)
    expect(retry(1000)).toBe(10_000)
    expect(getClientOptions()).toMatchObject({
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    })
    await bridge.close()
  })

  it('tracks publisher, subscriber and subscription health separately', async () => {
    const { hub, bridge, pub, sub } = setupBridge()
    expect(pub.connectCalls).toBe(1)
    expect(sub.connectCalls).toBe(1)
    expect(bridge.status()).toBe('DEGRADED')
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      publisher: 'CONNECTING',
      subscriber: 'CONNECTING',
      subscribed: false,
    })

    pub.emit('ready')
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      publisher: 'CONNECTED',
      subscriber: 'CONNECTING',
      subscribed: false,
    })

    sub.emit('ready')
    await flush()
    expect(sub.subscribeCalls).toEqual([CHANNEL])
    expect(bridge.status()).toBe('CONNECTED')
    expect(healthOf(bridge)).toMatchObject({
      status: 'CONNECTED',
      publisher: 'CONNECTED',
      subscriber: 'CONNECTED',
      subscribed: true,
    })

    hub.setBridge(bridge)
    expect(hub.status()).toMatchObject({
      redis: 'CONNECTED',
      redisHealth: {
        status: 'CONNECTED',
        publisher: 'CONNECTED',
        subscriber: 'CONNECTED',
        subscribed: true,
      },
    })

    // A publisher error must not report the subscriber as degraded.
    pub.emit('error', new Error('publisher connection failed'))
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      publisher: 'DEGRADED',
      subscriber: 'CONNECTED',
      subscribed: true,
    })
    expect(healthOf(bridge).lastErrorAt).toBeTruthy()
    expect(hub.status().redis).toBe('DEGRADED')

    pub.emit('ready')
    expect(bridge.status()).toBe('CONNECTED')

    // A subscriber error must not report the publisher as degraded.
    sub.emit('error', new Error('subscriber connection failed'))
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      publisher: 'CONNECTED',
      subscriber: 'DEGRADED',
      subscribed: true,
    })
    sub.emit('close')
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      subscriber: 'DEGRADED',
      subscribed: false,
    })

    await bridge.close()
    expect(bridge.status()).toBe('UNAVAILABLE')
    expect(healthOf(bridge)).toMatchObject({
      publisher: 'CLOSED',
      subscriber: 'CLOSED',
      subscribed: false,
    })
  })

  it('subscribes after an initially failed connection and resubscribes after reconnect', async () => {
    const { bridge, pub, sub } = setupBridge({
      configure: (client, index) => {
        if (index === 1) client.connectError = new Error('initial subscriber connection failed')
      },
    })
    await flush()
    expect(sub.connectCalls).toBe(1)
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      publisher: 'CONNECTING',
      subscriber: 'DEGRADED',
      subscribed: false,
    })
    expect(healthOf(bridge).lastErrorAt).toBeTruthy()

    pub.emit('ready')
    sub.emit('ready')
    await flush()
    expect(sub.subscribeCalls).toEqual([CHANNEL])
    expect(bridge.status()).toBe('CONNECTED')

    sub.emit('close')
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      subscriber: 'DEGRADED',
      subscribed: false,
    })

    sub.emit('ready')
    await flush()
    expect(sub.subscribeCalls).toEqual([CHANNEL, CHANNEL])
    expect(bridge.status()).toBe('CONNECTED')
    await bridge.close()
  })

  it('retries subscription on a later ready event when subscribe fails', async () => {
    const { bridge, pub, sub } = setupBridge({
      configure: (client, index) => {
        if (index === 1) client.subscribeError = new Error('subscribe failed')
      },
    })
    pub.emit('ready')
    sub.emit('ready')
    await flush()
    expect(sub.subscribeCalls).toEqual([CHANNEL])
    expect(healthOf(bridge)).toMatchObject({
      status: 'DEGRADED',
      subscriber: 'CONNECTED',
      subscribed: false,
    })

    sub.subscribeError = null
    sub.emit('ready')
    await flush()
    expect(sub.subscribeCalls).toEqual([CHANNEL, CHANNEL])
    expect(bridge.status()).toBe('CONNECTED')
    await bridge.close()
  })

  it('publishes only while the publisher is connected', async () => {
    const { bridge, pub } = setupBridge()
    bridge.publish(SOS_EVENT, ['t:pulse-connect:user:00000000-0000-4000-8000-0000000000a1'])
    expect(pub.published).toHaveLength(0)

    pub.emit('ready')
    bridge.publish(SOS_EVENT, ['channel-a'])
    expect(pub.published).toHaveLength(1)
    expect(pub.published[0]).toMatchObject({ channel: CHANNEL })
    expect(JSON.parse(pub.published[0]!.message)).toMatchObject({
      origin: 'instance-a',
      channels: ['channel-a'],
      event: { id: SOS_EVENT.id, type: SOS_EVENT.type },
    })

    pub.emit('error', new Error('publisher down'))
    bridge.publish(SOS_EVENT, ['channel-a'])
    expect(pub.published).toHaveLength(1)

    await bridge.close()
    pub.emit('ready')
    bridge.publish(SOS_EVENT, ['channel-a'])
    expect(pub.published).toHaveLength(1)
  })

  it('reports detailed Redis health in readiness and realtime status endpoints', async () => {
    const { hub, bridge, pub, sub } = setupBridge()
    hub.setBridge(bridge)
    pub.emit('ready')
    sub.emit('ready')
    await flush()

    const app = createApp({
      checkDatabase: async () => ({ status: 'up', latencyMs: 1 }),
      realtimeHub: hub,
    })
    const ready = await request(app).get('/api/v1/health/ready').expect(200)
    expect(ready.body.checks.redis).toEqual({
      status: 'CONNECTED',
      publisher: 'CONNECTED',
      subscriber: 'CONNECTED',
      subscribed: true,
      lastErrorAt: null,
    })

    sub.emit('close')
    const degraded = await request(app).get('/api/v1/health/ready').expect(200)
    expect(degraded.body.checks.redis).toMatchObject({
      status: 'DEGRADED',
      publisher: 'CONNECTED',
      subscriber: 'DEGRADED',
      subscribed: false,
    })

    const realtimeApp = express()
    const authenticate: RequestHandler = (_req, _res, next) => next()
    realtimeApp.use(
      '/api/v1/realtime',
      createRealtimeRouter({
        client: {} as PrismaClient,
        getHub: () => hub,
        authenticate,
      }),
    )
    const status = await request(realtimeApp).get('/api/v1/realtime/status').expect(200)
    expect(status.body).toMatchObject({
      status: 'LIVE',
      redis: 'DEGRADED',
      redisHealth: {
        status: 'DEGRADED',
        publisher: 'CONNECTED',
        subscriber: 'DEGRADED',
        subscribed: false,
      },
    })
    await bridge.close()
  })
})
