import { randomBytes, randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { channelsForScopes, isValidChannel, type ChannelScope } from './channels.ts'
import {
  isRealtimeEventType,
  REALTIME_EVENT_TYPES,
  realtimeEventSchema,
  validateEvent,
  type RealtimeEvent,
  type RealtimeEventType,
} from './events.ts'

export interface RealtimePrincipal {
  userId: string
  roles: string[]
  permissions: string[]
  scopes: ChannelScope[]
}

export interface RealtimePublishInput {
  type: RealtimeEventType
  data: unknown
  channels: string[]
  dedupeKey?: string
}

export interface PublishResult {
  event: RealtimeEvent
  delivered: number
  duplicate: boolean
}

export type RedisBridgeStatus = 'NOT_CONFIGURED' | 'CONNECTED' | 'DEGRADED' | 'UNAVAILABLE'
export type RedisBridgeClientStatus = 'CONNECTING' | 'CONNECTED' | 'DEGRADED' | 'CLOSED'

export interface RedisBridgeHealth {
  status: RedisBridgeStatus
  publisher: RedisBridgeClientStatus
  subscriber: RedisBridgeClientStatus
  subscribed: boolean
  lastErrorAt: string | null
}

export interface RealtimeHubStatus {
  enabled: boolean
  tenantId: string
  transport: 'websocket'
  activeConnections: number
  connectedUsers: number
  eventsPublished: number
  duplicatePublishes: number
  droppedEvents: number
  lastEventAt: string | null
  lastEventByType: Partial<Record<RealtimeEventType, string>>
  heartbeatMs: number
  staleAfterSeconds: number
  redis: RedisBridgeStatus
  redisHealth: RedisBridgeHealth | null
}

export interface RealtimeRedisBridge {
  status(): RedisBridgeStatus
  health?(): RedisBridgeHealth
  publish(event: RealtimeEvent, channels: string[]): void
  close(): Promise<void>
}

export interface RealtimeHubOptions {
  tenantId: string
  enabled?: boolean
  heartbeatMs?: number
  staleAfterSeconds?: number
  ticketTtlMs?: number
  maxConnectionsPerUser?: number
  maxBufferedBytes?: number
  dedupeTtlMs?: number
  now?: () => Date
  onAck?: (userId: string, eventIds: string[]) => void
}

interface Connection {
  id: string
  socket: WebSocket
  userId: string
  channels: Set<string>
  alive: boolean
  invalidMessages: number
  connectedAt: number
}

const MAX_INVALID_MESSAGES = 3
const MAX_MESSAGE_BYTES = 4096
const MAX_TICKETS = 10_000

const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }).strict(),
  z.object({ type: z.literal('ack'), eventIds: z.array(z.string().uuid()).min(1).max(20) }).strict(),
])

export class RealtimeHub {
  readonly tenantId: string
  readonly enabled: boolean
  readonly heartbeatMs: number
  readonly staleAfterSeconds: number
  readonly ticketTtlSeconds: number
  readonly ticketTtlMs: number
  readonly maxConnectionsPerUser: number
  readonly maxBufferedBytes: number
  readonly dedupeTtlMs: number

  private readonly now: () => Date
  private readonly onAck?: (userId: string, eventIds: string[]) => void
  private readonly connections = new Map<string, Connection>()
  private readonly userConnections = new Map<string, Set<string>>()
  private readonly channelConnections = new Map<string, Set<string>>()
  private readonly tickets = new Map<string, { userId: string; expiresAt: number }>()
  private readonly dedupe = new Map<string, { event: RealtimeEvent; expiresAt: number }>()
  private readonly seenEventIds = new Map<string, number>()
  private bridge: RealtimeRedisBridge | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private eventsPublished = 0
  private duplicatePublishes = 0
  private droppedEvents = 0
  private lastEventAt: string | null = null
  private readonly lastEventByType: Partial<Record<RealtimeEventType, string>> = {}

  constructor(options: RealtimeHubOptions) {
    this.tenantId = options.tenantId
    this.enabled = options.enabled ?? true
    this.heartbeatMs = options.heartbeatMs ?? 30_000
    this.staleAfterSeconds = options.staleAfterSeconds ?? 60
    this.ticketTtlMs = options.ticketTtlMs ?? 30_000
    this.ticketTtlSeconds = Math.max(1, Math.round(this.ticketTtlMs / 1000))
    this.maxConnectionsPerUser = options.maxConnectionsPerUser ?? 5
    this.maxBufferedBytes = options.maxBufferedBytes ?? 512 * 1024
    this.dedupeTtlMs = options.dedupeTtlMs ?? 5 * 60_000
    this.now = options.now ?? (() => new Date())
    this.onAck = options.onAck
  }

  setBridge(bridge: RealtimeRedisBridge | null): void {
    this.bridge = bridge
  }

  // -------------------------------------------------------------------------
  // One-time connection tickets
  // -------------------------------------------------------------------------

  issueTicket(userId: string): string | null {
    if (!this.enabled) return null
    const now = this.now().getTime()
    this.pruneTickets(now)
    if (this.tickets.size >= MAX_TICKETS) {
      const oldest = this.tickets.keys().next().value
      if (oldest) this.tickets.delete(oldest)
    }
    const ticket = randomBytes(32).toString('hex')
    this.tickets.set(ticket, { userId, expiresAt: now + this.ticketTtlMs })
    return ticket
  }

  /** Single use: a ticket is deleted on the first lookup, valid or expired. */
  consumeTicket(ticket: string | null | undefined): string | null {
    if (!this.enabled || !ticket || typeof ticket !== 'string' || ticket.length < 32 || ticket.length > 128) return null
    const entry = this.tickets.get(ticket)
    if (!entry) return null
    this.tickets.delete(ticket)
    if (entry.expiresAt <= this.now().getTime()) return null
    return entry.userId
  }

  private pruneTickets(now: number): void {
    for (const [ticket, entry] of this.tickets) {
      if (entry.expiresAt <= now) this.tickets.delete(ticket)
    }
  }

  // -------------------------------------------------------------------------
  // Connections
  // -------------------------------------------------------------------------

  channelsForPrincipal(principal: RealtimePrincipal): string[] {
    return channelsForScopes(principal.scopes, this.tenantId)
  }

  /** Registers an upgraded socket. Channel access is fixed at connect time. */
  attachSocket(socket: WebSocket, principal: RealtimePrincipal): string | null {
    if (!this.enabled) {
      socket.close(1013, 'Realtime unavailable')
      return null
    }
    const userSet = this.userConnections.get(principal.userId) ?? new Set<string>()
    if (userSet.size >= this.maxConnectionsPerUser) {
      socket.close(1013, 'Too many connections')
      return null
    }
    const id = randomUUID()
    const channels = new Set(this.channelsForPrincipal(principal))
    const connection: Connection = {
      id,
      socket,
      userId: principal.userId,
      channels,
      alive: true,
      invalidMessages: 0,
      connectedAt: Date.now(),
    }
    this.connections.set(id, connection)
    userSet.add(id)
    this.userConnections.set(principal.userId, userSet)
    for (const channel of channels) {
      const set = this.channelConnections.get(channel) ?? new Set<string>()
      set.add(id)
      this.channelConnections.set(channel, set)
    }
    socket.on('pong', () => {
      connection.alive = true
    })
    socket.on('message', data => {
      this.handleClientMessage(id, data)
    })
    socket.on('close', () => this.removeConnection(id))
    socket.on('error', () => this.removeConnection(id))
    this.send(socket, {
      type: 'ready',
      connectionId: id,
      channels: [...channels],
      heartbeatMs: this.heartbeatMs,
      serverTime: this.now().toISOString(),
    })
    return id
  }

  removeConnection(connectionId: string): void {
    const connection = this.connections.get(connectionId)
    if (!connection) return
    this.connections.delete(connectionId)
    const userSet = this.userConnections.get(connection.userId)
    if (userSet) {
      userSet.delete(connectionId)
      if (userSet.size === 0) this.userConnections.delete(connection.userId)
    }
    for (const channel of connection.channels) {
      const set = this.channelConnections.get(channel)
      if (set) {
        set.delete(connectionId)
        if (set.size === 0) this.channelConnections.delete(channel)
      }
    }
  }

  connectionCount(): number {
    return this.connections.size
  }

  /** Inbound client messages are never trusted to publish or subscribe. */
  handleClientMessage(connectionId: string, raw: unknown): void {
    const connection = this.connections.get(connectionId)
    if (!connection) return
    const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw)
    const reject = (code: string, message: string) => {
      connection.invalidMessages += 1
      this.send(connection.socket, { type: 'error', code, message })
      if (connection.invalidMessages >= MAX_INVALID_MESSAGES) {
        connection.socket.close(1008, 'Policy violation')
        this.removeConnection(connectionId)
      }
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_MESSAGE_BYTES) {
      reject('MESSAGE_TOO_LARGE', 'Message too large.')
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      reject('INVALID_MESSAGE', 'Message must be valid JSON.')
      return
    }
    const result = clientMessageSchema.safeParse(parsed)
    if (!result.success) {
      reject('FORBIDDEN_MESSAGE', 'Clients may only send ping or ack messages.')
      return
    }
    if (result.data.type === 'ping') {
      this.send(connection.socket, { type: 'pong', at: this.now().toISOString() })
      return
    }
    try {
      this.onAck?.(connection.userId, result.data.eventIds)
    } catch {
      // Ack handling must not break the connection.
    }
    this.send(connection.socket, { type: 'ack', eventIds: result.data.eventIds })
  }

  // -------------------------------------------------------------------------
  // Publishing and delivery
  // -------------------------------------------------------------------------

  publish(input: RealtimePublishInput): PublishResult {
    if (!this.enabled) throw new Error('Realtime transport is disabled.')
    if (!Array.isArray(input.channels) || input.channels.length === 0 || input.channels.length > 20) {
      throw new Error('A realtime event needs 1 to 20 valid channels.')
    }
    if (!input.channels.every(isValidChannel)) throw new Error('Invalid realtime channel name.')
    const { type, data } = validateEvent(input.type, input.data)
    const now = this.now()
    const nowMs = now.getTime()
    if (input.dedupeKey) {
      const existing = this.dedupe.get(input.dedupeKey)
      if (existing && existing.expiresAt > nowMs) {
        this.duplicatePublishes += 1
        return { event: existing.event, delivered: 0, duplicate: true }
      }
    }
    const event: RealtimeEvent = { id: randomUUID(), v: 1, type, issuedAt: now.toISOString(), data }
    if (input.dedupeKey) this.dedupe.set(input.dedupeKey, { event, expiresAt: nowMs + this.dedupeTtlMs })
    this.pruneDedupe(nowMs)
    this.eventsPublished += 1
    this.lastEventAt = event.issuedAt
    this.lastEventByType[type] = event.issuedAt
    const delivered = this.deliverLocal(event, input.channels)
    try {
      this.bridge?.publish(event, [...new Set(input.channels)])
    } catch {
      // Local delivery already happened; fan-out failures are reflected in bridge status.
    }
    return { event, delivered, duplicate: false }
  }

  /** Accepts an event from another API instance through Redis pub/sub. */
  receiveRemote(raw: unknown, channels: unknown): number {
    if (!this.enabled) return 0
    if (!Array.isArray(channels) || channels.length === 0 || channels.length > 20) return 0
    if (!channels.every(channel => typeof channel === 'string' && isValidChannel(channel))) return 0
    const parsed = realtimeEventSchema.safeParse(raw)
    if (!parsed.success) return 0
    if (!isRealtimeEventType(parsed.data.type)) return 0
    const check = EVENT_DATA_SCHEMAS_SAFE(parsed.data.type, parsed.data.data)
    if (!check) return 0
    return this.deliverLocal({ ...parsed.data, type: parsed.data.type, data: check }, channels as string[])
  }

  private deliverLocal(event: RealtimeEvent, channels: string[]): number {
    const nowMs = this.now().getTime()
    if (this.seenEventIds.has(event.id)) return 0
    this.seenEventIds.set(event.id, nowMs + this.dedupeTtlMs)
    this.pruneSeen(nowMs)
    const targets = new Set<string>()
    for (const channel of channels) {
      const set = this.channelConnections.get(channel)
      if (set) for (const id of set) targets.add(id)
    }
    let delivered = 0
    const payload = JSON.stringify({ type: 'event', event })
    for (const id of targets) {
      const connection = this.connections.get(id)
      if (!connection) continue
      if (connection.socket.readyState !== WebSocket.OPEN) continue
      if (connection.socket.bufferedAmount > this.maxBufferedBytes) {
        this.droppedEvents += 1
        connection.socket.close(1013, 'Slow consumer')
        this.removeConnection(id)
        continue
      }
      this.sendRaw(connection.socket, payload)
      delivered += 1
    }
    return delivered
  }

  private send(socket: WebSocket, message: Record<string, unknown>): void {
    if (socket.readyState !== WebSocket.OPEN) return
    this.sendRaw(socket, JSON.stringify(message))
  }

  private sendRaw(socket: WebSocket, payload: string): void {
    try {
      socket.send(payload)
    } catch {
      // Socket errors are handled by the close/error listeners.
    }
  }

  private pruneDedupe(nowMs: number): void {
    if (this.dedupe.size < 5000) return
    for (const [key, entry] of this.dedupe) {
      if (entry.expiresAt <= nowMs) this.dedupe.delete(key)
    }
  }

  private pruneSeen(nowMs: number): void {
    if (this.seenEventIds.size < 5000) return
    for (const [id, expiresAt] of this.seenEventIds) {
      if (expiresAt <= nowMs) this.seenEventIds.delete(id)
    }
  }

  // -------------------------------------------------------------------------
  // Heartbeat and lifecycle
  // -------------------------------------------------------------------------

  start(): void {
    if (this.heartbeatTimer || !this.enabled) return
    this.heartbeatTimer = setInterval(() => this.heartbeat(), this.heartbeatMs)
    this.heartbeatTimer.unref?.()
  }

  heartbeat(): void {
    for (const [id, connection] of this.connections) {
      if (!connection.alive) {
        connection.socket.terminate()
        this.removeConnection(id)
        continue
      }
      connection.alive = false
      try {
        connection.socket.ping()
      } catch {
        this.removeConnection(id)
      }
    }
  }

  status(): RealtimeHubStatus {
    return {
      enabled: this.enabled,
      tenantId: this.tenantId,
      transport: 'websocket',
      activeConnections: this.connections.size,
      connectedUsers: this.userConnections.size,
      eventsPublished: this.eventsPublished,
      duplicatePublishes: this.duplicatePublishes,
      droppedEvents: this.droppedEvents,
      lastEventAt: this.lastEventAt,
      lastEventByType: { ...this.lastEventByType },
      heartbeatMs: this.heartbeatMs,
      staleAfterSeconds: this.staleAfterSeconds,
      redis: this.bridge ? this.bridge.status() : 'NOT_CONFIGURED',
      redisHealth: this.bridge?.health?.() ?? null,
    }
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    for (const [id, connection] of this.connections) {
      try {
        connection.socket.close(1001, 'Server shutting down')
      } catch {
        // Ignore close errors during shutdown.
      }
      this.removeConnection(id)
    }
    this.tickets.clear()
  }
}

/** Small helper kept outside the class so a malformed Redis payload can never throw. */
function EVENT_DATA_SCHEMAS_SAFE(type: RealtimeEventType, data: unknown): Record<string, unknown> | null {
  if (!REALTIME_EVENT_TYPES.includes(type)) return null
  try {
    return validateEvent(type, data).data
  } catch {
    return null
  }
}
