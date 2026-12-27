import type { Notification, NotificationPreference, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { writeAuditLog } from '../../services/auditLog.ts'
import type { Actor } from '../facilities/service.ts'

export const UNREAD_STATUSES = ['QUEUED', 'SENT', 'DELIVERED'] as const
const PUSH_PROVIDER_STATUS = {
  status: 'NOT_CONFIGURED' as const,
  provider: 'none',
  message: 'Push delivery provider is NOT_CONFIGURED. No push message is sent or simulated.',
}

/** Push delivery stays NOT_CONFIGURED until a real provider is approved and tested. */
export function pushProviderStatus() {
  return { ...PUSH_PROVIDER_STATUS }
}

const SAFE_DATA_KEYS = new Set([
  'requestId',
  'requestCode',
  'matchId',
  'bloodGroup',
  'component',
  'priority',
  'bankId',
  'facilityKind',
  'transferId',
  'category',
])

/** Keeps only short scalar coordination fields. Drops anything that looks personal or secret. */
export function sanitizeNotificationData(data: unknown): Record<string, string | number | boolean | null> | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const output: Record<string, string | number | boolean | null> = {}
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (!SAFE_DATA_KEYS.has(key)) continue
    if (typeof value === 'string') output[key] = value.slice(0, 120)
    else if (typeof value === 'number' || typeof value === 'boolean' || value === null) output[key] = value
  }
  return Object.keys(output).length > 0 ? output : null
}

export interface NotificationDto {
  id: string
  channel: string
  type: string
  title: string
  body: string
  data: Record<string, string | number | boolean | null> | null
  status: string
  relatedRequestId: string | null
  attemptCount: number
  lastError: string | null
  nextAttemptAt: string | null
  sentAt: string | null
  deliveredAt: string | null
  readAt: string | null
  createdAt: string
  updatedAt: string
}

export function toNotificationDto(row: Notification): NotificationDto {
  return {
    id: row.id,
    channel: row.channel,
    type: row.type,
    title: row.title,
    body: row.body,
    data: sanitizeNotificationData(row.data),
    status: row.status,
    relatedRequestId: row.relatedRequestId,
    attemptCount: row.attemptCount,
    lastError: row.lastError,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function safeAudit(client: PrismaClient, input: Parameters<typeof writeAuditLog>[0]): Promise<void> {
  try {
    await writeAuditLog(input, client)
  } catch {
    // Audit failures must not break the user request.
  }
}

function actorRole(actor: Actor): string | null {
  return actor.roles[0] ?? null
}

export interface NotificationListQuery {
  limit: number
  cursor?: string
  unreadOnly?: 'true' | 'false'
  status?: Notification['status']
}

export async function listNotifications(client: PrismaClient, actor: Actor, query: NotificationListQuery) {
  const where = {
    userId: actor.userId,
    ...(query.unreadOnly === 'true' || query.status ? { status: query.status ?? { in: [...UNREAD_STATUSES] } } : {}),
  }
  const rows = await client.notification.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  const unreadCount = await client.notification.count({
    where: { userId: actor.userId, status: { in: [...UNREAD_STATUSES] } },
  })
  return {
    items: page.map(toNotificationDto),
    count: page.length,
    unreadCount,
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
    pushProvider: pushProviderStatus(),
  }
}

export async function getUnreadCount(client: PrismaClient, actor: Actor): Promise<{ unreadCount: number }> {
  const unreadCount = await client.notification.count({
    where: { userId: actor.userId, status: { in: [...UNREAD_STATUSES] } },
  })
  return { unreadCount }
}

async function findOwnNotification(client: PrismaClient, actor: Actor, id: string): Promise<Notification> {
  const row = await client.notification.findFirst({ where: { id, userId: actor.userId } })
  if (!row) throw notFound('Notification not found')
  return row
}

export async function getNotification(client: PrismaClient, actor: Actor, id: string) {
  const row = await findOwnNotification(client, actor, id)
  return { notification: toNotificationDto(row) }
}

export async function markNotificationRead(client: PrismaClient, actor: Actor, id: string, now = new Date()) {
  const row = await findOwnNotification(client, actor, id)
  if (row.status === 'FAILED') {
    throw new AppError(409, 'CONFLICT', 'This notification was not delivered and cannot be marked read.')
  }
  if (row.status === 'READ' && row.deliveredAt) return { notification: toNotificationDto(row) }
  const updated = await client.notification.update({
    where: { id: row.id },
    data: {
      status: 'READ',
      readAt: row.readAt ?? now,
      deliveredAt: row.deliveredAt ?? now,
      nextAttemptAt: null,
    },
  })
  return { notification: toNotificationDto(updated) }
}

export async function markNotificationUnread(client: PrismaClient, actor: Actor, id: string) {
  const row = await findOwnNotification(client, actor, id)
  if (row.status === 'FAILED') {
    throw new AppError(409, 'CONFLICT', 'This notification was not delivered and cannot be marked unread.')
  }
  if (row.status !== 'READ') return { notification: toNotificationDto(row) }
  const updated = await client.notification.update({
    where: { id: row.id },
    data: { status: row.deliveredAt ? 'DELIVERED' : 'SENT', readAt: null },
  })
  return { notification: toNotificationDto(updated) }
}

export async function markAllNotificationsRead(client: PrismaClient, actor: Actor, now = new Date()) {
  const result = await client.notification.updateMany({
    where: { userId: actor.userId, status: { in: [...UNREAD_STATUSES] } },
    data: { status: 'READ', readAt: now },
  })
  await client.notification.updateMany({
    where: { userId: actor.userId, status: 'READ', deliveredAt: null },
    data: { deliveredAt: now },
  })
  return { updated: result.count, unreadCount: 0 }
}

export async function getNotificationHistory(client: PrismaClient, actor: Actor, id: string) {
  const row = await findOwnNotification(client, actor, id)
  const jobs = await client.backgroundJob.findMany({
    where: { type: 'notification.deliver', entityId: row.id },
    orderBy: [{ createdAt: 'desc' }],
    take: 20,
    select: {
      id: true,
      status: true,
      attempts: true,
      maxAttempts: true,
      lastError: true,
      runAt: true,
      lockedAt: true,
      createdAt: true,
      updatedAt: true,
    },
  })
  return {
    notification: toNotificationDto(row),
    delivery: {
      channel: row.channel,
      status: row.status,
      attemptCount: row.attemptCount,
      lastError: row.lastError,
      queuedAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      readAt: row.readAt?.toISOString() ?? null,
      pushProvider: pushProviderStatus(),
    },
    attempts: jobs.map(job => ({
      id: job.id,
      status: job.status,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      lastError: job.lastError,
      runAt: job.runAt.toISOString(),
      lockedAt: job.lockedAt?.toISOString() ?? null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    })),
    notice:
      'Delivery history records stored delivery attempts. In-app notifications are delivered through the API and realtime channel. Push, email and SMS providers are NOT_CONFIGURED and are never marked sent.',
  }
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export interface NotificationPreferencesDto {
  inAppEnabled: boolean
  pushEnabled: boolean
  emailEnabled: boolean
  smsEnabled: boolean
  operationalAlerts: boolean
  supported: {
    inApp: boolean
    operationalAlerts: boolean
    push: boolean
    email: boolean
    sms: boolean
  }
  pushProvider: ReturnType<typeof pushProviderStatus>
  updatedAt: string | null
}

function toPreferencesDto(row: NotificationPreference | null): NotificationPreferencesDto {
  return {
    inAppEnabled: row?.inAppEnabled ?? true,
    pushEnabled: false,
    emailEnabled: false,
    smsEnabled: false,
    operationalAlerts: row?.operationalAlerts ?? true,
    supported: { inApp: true, operationalAlerts: true, push: false, email: false, sms: false },
    pushProvider: pushProviderStatus(),
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

export async function getNotificationPreferences(client: PrismaClient, actor: Actor) {
  const row = await client.notificationPreference.findUnique({ where: { userId: actor.userId } })
  return { preferences: toPreferencesDto(row) }
}

export interface NotificationPreferencesInput {
  inAppEnabled?: boolean
  pushEnabled?: boolean
  emailEnabled?: boolean
  smsEnabled?: boolean
  operationalAlerts?: boolean
}

export async function updateNotificationPreferences(
  client: PrismaClient,
  actor: Actor,
  input: NotificationPreferencesInput,
  meta: RequestMeta,
) {
  if (input.pushEnabled === true) {
    throw new AppError(409, 'PUSH_NOT_CONFIGURED', 'Push notifications are not configured. In-app notifications remain available.')
  }
  if (input.emailEnabled === true) {
    throw new AppError(409, 'EMAIL_NOT_CONFIGURED', 'Email notifications are not configured.')
  }
  if (input.smsEnabled === true) {
    throw new AppError(409, 'SMS_NOT_CONFIGURED', 'SMS notifications are not configured.')
  }
  const data = {
    inAppEnabled: input.inAppEnabled ?? true,
    operationalAlerts: input.operationalAlerts ?? true,
    pushEnabled: false,
    emailEnabled: false,
    smsEnabled: false,
  }
  const row = await client.notificationPreference.upsert({
    where: { userId: actor.userId },
    update: {
      ...(input.inAppEnabled !== undefined ? { inAppEnabled: input.inAppEnabled } : {}),
      ...(input.operationalAlerts !== undefined ? { operationalAlerts: input.operationalAlerts } : {}),
      pushEnabled: false,
      emailEnabled: false,
      smsEnabled: false,
    },
    create: { userId: actor.userId, ...data },
  })
  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'NOTIFICATION_PREFERENCES_UPDATED',
    entityType: 'NotificationPreference',
    entityId: row.id,
    metadata: { inAppEnabled: row.inAppEnabled, operationalAlerts: row.operationalAlerts },
    ...meta,
  })
  return { preferences: toPreferencesDto(row) }
}

// ---------------------------------------------------------------------------
// Push device registration (storage only; push provider stays NOT_CONFIGURED)
// ---------------------------------------------------------------------------

export async function registerPushDevice(
  client: PrismaClient,
  actor: Actor,
  input: { token: string; platform: 'ANDROID' | 'IOS' | 'WEB' },
  meta: RequestMeta,
) {
  const existing = await client.pushDevice.findUnique({ where: { token: input.token } })
  if (existing && existing.userId !== actor.userId) {
    throw new AppError(409, 'CONFLICT', 'This device token is registered to another account.')
  }
  const now = new Date()
  const device = existing
    ? await client.pushDevice.update({
        where: { id: existing.id },
        data: { platform: input.platform, isActive: true, lastSeenAt: now },
      })
    : await client.pushDevice.create({
        data: { userId: actor.userId, token: input.token, platform: input.platform, isActive: true, lastSeenAt: now },
      })
  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'PUSH_DEVICE_REGISTERED',
    entityType: 'PushDevice',
    entityId: device.id,
    metadata: { platform: device.platform, isActive: device.isActive },
    ...meta,
  })
  return {
    device: {
      id: device.id,
      platform: device.platform,
      isActive: device.isActive,
      lastSeenAt: device.lastSeenAt.toISOString(),
    },
    pushProvider: pushProviderStatus(),
    notice: 'The device token is stored for a future push provider. Push delivery is NOT_CONFIGURED; in-app notifications work without push.',
  }
}

export async function unregisterPushDevice(client: PrismaClient, actor: Actor, id: string, meta: RequestMeta) {
  const device = await client.pushDevice.findFirst({ where: { id, userId: actor.userId } })
  if (!device) throw notFound('Device not found')
  await client.pushDevice.update({ where: { id: device.id }, data: { isActive: false } })
  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'PUSH_DEVICE_REMOVED',
    entityType: 'PushDevice',
    entityId: device.id,
    metadata: { platform: device.platform },
    ...meta,
  })
  return { unregistered: true, id: device.id }
}
