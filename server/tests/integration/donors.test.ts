import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { seedDatabase } from '../../src/db/seed.ts'
import { hashPassword } from '../../src/lib/password.ts'
import { createPrismaClient } from '../../src/lib/prisma.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../helpers/testDatabase.ts'
import { auth, createBankRow, createUser, login, uniq } from '../helpers/factories.ts'

const testClient = createPrismaClient(resolveTestDatabaseUrl())
const PASSWORD = 'Strong-Pass-2026'
const PASSWORD_HASH = await hashPassword(PASSWORD)

const app = createApp({
  prisma: testClient,
  authRateLimit: false,
  requestRateLimit: false,
  checkDatabase: async () => ({ status: 'up', latencyMs: 0 }),
})

async function donorUser(role: 'DONOR' | 'PATIENT' = 'DONOR') {
  const n = uniq()
  const email = `donor${n}@demo.pulse-connect.example`
  const user = await createUser(testClient, { email, role, passwordHash: PASSWORD_HASH, fullName: `[DEMO] Donor ${n}` })
  const token = await login(app, email, PASSWORD)
  return { user, token }
}

async function createDonor(userId: string, overrides: Record<string, unknown> = {}) {
  return testClient.donor.create({
    data: {
      userId,
      bloodGroup: 'O_NEG',
      availability: 'UNAVAILABLE',
      verificationStatus: 'VERIFIED',
      state: 'Maharashtra',
      district: 'Nagpur',
      approxArea: 'Demo Area',
      ...overrides,
    },
  })
}

beforeEach(async () => {
  await resetTestDatabase(testClient)
  await seedDatabase(testClient, { mode: 'production' })
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('donor profile, availability and consents', () => {
  it('requires consents before becoming available and revokes availability when a matching consent is removed', async () => {
    const { user, token } = await donorUser()
    const donor = await createDonor(user.id)

    const profile = await request(app).get('/api/v1/donors/me').set(auth(token)).expect(200)
    expect(profile.body.donor).toMatchObject({
      id: donor.id,
      fullName: expect.stringContaining('[DEMO]'),
      availability: 'UNAVAILABLE',
      verificationStatus: 'VERIFIED',
      matchingReady: false,
    })
    expect(profile.body.donor.consents).toHaveLength(4)
    expect(profile.body.donor.consents.every((item: { granted: boolean }) => item.granted === false)).toBe(true)
    expect(profile.body.donor).not.toHaveProperty('addressEncrypted')
    expect(profile.body.donor).not.toHaveProperty('approxLatitude')

    const blocked = await request(app)
      .patch('/api/v1/donors/me/availability')
      .set(auth(token))
      .send({ availability: 'AVAILABLE' })
      .expect(409)
    expect(blocked.body.error.code).toBe('CONSENT_REQUIRED')

    await request(app).post('/api/v1/donors/me/consents').set(auth(token)).send({ type: 'DATA_PROCESSING', granted: true }).expect(200)
    const granted = await request(app).post('/api/v1/donors/me/consents').set(auth(token)).send({ type: 'LOCATION_SHARING', granted: true }).expect(200)
    expect(granted.body.consent).toMatchObject({ type: 'LOCATION_SHARING', granted: true, version: '2026-1' })

    const available = await request(app)
      .patch('/api/v1/donors/me/availability')
      .set(auth(token))
      .send({ availability: 'AVAILABLE' })
      .expect(200)
    expect(available.body.donor).toMatchObject({ availability: 'AVAILABLE', matchingReady: true })

    // Non-matching consent changes do not change availability.
    const notifications = await request(app)
      .post('/api/v1/donors/me/consents')
      .set(auth(token))
      .send({ type: 'NOTIFICATIONS', granted: false })
      .expect(200)
    expect(notifications.body.donor.availability).toBe('AVAILABLE')

    const revoked = await request(app)
      .post('/api/v1/donors/me/consents')
      .set(auth(token))
      .send({ type: 'LOCATION_SHARING', granted: false })
      .expect(200)
    expect(revoked.body.consent).toMatchObject({ type: 'LOCATION_SHARING', granted: false })
    expect(revoked.body.donor).toMatchObject({ availability: 'UNAVAILABLE', matchingReady: false })

    const consents = await request(app).get('/api/v1/donors/me/consents').set(auth(token)).expect(200)
    expect(consents.body.items.find((item: { type: string }) => item.type === 'DATA_PROCESSING')).toMatchObject({ granted: true })
    expect(consents.body.items.find((item: { type: string }) => item.type === 'LOCATION_SHARING')).toMatchObject({ granted: false })

    const audit = await testClient.auditLog.findMany({
      where: { entityId: donor.id, action: { in: ['DONOR_AVAILABILITY_UPDATED', 'DONOR_CONSENT_UPDATED'] } },
      orderBy: { createdAt: 'asc' },
    })
    expect(audit.length).toBeGreaterThanOrEqual(5)
    expect(audit.some(entry => entry.action === 'DONOR_AVAILABILITY_UPDATED')).toBe(true)
    const serialized = JSON.stringify(audit)
    expect(serialized).not.toContain(user.email ?? 'no-email')
    expect(serialized).not.toContain('Demo Area')
  })

  it('validates bodies and blocks non-donor accounts or donors without a profile', async () => {
    const { user, token } = await donorUser()
    await createDonor(user.id)

    await request(app).patch('/api/v1/donors/me/availability').set(auth(token)).send({ availability: 'SLEEPING' }).expect(400)
    await request(app).patch('/api/v1/donors/me/availability').set(auth(token)).send({ availability: 'AVAILABLE', extra: true }).expect(400)
    await request(app).post('/api/v1/donors/me/consents').set(auth(token)).send({ type: 'DATA_PROCESSING', granted: true, role: 'ADMIN' }).expect(400)
    await request(app).post('/api/v1/donors/me/consents').set(auth(token)).send({ type: 'UNKNOWN', granted: true }).expect(400)

    const patient = await donorUser('PATIENT')
    await request(app).get('/api/v1/donors/me').set(auth(patient.token)).expect(403)

    const lonely = await donorUser('DONOR')
    const missing = await request(app).get('/api/v1/donors/me').set(auth(lonely.token)).expect(404)
    expect(missing.body.error.code).toBe('NOT_FOUND')

    await request(app).get('/api/v1/donors/me').expect(401)
  })
})

describe('donor donation history and digital card', () => {
  it('returns only the caller donations and a card built from completed records', async () => {
    const { user, token } = await donorUser()
    const donor = await createDonor(user.id, { lastDonationDate: new Date('2026-11-01T00:00:00.000Z') })
    const other = await donorUser()
    const otherDonor = await createDonor(other.user.id)
    const bank = await createBankRow(testClient, { name: '[DEMO] Card Test Blood Bank' })

    await testClient.donationRecord.create({
      data: {
        donorId: donor.id,
        bloodBankId: bank.id,
        bloodGroup: 'O_NEG',
        units: 1,
        status: 'COMPLETED',
        donatedAt: new Date('2026-11-01T09:00:00.000Z'),
        certificateCode: `SYNTH-CERT-${uniq()}`,
      },
    })
    await testClient.donationRecord.create({
      data: {
        donorId: donor.id,
        bloodBankId: bank.id,
        bloodGroup: 'O_NEG',
        units: 2,
        status: 'COMPLETED',
        donatedAt: new Date('2026-10-01T09:00:00.000Z'),
      },
    })
    await testClient.donationRecord.create({
      data: {
        donorId: donor.id,
        bloodGroup: 'O_NEG',
        units: 1,
        status: 'SCHEDULED',
        scheduledAt: new Date('2026-12-30T09:00:00.000Z'),
      },
    })
    await testClient.donationRecord.create({
      data: { donorId: otherDonor.id, bloodGroup: 'O_NEG', units: 1, status: 'COMPLETED', donatedAt: new Date('2026-12-01T09:00:00.000Z') },
    })

    const donations = await request(app).get('/api/v1/donors/me/donations').set(auth(token)).expect(200)
    expect(donations.body.items).toHaveLength(3)
    expect(donations.body.items[0]).toMatchObject({
      status: 'COMPLETED',
      bloodGroup: 'O_NEG',
      units: 1,
      bloodBank: { id: bank.id, name: '[DEMO] Card Test Blood Bank' },
    })
    expect(donations.body.items.every((item: { id: string }) => item.id !== otherDonor.id)).toBe(true)
    expect(JSON.stringify(donations.body)).not.toContain('2026-12-01')

    const card = await request(app).get('/api/v1/donors/me/card').set(auth(token)).expect(200)
    expect(card.body.card).toMatchObject({
      cardId: `PC-D-${donor.id.replaceAll('-', '').slice(0, 8).toUpperCase()}`,
      bloodGroup: 'O_NEG',
      verificationStatus: 'VERIFIED',
      completedDonations: 2,
      totalUnits: 3,
      lastDonationDate: '2026-11-01',
    })
    expect(card.body.card.note).toContain('not a government ID')
    expect(JSON.stringify(card.body)).not.toContain('certificateCode')
    expect(card.body.donor).not.toHaveProperty('addressEncrypted')
  })
})
