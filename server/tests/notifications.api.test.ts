import express, { type Express, type RequestHandler } from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { AppError } from '../src/lib/errors.ts'
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.ts'
import { requestId } from '../src/middleware/requestId.ts'
import { createJobDefinitions } from '../src/modules/jobs/workers.ts'
import { processJob } from '../src/modules/jobs/queue.ts'
import { createNotificationsRouter } from '../src/modules/notifications/router.ts'
import { sanitizeNotificationData, toNotificationDto } from '../src/modules/notifications/service.ts'
import { RealtimeHub } from '../src/modules/realtime/hub.ts'
import { createFakeRealtimeClient } from './realtimeFake.ts'

const TENANT = 'pulse-connect'
const USER_A = '00000000-0000-4000-8000-0000000000a1'
const USER_B = '00000000-0000-4000-8000-0000000000b2'
const NOW = new Date('2026-12-27T09:00:00.000Z')
const NOTIF_A1 = '00000000-0000-4000-8000-000000000101'
const NOTIF_A2 = '00000000-0000-4000-8000-000000000102'
const NOTIF_B1 = '00000000-0000-4000-8000-000000000201'

const fakeAuth: RequestHandler = (req, _res, next) => {
  const userId = req.header('x-test-user')
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
    return
  }
  req.auth = { userId, roles: ['PATIENT'], permissions: ['requests.create'] }
  next()
}

function makeHarness() {
  const fake = createFakeRealtimeClient(() => NOW)
  const app: Express = express()
  app.use(requestId)
  app.use(express.json())
  app.use('/api/v1/notifications', createNotificationsRouter({ client: fake.client as PrismaClient, authenticate: fakeAuth }))
  app.use(notFoundHandler)
  app.use(errorHandler)
  return { app, fake }
}

function seedNotifications(fake: ReturnType<typeof createFakeRealtimeClient>) {
  fake.db.notification.push(
    {
      id: NOTIF_A1,
      userId: USER_A,
      channel: 'IN_APP',
      type: 'DONOR_ACCEPTED',
      title: 'A donor accepted request SOS-1',
      body: 'Hospital staff will confirm next steps.',
      data: { requestId: '00000000-0000-4000-8000-0000000000f6', requestCode: 'SOS-1', patientName: 'Synthetic Patient', contactPhone: '9000000000' },
      status: 'SENT',
      relatedRequestId: null,
      dedupeKey: 'dedupe-1',
      providerMessageId: null,
      attemptCount: 1,
      lastError: null,
      nextAttemptAt: null,
      sentAt: NOW,
      deliveredAt: null,
      readAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: NOTIF_A2,
      userId: USER_A,
      channel: 'IN_APP',
      type: 'PUSH_TEST',
      title: 'Failed push notification',
      body: 'Never delivered.',
      data: null,
      status: 'FAILED',
      relatedRequestId: null,
      dedupeKey: 'dedupe-2',
      providerMessageId: null,
      attemptCount: 1,
      lastError: 'PUSH_NOT_CONFIGURED',
      nextAttemptAt: null,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      createdAt: new Date('2026-12-26T09:00:00.000Z'),
      updatedAt: NOW,
    },
    {
      id: NOTIF_B1,
      userId: USER_B,
      channel: 'IN_APP',
      type: 'DONOR_ACCEPTED',
      title: 'Other user notification',
      body: 'Private to user B.',
      data: null,
      status: 'SENT',
      relatedRequestId: null,
      dedupeKey: 'dedupe-3',
      providerMessageId: null,
      attemptCount: 1,
      lastError: null,
      nextAttemptAt: null,
      sentAt: NOW,
      deliveredAt: null,
      readAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  )
}

describe('notification privacy and projection', () => {
  it('sanitizes notification data and drops personal or unknown keys', () => {
    expect(sanitizeNotificationData({ requestId: 'x', requestCode: 'SOS-1', patientName: 'Name', phone: '9', bloodGroup: 'O_NEG' })).toEqual({
      requestId: 'x',
      requestCode: 'SOS-1',
      bloodGroup: 'O_NEG',
    })
    expect(sanitizeNotificationData({ patientName: 'Name' })).toBeNull()
    expect(sanitizeNotificationData('text')).toBeNull()
    const dto = toNotificationDto({
      id: NOTIF_A1,
      userId: USER_A,
      channel: 'IN_APP',
      type: 'X',
      title: 'T',
      body: 'B',
      data: { requestId: 'rid', patientName: 'P' },
      status: 'SENT',
      relatedRequestId: null,
      dedupeKey: null,
      providerMessageId: null,
      attemptCount: 0,
      lastError: null,
      nextAttemptAt: null,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    } as never)
    expect(JSON.stringify(dto)).not.toContain('patientName')
  })
})

describe('notification centre API', () => {
  it('lists only the caller notifications with unread counts and safe projections', async () => {
    const { app, fake } = makeHarness()
    seedNotifications(fake)
    const list = await request(app).get('/api/v1/notifications').set('x-test-user', USER_A)
    expect(list.status).toBe(200)
    expect(list.body.items.map((item: { id: string }) => item.id)).toEqual([NOTIF_A1, NOTIF_A2])
    expect(list.body.unreadCount).toBe(1)
    expect(JSON.stringify(list.body)).not.toContain('Synthetic Patient')
    expect(JSON.stringify(list.body)).not.toContain('9000000000')
    expect(JSON.stringify(list.body)).not.toContain('Private to user B')

    const unread = await request(app).get('/api/v1/notifications?unreadOnly=true').set('x-test-user', USER_A)
    expect(unread.body.items.map((item: { id: string }) => item.id)).toEqual([NOTIF_A1])
    const count = await request(app).get('/api/v1/notifications/unread-count').set('x-test-user', USER_A)
    expect(count.body).toEqual({ unreadCount: 1 })
    const other = await request(app).get('/api/v1/notifications/unread-count').set('x-test-user', USER_B)
    expect(other.body).toEqual({ unreadCount: 1 })
    const unauthenticated = await request(app).get('/api/v1/notifications')
    expect(unauthenticated.status).toBe(401)
  })

  it('blocks cross-user reads and actions', async () => {
    const { app, fake } = makeHarness()
    seedNotifications(fake)
    expect((await request(app).get(`/api/v1/notifications/${NOTIF_B1}`).set('x-test-user', USER_A)).status).toBe(404)
    expect((await request(app).post(`/api/v1/notifications/${NOTIF_B1}/read`).set('x-test-user', USER_A)).status).toBe(404)
    expect((await request(app).post(`/api/v1/notifications/${NOTIF_B1}/unread`).set('x-test-user', USER_A)).status).toBe(404)
    expect((await request(app).get(`/api/v1/notifications/${NOTIF_B1}/history`).set('x-test-user', USER_A)).status).toBe(404)
    const row = fake.db.notification.find(item => item.id === NOTIF_B1)!
    expect(row.status).toBe('SENT')
    expect(row.readAt).toBeNull()
    // Invalid id format is rejected by validation.
    expect((await request(app).get('/api/v1/notifications/not-a-uuid').set('x-test-user', USER_A)).status).toBe(400)
  })

  it('supports read, unread, read-all and refuses to mark failed deliveries as read', async () => {
    const { app, fake } = makeHarness()
    seedNotifications(fake)
    const read = await request(app).post(`/api/v1/notifications/${NOTIF_A1}/read`).set('x-test-user', USER_A)
    expect(read.status).toBe(200)
    expect(read.body.notification).toMatchObject({ status: 'READ' })
    expect(read.body.notification.readAt).toBeTruthy()
    expect(read.body.notification.deliveredAt).toBeTruthy()
    // Repeating read is idempotent and does not touch user B.
    const again = await request(app).post(`/api/v1/notifications/${NOTIF_A1}/read`).set('x-test-user', USER_A)
    expect(again.status).toBe(200)
    expect(fake.db.notification.find(item => item.id === NOTIF_B1)!.status).toBe('SENT')

    const unread = await request(app).post(`/api/v1/notifications/${NOTIF_A1}/unread`).set('x-test-user', USER_A)
    expect(unread.status).toBe(200)
    expect(unread.body.notification).toMatchObject({ status: 'DELIVERED', readAt: null })

    const failedRead = await request(app).post(`/api/v1/notifications/${NOTIF_A2}/read`).set('x-test-user', USER_A)
    expect(failedRead.status).toBe(409)
    const failedUnread = await request(app).post(`/api/v1/notifications/${NOTIF_A2}/unread`).set('x-test-user', USER_A)
    expect(failedUnread.status).toBe(409)

    const all = await request(app).post('/api/v1/notifications/read-all').set('x-test-user', USER_A)
    expect(all.status).toBe(200)
    expect(all.body.updated).toBe(1)
    expect(fake.db.notification.find(item => item.id === NOTIF_A1)!.status).toBe('READ')
    expect(fake.db.notification.find(item => item.id === NOTIF_B1)!.status).toBe('SENT')
    const count = await request(app).get('/api/v1/notifications/unread-count').set('x-test-user', USER_A)
    expect(count.body).toEqual({ unreadCount: 0 })
  })

  it('keeps preferences limited to supported channels and never enables push', async () => {
    const { app, fake } = makeHarness()
    const defaults = await request(app).get('/api/v1/notifications/preferences').set('x-test-user', USER_A)
    expect(defaults.status).toBe(200)
    expect(defaults.body.preferences).toMatchObject({
      inAppEnabled: true,
      operationalAlerts: true,
      pushEnabled: false,
      pushProvider: { status: 'NOT_CONFIGURED' },
      supported: { inApp: true, operationalAlerts: true, push: false, email: false, sms: false },
    })
    const push = await request(app).put('/api/v1/notifications/preferences').set('x-test-user', USER_A).send({ pushEnabled: true })
    expect(push.status).toBe(409)
    expect(push.body.error.code).toBe('PUSH_NOT_CONFIGURED')
    expect(fake.db.notificationPreference).toHaveLength(0)
    const email = await request(app).put('/api/v1/notifications/preferences').set('x-test-user', USER_A).send({ emailEnabled: true })
    expect(email.status).toBe(409)
    const sms = await request(app).put('/api/v1/notifications/preferences').set('x-test-user', USER_A).send({ smsEnabled: true })
    expect(sms.status).toBe(409)
    const extra = await request(app).put('/api/v1/notifications/preferences').set('x-test-user', USER_A).send({ inAppEnabled: false, admin: true })
    expect(extra.status).toBe(400)
    const empty = await request(app).put('/api/v1/notifications/preferences').set('x-test-user', USER_A).send({})
    expect(empty.status).toBe(400)

    const saved = await request(app).put('/api/v1/notifications/preferences').set('x-test-user', USER_A).send({ inAppEnabled: false, operationalAlerts: false })
    expect(saved.status).toBe(200)
    expect(saved.body.preferences).toMatchObject({ inAppEnabled: false, operationalAlerts: false, pushEnabled: false })
    const audit = fake.db.auditLog.find(row => row.action === 'NOTIFICATION_PREFERENCES_UPDATED')
    expect(audit).toBeTruthy()
    expect(audit?.actorId).toBe(USER_A)
  })

  it('registers push devices for storage only and keeps the push provider NOT_CONFIGURED', async () => {
    const { app, fake } = makeHarness()
    const token = 'synthetic-device-token-1234567890'
    const registered = await request(app).post('/api/v1/notifications/devices').set('x-test-user', USER_A).send({ token, platform: 'ANDROID' })
    expect(registered.status).toBe(201)
    expect(registered.body.pushProvider.status).toBe('NOT_CONFIGURED')
    expect(registered.body.device.platform).toBe('ANDROID')
    const deviceId = registered.body.device.id as string
    const audit = fake.db.auditLog.find(row => row.action === 'PUSH_DEVICE_REGISTERED')
    expect(audit).toBeTruthy()
    // The token itself is never written to the audit row.
    expect(JSON.stringify(audit)).not.toContain(token)

    // The same token cannot be registered by another user.
    const stolen = await request(app).post('/api/v1/notifications/devices').set('x-test-user', USER_B).send({ token, platform: 'ANDROID' })
    expect(stolen.status).toBe(409)
    // Re-registering by the same user updates the existing device.
    const again = await request(app).post('/api/v1/notifications/devices').set('x-test-user', USER_A).send({ token, platform: 'ANDROID' })
    expect(again.status).toBe(201)
    expect(fake.db.pushDevice).toHaveLength(1)

    // Another user cannot remove the device.
    expect((await request(app).delete(`/api/v1/notifications/devices/${deviceId}`).set('x-test-user', USER_B)).status).toBe(404)
    expect(fake.db.pushDevice[0]!.isActive).toBe(true)
    const removed = await request(app).delete(`/api/v1/notifications/devices/${deviceId}`).set('x-test-user', USER_A)
    expect(removed.status).toBe(200)
    expect(fake.db.pushDevice[0]!.isActive).toBe(false)
  })

  it('returns delivery status and attempt history for an own notification', async () => {
    const { app, fake } = makeHarness()
    seedNotifications(fake)
    fake.db.backgroundJob.push({
      id: '00000000-0000-4000-8000-000000000301',
      type: 'notification.deliver',
      dedupeKey: `notification:${NOTIF_A1}:deliver`,
      entityId: NOTIF_A1,
      payload: { notificationId: NOTIF_A1 },
      status: 'SUCCEEDED',
      attempts: 1,
      maxAttempts: 3,
      runAt: NOW,
      lockedAt: null,
      lastError: null,
      result: { sent: true },
      createdAt: NOW,
      updatedAt: NOW,
    })
    const history = await request(app).get(`/api/v1/notifications/${NOTIF_A1}/history`).set('x-test-user', USER_A)
    expect(history.status).toBe(200)
    expect(history.body.delivery).toMatchObject({ channel: 'IN_APP', status: 'SENT', pushProvider: { status: 'NOT_CONFIGURED' } })
    expect(history.body.attempts).toHaveLength(1)
    expect(history.body.attempts[0]).toMatchObject({ status: 'SUCCEEDED', attempts: 1 })
  })
})

describe('notification delivery jobs', () => {
  async function deliver(fake: ReturnType<typeof createFakeRealtimeClient>, hub: RealtimeHub | null, notificationId: string) {
    const definitions = createJobDefinitions()
    const job = {
      id: '00000000-0000-4000-8000-000000000401',
      type: 'notification.deliver',
      dedupeKey: `notification:${notificationId}:deliver`,
      entityId: notificationId,
      payload: { notificationId },
      status: 'RUNNING',
      attempts: 1,
      maxAttempts: 3,
      runAt: NOW,
      lockedAt: NOW,
      lastError: null,
      result: null,
      createdAt: NOW,
      updatedAt: NOW,
    }
    fake.db.backgroundJob.push(job)
    return processJob(fake.client as PrismaClient, job as never, definitions['notification.deliver']!, { now: NOW, retryBaseMs: 1000, hub })
  }

  it('delivers in-app notifications as SENT and emits an ID-only realtime event', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const hub = new RealtimeHub({ tenantId: TENANT })
    const sent: string[] = []
    const socket = {
      readyState: 1,
      bufferedAmount: 0,
      on() {},
      send(payload: string) {
        sent.push(payload)
      },
      close() {},
      ping() {},
      terminate() {},
    }
    hub.attachSocket(socket as never, { userId: USER_A, roles: ['PATIENT'], permissions: ['requests.create'], scopes: [{ kind: 'user', id: USER_A }] })
    fake.db.notification.push({
      id: NOTIF_A1,
      userId: USER_A,
      channel: 'IN_APP',
      type: 'DONOR_ACCEPTED',
      title: 'A donor accepted request SOS-1',
      body: 'Patient details should never be broadcast.',
      data: { requestId: '00000000-0000-4000-8000-0000000000f6' },
      status: 'QUEUED',
      attemptCount: 0,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      lastError: null,
      nextAttemptAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    const outcome = await deliver(fake, hub, NOTIF_A1)
    expect(outcome).toBe('SUCCEEDED')
    const row = fake.db.notification[0]!
    expect(row.status).toBe('SENT')
    expect(row.attemptCount).toBe(1)
    expect(row.sentAt).toBeTruthy()
    const eventMessages = sent
      .map(item => JSON.parse(item) as { type: string; event?: { type: string; data: Record<string, unknown> } })
      .filter(message => message.type === 'event')
    expect(eventMessages).toHaveLength(1)
    expect(eventMessages[0]!.event).toMatchObject({ type: 'notification.created', data: { notificationId: NOTIF_A1, notificationType: 'DONOR_ACCEPTED' } })
    expect(JSON.stringify(eventMessages[0])).not.toContain('Patient details')
    expect(JSON.stringify(eventMessages[0])).not.toContain('SOS-1')

    // Running the same delivery again is idempotent: no second event, no second SENT.
    const job2 = { ...fake.db.backgroundJob[0]!, id: '00000000-0000-4000-8000-000000000402', attempts: 1, status: 'RUNNING' }
    fake.db.backgroundJob.push(job2)
    const replay = await processJob(fake.client as PrismaClient, job2 as never, createJobDefinitions()['notification.deliver']!, { now: NOW, retryBaseMs: 1000, hub })
    expect(replay).toBe('SUCCEEDED')
    expect(fake.db.backgroundJob.find(job => job.id === job2.id)!.result).toMatchObject({ skipped: 'ALREADY_SENT' })
    expect(sent.filter(item => JSON.parse(item).type === 'event')).toHaveLength(1)
    hub.close()
  })

  it('never marks push delivery as sent: dead-letters with PUSH_NOT_CONFIGURED', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    fake.db.notification.push({
      id: NOTIF_A2,
      userId: USER_A,
      channel: 'PUSH',
      type: 'DONOR_ACCEPTED',
      title: 'Push attempt',
      body: 'Should not be delivered.',
      data: null,
      status: 'QUEUED',
      attemptCount: 0,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      lastError: null,
      nextAttemptAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    const outcome = await deliver(fake, null, NOTIF_A2)
    expect(outcome).toBe('DEAD_LETTER')
    const row = fake.db.notification[0]!
    expect(row.status).toBe('FAILED')
    expect(row.lastError).toBe('PUSH_NOT_CONFIGURED')
    expect(row.sentAt).toBeNull()
    expect(row.deliveredAt).toBeNull()
    expect(row.attemptCount).toBe(1)
    const job = fake.db.backgroundJob[0]!
    expect(job.status).toBe('DEAD_LETTER')
    expect(job.lastError).toBe('PUSH_NOT_CONFIGURED')
    expect(fake.db.auditLog.some(entry => entry.action === 'NOTIFICATION_DELIVERY_NOT_CONFIGURED')).toBe(true)
    expect(fake.db.auditLog.some(entry => entry.action === 'NOTIFICATION_DELIVERY_SENT')).toBe(false)
  })

  it('respects the in-app preference and marks disabled delivery failed without retry', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    fake.db.notificationPreference.push({ id: '00000000-0000-4000-8000-000000000501', userId: USER_A, inAppEnabled: false, operationalAlerts: false, pushEnabled: false, emailEnabled: false, smsEnabled: false, createdAt: NOW, updatedAt: NOW })
    fake.db.notification.push({
      id: NOTIF_A1,
      userId: USER_A,
      channel: 'IN_APP',
      type: 'DONOR_ACCEPTED',
      title: 'Disabled in-app',
      body: 'Preference off.',
      data: null,
      status: 'QUEUED',
      attemptCount: 0,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      lastError: null,
      nextAttemptAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    const outcome = await deliver(fake, null, NOTIF_A1)
    expect(outcome).toBe('DEAD_LETTER')
    expect(fake.db.notification[0]).toMatchObject({ status: 'FAILED', lastError: 'PREFERENCE_DISABLED', sentAt: null })
  })
})
