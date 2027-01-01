import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { WebSocket } from 'ws'
import { describe, expect, it } from 'vitest'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { AGENTS, detectWriteIntent, routeMessage } from '../src/modules/assistant/agents.ts'
import { buildOperationalStatus, classifyRealtimeFreshness } from '../src/modules/assistant/operationalStatus.ts'
import { createDefaultToolRegistry, defaultToolMetadata, TOOL_PERMISSIONS } from '../src/modules/assistant/tools.ts'
import type { AssistantActor } from '../src/modules/assistant/types.ts'
import { loadRealtimePrincipal, authorizedChannels } from '../src/modules/realtime/auth.ts'
import { channelName, channelsForScopes, isValidChannel } from '../src/modules/realtime/channels.ts'
import { RealtimeHub, type RealtimeHubStatus, type RealtimePrincipal } from '../src/modules/realtime/hub.ts'
import { attachRealtimeServer } from '../src/modules/realtime/server.ts'
import { createFakeRealtimeClient } from './realtimeFake.ts'

const TENANT = 'pulse-connect'
const USER_A = '00000000-0000-4000-8000-0000000000a1'
const USER_B = '00000000-0000-4000-8000-0000000000b2'
const HOSP_A = '00000000-0000-4000-8000-0000000000c3'
const HOSP_B = '00000000-0000-4000-8000-0000000000d4'
const BANK_A = '00000000-0000-4000-8000-0000000000e5'
const REQ_1 = '00000000-0000-4000-8000-0000000000f6'

interface SentMessage {
  type: string
  [key: string]: unknown
}

/** Minimal socket double that behaves like an OPEN ws socket for hub tests. */
class FakeSocket extends EventEmitter {
  static readonly OPEN = 1
  readyState = 1
  bufferedAmount = 0
  sent: string[] = []
  closed: { code?: number; reason?: string } | null = null
  pings = 0
  terminated = false
  send(payload: string) {
    this.sent.push(payload)
  }
  close(code?: number, reason?: string) {
    this.readyState = 3
    this.closed = { code, reason }
    this.emit('close')
  }
  ping() {
    this.pings += 1
  }
  terminate() {
    this.terminated = true
    this.readyState = 3
    this.emit('close')
  }
  messages(): SentMessage[] {
    return this.sent.map(item => JSON.parse(item) as SentMessage)
  }
  asSocket() {
    return this as unknown as WebSocket
  }
}

function principal(userId: string, scopes: RealtimePrincipal['scopes']): RealtimePrincipal {
  return { userId, roles: ['TEST'], permissions: [...new Set(scopes.map(scope => scope.kind))], scopes }
}

const SOS_CREATED = {
  requestId: REQ_1,
  code: 'SOS-261227-ABC123',
  status: 'SUBMITTED',
  priority: 'URGENT',
  bloodGroup: 'O_NEG',
  component: 'PACKED_RBC',
  unitsRequired: 2,
}

describe('realtime channels and principals', () => {
  it('builds tenant-scoped channel names and rejects malformed names', () => {
    expect(channelName({ kind: 'user', id: USER_A }, TENANT)).toBe(`t:${TENANT}:user:${USER_A}`)
    expect(channelName({ kind: 'hospital', id: HOSP_A }, TENANT)).toBe(`t:${TENANT}:hospital:${HOSP_A}`)
    expect(channelName({ kind: 'blood_bank', id: BANK_A }, TENANT)).toBe(`t:${TENANT}:blood_bank:${BANK_A}`)
    expect(channelName({ kind: 'admin' }, TENANT)).toBe(`t:${TENANT}:admin`)
    expect(isValidChannel(`t:${TENANT}:user:${USER_A}`)).toBe(true)
    expect(isValidChannel('user-1')).toBe(false)
    expect(isValidChannel('t:Bad Tenant:user:x')).toBe(false)
    expect(channelName({ kind: 'user', id: USER_A }, 'tenant-a')).not.toBe(channelName({ kind: 'user', id: USER_A }, 'tenant-b'))
    expect(channelsForScopes([{ kind: 'user', id: USER_A }, { kind: 'user', id: USER_A }], TENANT)).toHaveLength(1)
  })

  it('authorizes channels from database roles, account status and active staff links only', async () => {
    const fake = createFakeRealtimeClient()
    fake.db.user.push(
      {
        id: USER_A,
        status: 'ACTIVE',
        deletedAt: null,
        roles: [{ role: { code: 'HOSPITAL_STAFF', permissions: [{ permission: { code: 'requests.coordinate' } }, { permission: { code: 'hospitals.manage.own' } }] } }],
        hospitalStaff: [{ hospitalId: HOSP_A }],
        bloodBankStaff: [],
      },
      {
        id: USER_B,
        status: 'ACTIVE',
        deletedAt: null,
        roles: [{ role: { code: 'BLOOD_BANK_STAFF', permissions: [{ permission: { code: 'inventory.read' } }] } }],
        hospitalStaff: [],
        bloodBankStaff: [{ bloodBankId: BANK_A }],
      },
      {
        id: '00000000-0000-4000-8000-0000000000aa',
        status: 'SUSPENDED',
        deletedAt: null,
        roles: [],
        hospitalStaff: [],
        bloodBankStaff: [],
      },
    )
    const staff = await loadRealtimePrincipal(fake.client as PrismaClient, USER_A)
    expect(staff).not.toBeNull()
    expect(authorizedChannels(staff!, TENANT)).toEqual([
      `t:${TENANT}:user:${USER_A}`,
      `t:${TENANT}:hospital:${HOSP_A}`,
    ])
    expect(authorizedChannels(staff!, TENANT)).not.toContain(`t:${TENANT}:hospital:${HOSP_B}`)
    expect(authorizedChannels(staff!, TENANT)).not.toContain(`t:${TENANT}:admin`)

    const bank = await loadRealtimePrincipal(fake.client as PrismaClient, USER_B)
    expect(authorizedChannels(bank!, TENANT)).toEqual([
      `t:${TENANT}:user:${USER_B}`,
      `t:${TENANT}:blood_bank:${BANK_A}`,
    ])
    expect(authorizedChannels(bank!, TENANT)).not.toContain(`t:${TENANT}:user:${USER_A}`)

    // A staff link without the matching permission grants nothing extra.
    fake.db.user[0]!.roles = [{ role: { code: 'HOSPITAL_STAFF', permissions: [] } }]
    const stripped = await loadRealtimePrincipal(fake.client as PrismaClient, USER_A)
    expect(authorizedChannels(stripped!, TENANT)).toEqual([`t:${TENANT}:user:${USER_A}`])

    expect(await loadRealtimePrincipal(fake.client as PrismaClient, '00000000-0000-4000-8000-0000000000aa')).toBeNull()
    expect(await loadRealtimePrincipal(fake.client as PrismaClient, '00000000-0000-4000-8000-0000000000ff')).toBeNull()
  })

  it('gives admin channel access only to admin permissions', async () => {
    const fake = createFakeRealtimeClient()
    fake.db.user.push({
      id: USER_A,
      status: 'ACTIVE',
      deletedAt: null,
      roles: [{ role: { code: 'ADMIN', permissions: [{ permission: { code: 'verifications.review' } }] } }],
      hospitalStaff: [],
      bloodBankStaff: [],
    })
    const admin = await loadRealtimePrincipal(fake.client as PrismaClient, USER_A)
    expect(authorizedChannels(admin!, TENANT)).toContain(`t:${TENANT}:admin`)
  })
})

describe('RealtimeHub security and delivery', () => {
  it('issues single-use expiring tickets', () => {
    let nowMs = Date.parse('2026-12-27T09:00:00.000Z')
    const hub = new RealtimeHub({ tenantId: TENANT, ticketTtlMs: 1000, now: () => new Date(nowMs) })
    const ticket = hub.issueTicket(USER_A)
    expect(ticket).toBeTruthy()
    expect(ticket!.length).toBeGreaterThanOrEqual(32)
    expect(hub.consumeTicket(ticket)).toBe(USER_A)
    // Replay of the same ticket fails.
    expect(hub.consumeTicket(ticket)).toBeNull()
    expect(hub.consumeTicket('not-a-real-ticket')).toBeNull()
    expect(hub.consumeTicket(null)).toBeNull()
    const expired = hub.issueTicket(USER_A)!
    nowMs += 5000
    expect(hub.consumeTicket(expired)).toBeNull()
    hub.close()
  })

  it('enforces user, facility and tenant isolation on delivery', () => {
    const hub = new RealtimeHub({ tenantId: TENANT })
    const userA = principal(USER_A, [{ kind: 'user', id: USER_A }, { kind: 'hospital', id: HOSP_A }])
    const userB = principal(USER_B, [{ kind: 'user', id: USER_B }, { kind: 'hospital', id: HOSP_B }])
    const admin = principal('00000000-0000-4000-8000-0000000000ad', [{ kind: 'user', id: '00000000-0000-4000-8000-0000000000ad' }, { kind: 'admin' }])
    const socketA = new FakeSocket()
    const socketB = new FakeSocket()
    const socketAdmin = new FakeSocket()
    hub.attachSocket(socketA.asSocket(), userA)
    hub.attachSocket(socketB.asSocket(), userB)
    hub.attachSocket(socketAdmin.asSocket(), admin)

    const result = hub.publish({
      type: 'sos.created',
      data: SOS_CREATED,
      channels: channelsForScopes([{ kind: 'user', id: USER_A }, { kind: 'hospital', id: HOSP_A }, { kind: 'admin' }], TENANT),
    })
    expect(result.delivered).toBe(2)
    expect(socketA.messages().filter(m => m.type === 'event')).toHaveLength(1)
    expect(socketB.messages().filter(m => m.type === 'event')).toHaveLength(0)
    expect(socketAdmin.messages().filter(m => m.type === 'event')).toHaveLength(1)

    // Facility event for hospital B never reaches hospital A staff or the admin.
    const facilityEvent = hub.publish({
      type: 'inventory.changed',
      data: { bankId: BANK_A, change: 'ADDED' },
      channels: [channelName({ kind: 'blood_bank', id: BANK_A }, TENANT)],
    })
    expect(facilityEvent.delivered).toBe(0)

    // A different tenant channel name in the same hub delivers to nobody.
    const crossTenant = hub.publish({
      type: 'sos.cancelled',
      data: { requestId: REQ_1, code: 'SOS-261227-ABC123', status: 'CANCELLED' },
      channels: [`t:other-tenant:user:${USER_A}`],
    })
    expect(crossTenant.delivered).toBe(0)
    expect(socketA.messages().filter(m => m.type === 'event')).toHaveLength(1)
    hub.close()
  })

  it('never delivers events to a hub of another tenant', () => {
    const hubA = new RealtimeHub({ tenantId: 'tenant-a' })
    const hubB = new RealtimeHub({ tenantId: 'tenant-b' })
    const socketB = new FakeSocket()
    hubB.attachSocket(socketB.asSocket(), principal(USER_B, [{ kind: 'user', id: USER_B }]))
    const delivered = hubA.publish({
      type: 'sos.created',
      data: SOS_CREATED,
      channels: [channelName({ kind: 'user', id: USER_A }, 'tenant-a')],
    })
    expect(delivered.delivered).toBe(0)
    expect(socketB.messages().filter(m => m.type === 'event')).toHaveLength(0)
    // Redis fan-out validation also rejects tenant-B channel names delivered into tenant A.
    expect(hubA.receiveRemote({ id: '00000000-0000-4000-8000-000000000001', v: 1, type: 'sos.created', issuedAt: '2026-12-27T09:00:00.000Z', data: SOS_CREATED }, [channelName({ kind: 'user', id: USER_B }, 'tenant-b')])).toBe(0)
    hubA.close()
    hubB.close()
  })

  it('validates event payloads and rejects sensitive or unknown fields', () => {
    const hub = new RealtimeHub({ tenantId: TENANT })
    const channel = channelName({ kind: 'user', id: USER_A }, TENANT)
    expect(() => hub.publish({ type: 'sos.created', data: { ...SOS_CREATED, patientName: 'Synthetic Patient' }, channels: [channel] })).toThrow()
    expect(() => hub.publish({ type: 'sos.created', data: { ...SOS_CREATED, contactPhone: '9000000000' }, channels: [channel] })).toThrow()
    expect(() => hub.publish({ type: 'sos.created', data: { requestId: 'not-a-uuid' }, channels: [channel] })).toThrow()
    expect(() => hub.publish({ type: 'unknown.event' as never, data: {}, channels: [channel] })).toThrow()
    expect(() => hub.publish({ type: 'sos.created', data: SOS_CREATED, channels: [] })).toThrow()
    expect(() => hub.publish({ type: 'sos.created', data: SOS_CREATED, channels: ['bad-channel'] })).toThrow()
    // Notification events carry IDs only.
    expect(() => hub.publish({ type: 'notification.created', data: { notificationId: REQ_1, notificationType: 'DONOR_ACCEPTED', title: 'Secret' }, channels: [channel] })).toThrow()
    hub.close()
  })

  it('rejects client spoofing attempts and closes repeated offenders', () => {
    const hub = new RealtimeHub({ tenantId: TENANT })
    const socket = new FakeSocket()
    const connectionId = hub.attachSocket(socket.asSocket(), principal(USER_A, [{ kind: 'user', id: USER_A }]))!
    expect(socket.messages()[0]).toMatchObject({ type: 'ready' })

    // A client tries to publish or subscribe to another user's channel.
    hub.handleClientMessage(connectionId, JSON.stringify({ type: 'publish', type2: 'sos.created', channels: [channelName({ kind: 'user', id: USER_B }, TENANT)], data: SOS_CREATED }))
    expect(socket.messages().at(-1)).toMatchObject({ type: 'error', code: 'FORBIDDEN_MESSAGE' })
    hub.handleClientMessage(connectionId, JSON.stringify({ type: 'subscribe', channels: [channelName({ kind: 'user', id: USER_B }, TENANT)] }))
    expect(socket.messages().at(-1)).toMatchObject({ type: 'error', code: 'FORBIDDEN_MESSAGE' })
    // Nothing was delivered to anyone and no event was published.
    expect(hub.status().eventsPublished).toBe(0)
    hub.handleClientMessage(connectionId, 'not json')
    expect(socket.closed?.code).toBe(1008)
    expect(hub.connectionCount()).toBe(0)
    hub.close()
  })

  it('handles ping, ack and bounded invalid messages', () => {
    let acked: string[] = []
    const hub = new RealtimeHub({ tenantId: TENANT, onAck: (_userId, ids) => (acked = ids) })
    const socket = new FakeSocket()
    const connectionId = hub.attachSocket(socket.asSocket(), principal(USER_A, [{ kind: 'user', id: USER_A }]))!
    hub.handleClientMessage(connectionId, JSON.stringify({ type: 'ping' }))
    expect(socket.messages().at(-1)).toMatchObject({ type: 'pong' })
    hub.handleClientMessage(connectionId, JSON.stringify({ type: 'ack', eventIds: [REQ_1] }))
    expect(acked).toEqual([REQ_1])
    expect(socket.messages().at(-1)).toMatchObject({ type: 'ack', eventIds: [REQ_1] })
    // Oversized payloads are refused.
    hub.handleClientMessage(connectionId, 'x'.repeat(5000))
    expect(socket.messages().at(-1)).toMatchObject({ type: 'error', code: 'MESSAGE_TOO_LARGE' })
    expect(socket.closed).toBeNull()
    hub.close()
  })

  it('drops duplicate publishes and enforces per-user connection limits', () => {
    const hub = new RealtimeHub({ tenantId: TENANT, maxConnectionsPerUser: 1 })
    const userA = principal(USER_A, [{ kind: 'user', id: USER_A }])
    const socket1 = new FakeSocket()
    const socket2 = new FakeSocket()
    expect(hub.attachSocket(socket1.asSocket(), userA)).toBeTruthy()
    expect(hub.attachSocket(socket2.asSocket(), userA)).toBeNull()
    expect(socket2.closed?.code).toBe(1013)

    const channel = channelName({ kind: 'user', id: USER_A }, TENANT)
    const first = hub.publish({ type: 'sos.created', data: SOS_CREATED, channels: [channel], dedupeKey: `sos:${REQ_1}:created` })
    const second = hub.publish({ type: 'sos.created', data: SOS_CREATED, channels: [channel], dedupeKey: `sos:${REQ_1}:created` })
    expect(first.duplicate).toBe(false)
    expect(second.duplicate).toBe(true)
    expect(second.delivered).toBe(0)
    expect(second.event.id).toBe(first.event.id)
    expect(socket1.messages().filter(m => m.type === 'event')).toHaveLength(1)
    expect(hub.status().duplicatePublishes).toBe(1)
    // Remote fan-out replay of the same event id is ignored.
    expect(hub.receiveRemote(first.event, [channel])).toBe(0)
    hub.close()
  })

  it('terminates connections that miss heartbeats and replies to pong', () => {
    const hub = new RealtimeHub({ tenantId: TENANT, heartbeatMs: 1000 })
    const socket = new FakeSocket()
    hub.attachSocket(socket.asSocket(), principal(USER_A, [{ kind: 'user', id: USER_A }]))
    hub.heartbeat()
    expect(socket.pings).toBe(1)
    socket.emit('pong')
    hub.heartbeat()
    expect(socket.terminated).toBe(false)
    // No pong before the next heartbeat -> connection is terminated.
    hub.heartbeat()
    expect(socket.terminated).toBe(true)
    expect(hub.connectionCount()).toBe(0)
    hub.close()
  })

  it('does not accept connections or tickets when disabled', () => {
    const hub = new RealtimeHub({ tenantId: TENANT, enabled: false })
    expect(hub.issueTicket(USER_A)).toBeNull()
    const socket = new FakeSocket()
    expect(hub.attachSocket(socket.asSocket(), principal(USER_A, [{ kind: 'user', id: USER_A }]))).toBeNull()
    expect(socket.closed?.code).toBe(1013)
    hub.close()
  })
})

describe('realtime WebSocket handshake', () => {
  it('rejects missing, invalid, replayed and unauthorized tickets, and upgrades a valid ticket', async () => {
    const fake = createFakeRealtimeClient()
    fake.db.user.push({
      id: USER_A,
      status: 'ACTIVE',
      deletedAt: null,
      roles: [{ role: { code: 'PATIENT', permissions: [{ permission: { code: 'requests.create' } }] } }],
      hospitalStaff: [],
      bloodBankStaff: [],
    })
    const hub = new RealtimeHub({ tenantId: TENANT, ticketTtlMs: 10_000 })
    const server = createServer((_req, res) => {
      res.writeHead(404)
      res.end()
    })
    const attachment = attachRealtimeServer(server, { hub, client: fake.client as Pick<PrismaClient, 'user'> })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const base = `ws://127.0.0.1:${port}/api/v1/realtime/ws`

    const connect = (url: string) =>
      new Promise<{ socket: WebSocket; status?: number; messages: SentMessage[] }>((resolve, reject) => {
        const socket = new WebSocket(url)
        const messages: SentMessage[] = []
        socket.on('message', data => messages.push(JSON.parse(data.toString()) as SentMessage))
        socket.on('open', () => resolve({ socket, messages }))
        socket.on('unexpected-response', (_req, res) => resolve({ socket, status: res.statusCode, messages }))
        socket.on('error', error => {
          if ((error as { message?: string }).message?.includes('Unexpected server response')) return
          reject(error)
        })
      })

    // No ticket -> 401.
    const none = await connect(base)
    expect(none.status).toBe(401)
    // Invalid ticket -> 401.
    const invalid = await connect(`${base}?ticket=${'0'.repeat(64)}`)
    expect(invalid.status).toBe(401)
    // Valid ticket for a user that no longer exists -> 403 and the ticket is consumed.
    const ghost = hub.issueTicket('00000000-0000-4000-8000-00000000dead')!
    const ghostConn = await connect(`${base}?ticket=${ghost}`)
    expect(ghostConn.status).toBe(403)
    expect(hub.consumeTicket(ghost)).toBeNull()

    // Valid connection receives a ready frame with only its own channel.
    const ticket = hub.issueTicket(USER_A)!
    const ok = await connect(`${base}?ticket=${ticket}`)
    expect(ok.status).toBeUndefined()
    await new Promise(resolve => setTimeout(resolve, 30))
    const ready = ok.messages.find(message => message.type === 'ready')
    expect(ready).toBeTruthy()
    expect(ready?.channels).toEqual([`t:${TENANT}:user:${USER_A}`])

    // A live event reaches the connected client.
    hub.publish({ type: 'sos.created', data: SOS_CREATED, channels: [`t:${TENANT}:user:${USER_A}`] })
    await new Promise(resolve => setTimeout(resolve, 30))
    const events = ok.messages.filter(message => message.type === 'event')
    expect(events).toHaveLength(1)
    expect(JSON.stringify(events[0])).not.toMatch(/patientName|contactPhone|patientAge/)

    // Replaying the same ticket fails.
    const replay = await connect(`${base}?ticket=${ticket}`)
    expect(replay.status).toBe(401)

    // Client cannot publish events over the socket.
    ok.socket.send(JSON.stringify({ type: 'publish', channels: [`t:${TENANT}:user:${USER_B}`], data: SOS_CREATED }))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(ok.messages.at(-1)).toMatchObject({ type: 'error', code: 'FORBIDDEN_MESSAGE' })

    ok.socket.close()
    none.socket.terminate()
    invalid.socket.terminate()
    ghostConn.socket.terminate()
    replay.socket.terminate()
    await new Promise(resolve => setTimeout(resolve, 20))
    attachment.close()
    hub.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
})

describe('PULSE AI operational status integration', () => {
  const hubStatus = (overrides: Partial<RealtimeHubStatus> = {}): RealtimeHubStatus => ({
    enabled: true,
    tenantId: TENANT,
    transport: 'websocket',
    activeConnections: 2,
    connectedUsers: 2,
    eventsPublished: 4,
    duplicatePublishes: 0,
    droppedEvents: 0,
    lastEventAt: '2026-12-27T09:00:00.000Z',
    lastEventByType: {},
    heartbeatMs: 30_000,
    staleAfterSeconds: 60,
    redis: 'NOT_CONFIGURED',
    redisHealth: null,
    ...overrides,
  })
  const now = new Date('2026-12-27T09:00:30.000Z')

  it('classifies live, cached, stale and unavailable realtime states', () => {
    expect(classifyRealtimeFreshness(hubStatus(), now).freshness).toBe('LIVE')
    expect(classifyRealtimeFreshness(hubStatus({ lastEventAt: '2026-12-27T08:50:00.000Z' }), now).freshness).toBe('CACHED')
    expect(classifyRealtimeFreshness(hubStatus({ redis: 'DEGRADED' }), now).freshness).toBe('STALE')
    expect(classifyRealtimeFreshness(hubStatus({ enabled: false }), now).freshness).toBe('UNAVAILABLE')
    expect(classifyRealtimeFreshness(null, now).freshness).toBe('UNAVAILABLE')
  })

  it('returns scoped, read-only operational data with freshness labels and no sensitive fields', async () => {
    const fake = createFakeRealtimeClient()
    fake.db.bloodRequest.push(
      { id: REQ_1, status: 'MATCHING', requestedById: USER_A, hospitalId: HOSP_A },
      { id: '00000000-0000-4000-8000-0000000000f7', status: 'FULFILLED', requestedById: USER_B, hospitalId: HOSP_B },
    )
    fake.db.notification.push({ id: '00000000-0000-4000-8000-0000000000a9', userId: USER_A, status: 'SENT', channel: 'IN_APP', type: 'X', title: 'T', body: 'B' })
    const patient: AssistantActor = { userId: USER_A, roles: ['PATIENT'], permissions: ['requests.create'] }
    const result = await buildOperationalStatus(fake.client as unknown as PrismaClient, patient, { now, hubStatus: hubStatus() })
    expect(result.realtime.freshness).toBe('LIVE')
    expect(result.sos).toMatchObject({ freshness: 'LIVE', scope: 'own', total: 1 })
    expect(result.services).toMatchObject({ database: 'LIVE', realtime: 'LIVE', pushProvider: 'NOT_CONFIGURED' })
    expect(result.notifications).toMatchObject({ freshness: 'LIVE', unreadCount: 1 })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toMatch(/patientName|contactPhone|REQUESTED_BY|requestedById/)
    // No writes happened.
    expect(fake.calls.some(call => ['create', 'update', 'updateMany', 'upsert'].includes(call.method))).toBe(false)

    // Without request permission or with unavailable services the sections report UNAVAILABLE.
    const plain: AssistantActor = { userId: USER_A, roles: ['PATIENT'], permissions: [] }
    const restricted = await buildOperationalStatus(fake.client as unknown as PrismaClient, plain, { now, hubStatus: hubStatus({ enabled: false }) })
    expect(restricted.realtime.freshness).toBe('UNAVAILABLE')
    expect(restricted.sos).toMatchObject({ freshness: 'UNAVAILABLE' })
    expect(restricted.services.realtime).toBe('UNAVAILABLE')
  })

  it('routes operational status questions to the new read-only tool and keeps write intents blocked', async () => {
    expect(TOOL_PERMISSIONS.get_operational_status).toBeNull()
    expect(AGENTS.general.allowedTools).toContain('get_operational_status')
    expect(defaultToolMetadata()).toHaveLength(26)
    const fake = createFakeRealtimeClient()
    const registry = createDefaultToolRegistry(fake.client as unknown as PrismaClient)
    const metadata = registry.listMetadata()
    expect(metadata.find(tool => tool.name === 'get_operational_status')).toMatchObject({ agent: 'general', readOnly: true })
    const actor: AssistantActor = { userId: USER_A, roles: ['PATIENT'], permissions: ['requests.create'] }
    const routed = routeMessage('What is the operational status? Is the realtime service live?', actor, metadata)
    expect(routed).toMatchObject({ agent: 'general', intent: 'operational_status' })
    expect(routed.toolCalls).toEqual([{ tool: 'get_operational_status', arguments: {} }])
    expect(detectWriteIntent('Create an SOS request for 2 units')).not.toBeNull()
    expect(detectWriteIntent('upload a document')).not.toBeNull()
    const executed = await registry.execute('get_operational_status', actor, {})
    expect(executed).toMatchObject({ ok: true })
    expect(JSON.stringify(executed.data)).toContain('UNAVAILABLE')
    // Extra input is rejected by the strict schema.
    const invalid = await registry.execute('get_operational_status', actor, { userId: USER_B })
    expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
  })

})
