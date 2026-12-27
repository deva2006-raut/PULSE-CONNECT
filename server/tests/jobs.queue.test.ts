import { describe, expect, it } from 'vitest'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { claimDueJobs, enqueueJob, enqueueScheduledWork, processJob, recoverStaleJobs } from '../src/modules/jobs/queue.ts'
import { NonRetryableJobError } from '../src/modules/jobs/types.ts'
import { createJobDefinitions } from '../src/modules/jobs/workers.ts'
import { RealtimeHub } from '../src/modules/realtime/hub.ts'
import { createFakeRealtimeClient } from './realtimeFake.ts'

const NOW = new Date('2026-12-27T09:00:00.000Z')
const TENANT = 'pulse-connect'
const BANK = '00000000-0000-4000-8000-0000000000e5'
const REQ = '00000000-0000-4000-8000-0000000000f6'
const USER_A = '00000000-0000-4000-8000-0000000000a1'
const USER_B = '00000000-0000-4000-8000-0000000000b2'
const NOTIF = '00000000-0000-4000-8000-000000000101'

describe('background job queue', () => {
  it('enqueues idempotently per dedupe key and validates payloads', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const first = await enqueueJob(fake.client as PrismaClient, {
      type: 'notification.deliver',
      payload: { notificationId: NOTIF },
      dedupeKey: `notification:${NOTIF}:deliver`,
      entityId: NOTIF,
    }, { maxAttempts: 3 })
    expect(first.created).toBe(true)
    const second = await enqueueJob(fake.client as PrismaClient, {
      type: 'notification.deliver',
      payload: { notificationId: NOTIF },
      dedupeKey: `notification:${NOTIF}:deliver`,
      entityId: NOTIF,
    })
    expect(second.created).toBe(false)
    expect(second.job.id).toBe(first.job.id)
    expect(fake.db.backgroundJob).toHaveLength(1)
    await expect(
      enqueueJob(fake.client as PrismaClient, { type: 'notification.deliver', payload: { notificationId: 'bad' } }),
    ).rejects.toThrow()
    await expect(
      enqueueJob(fake.client as PrismaClient, { type: 'notification.deliver', payload: { notificationId: NOTIF, extra: 1 } }),
    ).rejects.toThrow()
  })

  it('claims a due job only once and skips future jobs', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    await enqueueJob(fake.client as PrismaClient, { type: 'notification.deliver', payload: { notificationId: NOTIF }, dedupeKey: 'due' }, { now: NOW })
    await enqueueJob(fake.client as PrismaClient, { type: 'notification.deliver', payload: { notificationId: NOTIF }, dedupeKey: 'future' }, { now: new Date(NOW.getTime() + 60_000) })
    const claimed = await claimDueJobs(fake.client as PrismaClient, { now: NOW })
    expect(claimed).toHaveLength(1)
    expect(claimed[0]).toMatchObject({ status: 'RUNNING', attempts: 1, dedupeKey: 'due' })
    const again = await claimDueJobs(fake.client as PrismaClient, { now: NOW })
    expect(again).toHaveLength(0)
    expect(fake.db.backgroundJob.find(job => job.dedupeKey === 'future')).toMatchObject({ status: 'PENDING', attempts: 0 })
  })

  it('retries with backoff, caps attempts and dead-letters with audit metadata', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const { job } = await enqueueJob(fake.client as PrismaClient, {
      type: 'notification.deliver',
      payload: { notificationId: NOTIF },
      dedupeKey: 'retry',
      maxAttempts: 2,
    })
    const failing = {
      run: async () => {
        throw new Error('raw internal database text should never be stored')
      },
      onDeadLetter: async () => {
        deadLetters += 1
      },
    }
    let deadLetters = 0
    fake.db.backgroundJob[0]!.attempts = 1
    const base = { ...job, status: 'RUNNING', attempts: 1, maxAttempts: 2 }
    const first = await processJob(fake.client as PrismaClient, base as never, failing, { now: NOW, retryBaseMs: 1000, hub: null })
    expect(first).toBe('RETRIED')
    const retried = fake.db.backgroundJob[0]!
    expect(retried).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'JOB_FAILED', lockedAt: null })
    expect((retried.runAt as Date).getTime()).toBe(NOW.getTime() + 1000)
    expect(JSON.stringify(retried)).not.toContain('internal database')

    const second = await processJob(fake.client as PrismaClient, { ...retried, status: 'RUNNING', attempts: 2 } as never, failing, { now: NOW, retryBaseMs: 1000, hub: null })
    expect(second).toBe('DEAD_LETTER')
    expect(deadLetters).toBe(1)
    const dead = fake.db.backgroundJob[0]!
    expect(dead).toMatchObject({ status: 'DEAD_LETTER', lastError: 'JOB_FAILED', lockedAt: null })
    const audit = fake.db.auditLog.find(entry => entry.action === 'BACKGROUND_JOB_DEAD_LETTERED')
    expect(audit).toMatchObject({ actorRole: 'SYSTEM', entityType: 'BackgroundJob', entityId: job.id })
    expect(JSON.stringify(audit)).not.toContain('internal database')
    expect(fake.db.auditLog.some(entry => entry.action === 'BACKGROUND_JOB_RETRY_SCHEDULED')).toBe(true)
  })

  it('treats non-retryable errors as immediate dead letters and records success results', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const { job } = await enqueueJob(fake.client as PrismaClient, { type: 'notification.deliver', payload: { notificationId: NOTIF }, dedupeKey: 'nr' })
    const outcome = await processJob(
      fake.client as PrismaClient,
      { ...job, status: 'RUNNING', attempts: 1 } as never,
      { run: async () => { throw new NonRetryableJobError('PUSH_NOT_CONFIGURED') } },
      { now: NOW, retryBaseMs: 1000, hub: null },
    )
    expect(outcome).toBe('DEAD_LETTER')
    expect(fake.db.backgroundJob[0]).toMatchObject({ status: 'DEAD_LETTER', lastError: 'PUSH_NOT_CONFIGURED' })

    const okJob = { ...job, id: '00000000-0000-4000-8000-0000000009a1', dedupeKey: 'ok', status: 'RUNNING', attempts: 1 }
    fake.db.backgroundJob.push(okJob)
    const ok = await processJob(fake.client as PrismaClient, okJob as never, { run: async () => ({ sent: true }) }, { now: NOW, retryBaseMs: 1000, hub: null })
    expect(ok).toBe('SUCCEEDED')
    expect(fake.db.backgroundJob.find(entry => entry.id === okJob.id)).toMatchObject({ status: 'SUCCEEDED', lastError: null, result: { sent: true } })
  })

  it('recovers or dead-letters jobs stuck in RUNNING after a worker crash', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const old = new Date(NOW.getTime() - 20 * 60_000)
    fake.db.backgroundJob.push(
      { id: '00000000-0000-4000-8000-000000000801', type: 'notification.deliver', dedupeKey: 'stale-1', payload: { notificationId: NOTIF }, status: 'RUNNING', attempts: 1, maxAttempts: 3, runAt: NOW, lockedAt: old, lastError: null, result: null, entityId: NOTIF, createdAt: old, updatedAt: old },
      { id: '00000000-0000-4000-8000-000000000802', type: 'notification.deliver', dedupeKey: 'stale-2', payload: { notificationId: NOTIF }, status: 'RUNNING', attempts: 3, maxAttempts: 3, runAt: NOW, lockedAt: old, lastError: null, result: null, entityId: NOTIF, createdAt: old, updatedAt: old },
      { id: '00000000-0000-4000-8000-000000000803', type: 'notification.deliver', dedupeKey: 'fresh', payload: { notificationId: NOTIF }, status: 'RUNNING', attempts: 1, maxAttempts: 3, runAt: NOW, lockedAt: NOW, lastError: null, result: null, entityId: NOTIF, createdAt: NOW, updatedAt: NOW },
    )
    const recovered = await recoverStaleJobs(fake.client as PrismaClient, { now: NOW, lockTtlMs: 5 * 60_000 })
    expect(recovered).toBe(2)
    expect(fake.db.backgroundJob.find(job => job.id === '00000000-0000-4000-8000-000000000801')).toMatchObject({ status: 'PENDING', lastError: 'WORKER_TIMEOUT' })
    expect(fake.db.backgroundJob.find(job => job.id === '00000000-0000-4000-8000-000000000802')).toMatchObject({ status: 'DEAD_LETTER', lastError: 'WORKER_TIMEOUT' })
    expect(fake.db.backgroundJob.find(job => job.id === '00000000-0000-4000-8000-000000000803')).toMatchObject({ status: 'RUNNING' })
  })

  it('schedules queued deliveries, due SOS expiry and daily per-bank work once', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    fake.db.notification.push({ id: NOTIF, userId: USER_A, channel: 'IN_APP', type: 'X', title: 'T', body: 'B', status: 'QUEUED', attemptCount: 0, createdAt: NOW, updatedAt: NOW })
    fake.db.bloodRequest.push(
      { id: REQ, code: 'SOS-1', status: 'MATCHING', neededBy: new Date(NOW.getTime() - 60_000), requestedById: USER_A, hospitalId: null },
      { id: '00000000-0000-4000-8000-0000000000f8', code: 'SOS-2', status: 'FULFILLED', neededBy: new Date(NOW.getTime() - 60_000), requestedById: USER_A, hospitalId: null },
    )
    fake.db.bloodBank.push({ id: BANK, name: 'Synthetic Bank' })
    const created = await enqueueScheduledWork({ client: fake.client as PrismaClient, now: () => NOW })
    expect(created).toBe(4)
    const types = fake.db.backgroundJob.map(job => `${job.type}:${job.dedupeKey}`).sort()
    expect(types).toEqual([
      `inventory.expiry_check:inventory:expiry:${BANK}:2026-12-27`,
      `notification.deliver:notification:${NOTIF}:deliver`,
      `operational.alerts:operational:alerts:${BANK}:2026-12-27`,
      `sos.expire:sos:${REQ}:expire`,
    ])
    // A second tick the same day creates nothing new.
    const again = await enqueueScheduledWork({ client: fake.client as PrismaClient, now: () => NOW })
    expect(again).toBe(0)
    expect(fake.db.backgroundJob).toHaveLength(4)
  })
})

describe('background workers', () => {
  const definitions = createJobDefinitions()

  it('expires SOS requests past needed-by with system audit and a safe event', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const hub = new RealtimeHub({ tenantId: TENANT })
    const sent: string[] = []
    hub.attachSocket(
      { readyState: 1, bufferedAmount: 0, on() {}, send(payload: string) { sent.push(payload) }, close() {}, ping() {}, terminate() {} } as never,
      { userId: USER_A, roles: ['PATIENT'], permissions: ['requests.create'], scopes: [{ kind: 'user', id: USER_A }] },
    )
    fake.db.bloodRequest.push({
      id: REQ,
      code: 'SOS-1',
      status: 'MATCHING',
      neededBy: new Date(NOW.getTime() - 60_000),
      requestedById: USER_A,
      hospitalId: null,
    })
    const job = { id: '00000000-0000-4000-8000-000000000901', type: 'sos.expire', payload: { requestId: REQ }, status: 'RUNNING', attempts: 1, maxAttempts: 2, runAt: NOW, lockedAt: NOW, createdAt: NOW, updatedAt: NOW }
    fake.db.backgroundJob.push(job)
    const outcome = await processJob(fake.client as PrismaClient, job as never, definitions['sos.expire']!, { now: NOW, retryBaseMs: 1000, hub })
    expect(outcome).toBe('SUCCEEDED')
    expect(fake.db.bloodRequest[0]).toMatchObject({ status: 'EXPIRED' })
    expect((fake.db.bloodRequest[0]!.closedAt as Date).getTime()).toBe(NOW.getTime())
    expect(fake.db.donorMatch.length).toBe(0)
    expect(fake.db.requestTimelineEntry).toHaveLength(1)
    expect(fake.db.requestTimelineEntry[0]).toMatchObject({ actorRole: 'SYSTEM' })
    const audit = fake.db.auditLog.find(row => row.action === 'SOS_EXPIRED')
    expect(audit).toMatchObject({ actorRole: 'SYSTEM', entityId: REQ, actorId: null })
    const events = sent.map(item => JSON.parse(item) as { type: string; event?: { type: string; data: Record<string, unknown> } }).filter(m => m.type === 'event')
    expect(events).toHaveLength(1)
    expect(events[0]!.event).toMatchObject({ type: 'sos.status_changed', data: { requestId: REQ, status: 'EXPIRED', reason: 'AUTOMATIC_EXPIRY' } })
    expect(JSON.stringify(events[0])).not.toMatch(/patientName|contactPhone/)

    // A second job for the same request is a no-op.
    const job2 = { ...job, id: '00000000-0000-4000-8000-000000000902' }
    fake.db.backgroundJob.push(job2)
    const second = await processJob(fake.client as PrismaClient, job2 as never, definitions['sos.expire']!, { now: NOW, retryBaseMs: 1000, hub })
    expect(second).toBe('SUCCEEDED')
    expect(fake.db.requestTimelineEntry).toHaveLength(1)
    hub.close()
  })

  it('expires overdue inventory units and closes their active reservations', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    fake.db.inventoryUnit.push(
      { id: '00000000-0000-4000-8000-000000000a11', bloodBankId: BANK, status: 'AVAILABLE', expiryDate: new Date('2026-12-20T00:00:00.000Z') },
      { id: '00000000-0000-4000-8000-000000000a12', bloodBankId: BANK, status: 'AVAILABLE', expiryDate: new Date('2027-01-20T00:00:00.000Z') },
    )
    fake.db.reservation.push({ id: '00000000-0000-4000-8000-000000000b11', inventoryUnitId: '00000000-0000-4000-8000-000000000a11', bloodBankId: BANK, status: 'ACTIVE' })
    const job = { id: '00000000-0000-4000-8000-000000000910', type: 'inventory.expiry_check', payload: { bankId: BANK }, status: 'RUNNING', attempts: 1, maxAttempts: 2, runAt: NOW, lockedAt: NOW, createdAt: NOW, updatedAt: NOW }
    fake.db.backgroundJob.push(job)
    const outcome = await processJob(fake.client as PrismaClient, job as never, definitions['inventory.expiry_check']!, { now: NOW, retryBaseMs: 1000, hub: null })
    expect(outcome).toBe('SUCCEEDED')
    expect(fake.db.inventoryUnit[0]).toMatchObject({ status: 'EXPIRED' })
    expect(fake.db.inventoryUnit[1]).toMatchObject({ status: 'AVAILABLE' })
    expect(fake.db.reservation[0]).toMatchObject({ status: 'EXPIRED' })
    expect(fake.db.auditLog.some(row => row.action === 'INVENTORY_EXPIRED' && row.actorRole === 'SYSTEM')).toBe(true)
    // Repeat run finds nothing overdue.
    const jobReplay = { ...job, id: '00000000-0000-4000-8000-000000000911', attempts: 1 }
    fake.db.backgroundJob.push(jobReplay)
    const replay = await processJob(fake.client as PrismaClient, jobReplay as never, definitions['inventory.expiry_check']!, { now: NOW, retryBaseMs: 1000, hub: null })
    expect(replay).toBe('SUCCEEDED')
    const jobRow = fake.db.backgroundJob.find(row => row.id === '00000000-0000-4000-8000-000000000911')
    expect(jobRow?.result).toMatchObject({ expiredUnits: 0 })
  })

  it('creates daily operational alert notifications for bank staff and respects preferences', async () => {
    const fake = createFakeRealtimeClient(() => NOW)
    const hub = new RealtimeHub({ tenantId: TENANT })
    const sent: string[] = []
    hub.attachSocket(
      { readyState: 1, bufferedAmount: 0, on() {}, send(payload: string) { sent.push(payload) }, close() {}, ping() {}, terminate() {} } as never,
      { userId: USER_A, roles: ['BLOOD_BANK_STAFF'], permissions: ['inventory.read'], scopes: [{ kind: 'user', id: USER_A }, { kind: 'blood_bank', id: BANK }] },
    )
    fake.db.bloodBank.push({ id: BANK, name: 'Synthetic Bank' })
    fake.db.bloodBankStaff.push({ id: '00000000-0000-4000-8000-000000000c11', bloodBankId: BANK, userId: USER_A, isActive: true })
    fake.db.bloodBankStaff.push({ id: '00000000-0000-4000-8000-000000000c12', bloodBankId: BANK, userId: USER_B, isActive: true })
    fake.db.notificationPreference.push({ id: '00000000-0000-4000-8000-000000000c21', userId: USER_B, inAppEnabled: true, operationalAlerts: false, pushEnabled: false, emailEnabled: false, smsEnabled: false })
    fake.db.inventoryUnit.push({
      id: '00000000-0000-4000-8000-000000000a11',
      bloodBankId: BANK,
      unitCode: 'U-1',
      bloodGroup: 'O_NEG',
      status: 'AVAILABLE',
      screeningStatus: 'PASSED',
      expiryDate: new Date('2026-12-28T00:00:00.000Z'),
      component: { code: 'PACKED_RBC' },
    })
    const job = { id: '00000000-0000-4000-8000-000000000920', type: 'operational.alerts', payload: { bankId: BANK }, status: 'RUNNING', attempts: 1, maxAttempts: 2, runAt: NOW, lockedAt: NOW, createdAt: NOW, updatedAt: NOW }
    fake.db.backgroundJob.push(job)
    const outcome = await processJob(fake.client as PrismaClient, job as never, definitions['operational.alerts']!, { now: NOW, retryBaseMs: 1000, hub })
    expect(outcome).toBe('SUCCEEDED')
    // Only USER_A gets a notification; USER_B disabled operational alerts.
    expect(fake.db.notification).toHaveLength(1)
    expect(fake.db.notification[0]).toMatchObject({ userId: USER_A, type: 'OPERATIONAL_ALERT', channel: 'IN_APP', status: 'QUEUED' })
    expect(fake.db.notification[0]!.title).toContain('Synthetic Bank')
    expect(fake.db.notification[0]!.body).not.toMatch(/patient/i)
    // Delivery job is queued and realtime alert is scoped to the bank and admins.
    expect(fake.db.backgroundJob.some(entry => entry.type === 'notification.deliver' && entry.dedupeKey === `notification:${fake.db.notification[0]!.id}:deliver`)).toBe(true)
    const events = sent.map(item => JSON.parse(item) as { type: string; event?: { type: string; data: Record<string, unknown> } }).filter(m => m.type === 'event')
    expect(events).toHaveLength(1)
    expect(events[0]!.event).toMatchObject({ type: 'operational.alert', data: { kind: 'LOW_STOCK', scope: 'BLOOD_BANK', facilityId: BANK } })
    hub.close()
  })
})
