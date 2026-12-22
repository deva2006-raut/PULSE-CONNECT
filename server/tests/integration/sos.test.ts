import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { seedDatabase } from '../../src/db/seed.ts'
import { decryptField } from '../../src/lib/encryption.ts'
import { hashPassword } from '../../src/lib/password.ts'
import { createPrismaClient } from '../../src/lib/prisma.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../helpers/testDatabase.ts'

const testClient = createPrismaClient(resolveTestDatabaseUrl())
const PASSWORD = 'Strong-Pass-2026'
const PASSWORD_HASH = await hashPassword(PASSWORD)
const PHONE = '+919876543210'
const PATIENT_NAME = 'Test Patient'

const app = createApp({
  prisma: testClient,
  authRateLimit: false,
  requestRateLimit: false,
  checkDatabase: async () => ({ status: 'up', latencyMs: 0 }),
})

let seq = 0
const uniq = () => {
  seq += 1
  return seq
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

async function createHospital(options: { name?: string; district?: string; verified?: boolean } = {}) {
  const n = uniq()
  return testClient.hospital.create({
    data: {
      name: options.name ?? `[DEMO] Test Hospital ${n}`,
      registrationNumber: `TEST-HOSP-${n}`,
      type: 'HOSPITAL',
      phone: '+910000000001',
      email: `hospital${n}@demo.pulse-connect.example`,
      state: 'Maharashtra',
      district: options.district ?? 'Nagpur',
      city: options.district ?? 'Nagpur',
      verificationStatus: options.verified === false ? 'PENDING' : 'VERIFIED',
      verifiedAt: options.verified === false ? null : new Date(),
    },
  })
}

type RoleCode = 'DONOR' | 'PATIENT' | 'HOSPITAL_STAFF' | 'HOSPITAL_ADMIN' | 'ADMIN'

async function createUser(email: string, role: RoleCode, fullName = 'Test User') {
  const roleRow = await testClient.role.findUniqueOrThrow({ where: { code: role } })
  return testClient.user.create({
    data: {
      email,
      fullName,
      passwordHash: PASSWORD_HASH,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      roles: { create: { roleId: roleRow.id } },
    },
    select: { id: true, email: true },
  })
}

async function loginToken(email: string): Promise<string> {
  const response = await request(app).post('/api/v1/auth/login').send({ identifier: email, password: PASSWORD }).expect(200)
  return response.body.accessToken as string
}

async function createStaff(hospitalId: string, email: string) {
  const user = await createUser(email, 'HOSPITAL_STAFF', 'Test Staff')
  await testClient.hospitalStaff.create({ data: { userId: user.id, hospitalId, staffRole: 'COORDINATOR' } })
  const token = await loginToken(email)
  return { ...user, token }
}

async function createDonor(options: {
  email: string
  bloodGroup?: 'O_NEG' | 'O_POS' | 'A_NEG' | 'B_POS' | 'AB_POS' | 'BOMBAY_HH' | 'RH_NULL'
  district?: string
  lat?: number
  lng?: number
  availability?: 'AVAILABLE' | 'UNAVAILABLE' | 'DO_NOT_DISTURB'
  verificationStatus?: 'VERIFIED' | 'UNVERIFIED' | 'PENDING'
  consents?: Array<'DATA_PROCESSING' | 'LOCATION_SHARING'>
  name?: string
}) {
  const user = await createUser(options.email, 'DONOR', options.name ?? 'Test Donor')
  const donor = await testClient.donor.create({
    data: {
      userId: user.id,
      bloodGroup: options.bloodGroup ?? 'O_NEG',
      availability: options.availability ?? 'AVAILABLE',
      verificationStatus: options.verificationStatus ?? 'VERIFIED',
      selfDeclaredHealthy: true,
      state: 'Maharashtra',
      district: options.district ?? 'Nagpur',
      approxArea: 'Demo Area',
      approxLatitude: options.lat ?? 21.1458,
      approxLongitude: options.lng ?? 79.0882,
      searchRadiusKm: 25,
    },
    select: { id: true },
  })
  for (const type of options.consents ?? ['DATA_PROCESSING', 'LOCATION_SHARING']) {
    await testClient.consentRecord.create({
      data: { donorId: donor.id, type, version: 'v1', granted: true },
    })
  }
  const token = await loginToken(options.email)
  return { userId: user.id, donorId: donor.id, email: options.email, token }
}

function sosPayload(hospitalId: string | null, overrides: Record<string, unknown> = {}) {
  return {
    type: 'SOS',
    priority: 'CRITICAL',
    bloodGroup: 'O_NEG',
    component: 'PACKED_RBC',
    unitsRequired: 2,
    patientName: PATIENT_NAME,
    patientAge: 34,
    patientGender: 'FEMALE',
    ...(hospitalId ? { hospitalId } : { hospitalName: '[DEMO] Unlisted Hospital' }),
    state: 'Maharashtra',
    district: 'Nagpur',
    city: 'Nagpur',
    area: 'Demo Area',
    latitude: 21.1458,
    longitude: 79.0882,
    searchRadiusKm: 10,
    contactPhone: PHONE,
    ...overrides,
  }
}

function createRequest(token: string, key: string | null, payload: Record<string, unknown>) {
  let req = request(app).post('/api/v1/requests').set(auth(token))
  if (key !== null) req = req.set('Idempotency-Key', key)
  return req.send(payload)
}

function action(token: string, requestId: string, name: 'verify' | 'matching' | 'escalate' | 'confirm' | 'expire') {
  return request(app).post(`/api/v1/requests/${requestId}/${name}`).set(auth(token)).send({})
}

function donorAction(token: string, matchId: string, name: 'accept' | 'decline', body: unknown = {}) {
  return request(app).post(`/api/v1/matches/${matchId}/${name}`).set(auth(token)).send(body)
}

async function startRequest(options: { hospitalId: string; patientToken: string; payload?: Record<string, unknown> }) {
  const created = await createRequest(
    options.patientToken,
    `idem-${uniq()}-${Date.now()}`,
    sosPayload(options.hospitalId, options.payload),
  ).expect(201)
  return created.body.request as { id: string; code: string; status: string }
}

// One eligible O_NEG donor, request verified, matching started.
async function setupMatchedRequest() {
  const hospital = await createHospital()
  const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT', PATIENT_NAME)
  const patientToken = await loginToken(patient.email)
  const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
  const donor = await createDonor({ email: `donor${uniq()}@example.com`, bloodGroup: 'O_NEG', lat: 21.15, lng: 79.09 })
  const created = await startRequest({ hospitalId: hospital.id, patientToken })
  await action(staff.token, created.id, 'verify').expect(200)
  await action(staff.token, created.id, 'matching').expect(200)
  const match = await testClient.donorMatch.findFirstOrThrow({ where: { requestId: created.id, donorId: donor.donorId } })
  await donorAction(donor.token, match.id, 'accept').expect(200)
  return { hospital, patient, patientToken, staff, donor, requestId: created.id, matchId: match.id, code: created.code }
}

beforeEach(async () => {
  await resetTestDatabase(testClient)
  await seedDatabase(testClient, { mode: 'production' })
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('SOS creation', () => {
  it('persists an authenticated patient SOS correctly, encrypts contact phone and writes timeline + audit', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT', PATIENT_NAME)
    const token = await loginToken(patient.email)

    const response = await createRequest(token, 'idem-key-0001', sosPayload(hospital.id)).expect(201)
    const dto = response.body.request
    expect(response.body.idempotent).toBe(false)
    expect(dto).toMatchObject({
      status: 'PENDING',
      dbStatus: 'SUBMITTED',
      type: 'SOS',
      priority: 'CRITICAL',
      bloodGroup: 'O_NEG',
      component: 'PACKED_RBC',
      unitsRequired: 2,
      patientName: PATIENT_NAME,
      state: 'Maharashtra',
      district: 'Nagpur',
      searchRadiusKm: 10,
      escalated: false,
      isDuplicateSuspect: false,
      hasContactPhone: true,
    })
    expect(dto.code).toMatch(/^SOS-\d{6}-[0-9A-F]{6}$/)
    expect(dto.hospital).toEqual({ id: hospital.id, name: hospital.name })
    // The contact phone must never come back in any response field.
    expect(JSON.stringify(response.body)).not.toContain(PHONE)

    const row = await testClient.bloodRequest.findUniqueOrThrow({ where: { id: dto.id } })
    expect(row.requestedById).toBe(patient.id)
    expect(row.contactPhoneEncrypted).not.toBeNull()
    expect(row.contactPhoneEncrypted).not.toContain(PHONE)
    expect(row.contactPhoneEncrypted?.startsWith('v1:')).toBe(true)
    expect(decryptField(row.contactPhoneEncrypted ?? '')).toBe(PHONE)

    const timeline = await request(app).get(`/api/v1/requests/${dto.id}/timeline`).set(auth(token)).expect(200)
    const types = (timeline.body.items as Array<{ type: string }>).map(item => item.type)
    expect(types).toEqual(['SUBMITTED', 'DUPLICATE_CHECKED'])

    const audits = await testClient.auditLog.findMany()
    const createdAudit = audits.find(entry => entry.action === 'SOS_CREATED')
    expect(createdAudit?.entityId).toBe(dto.id)
    expect(JSON.stringify(audits)).not.toContain(PHONE)
    expect(JSON.stringify(audits)).not.toContain(PATIENT_NAME)
  })

  it('enforces Idempotency-Key replay, ownership and format', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const other = await createUser(`other${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const otherToken = await loginToken(other.email)

    const first = await createRequest(token, 'replay-key-0001', sosPayload(hospital.id)).expect(201)
    const replay = await createRequest(token, 'replay-key-0001', sosPayload(hospital.id)).expect(200)
    expect(replay.body.idempotent).toBe(true)
    expect(replay.body.request.id).toBe(first.body.request.id)
    expect(await testClient.bloodRequest.count()).toBe(1)

    const missing = await createRequest(token, null, sosPayload(hospital.id))
    expect(missing.status).toBe(400)
    expect(missing.body.error.code).toBe('VALIDATION_ERROR')
    const badFormat = await createRequest(token, 'short', sosPayload(hospital.id))
    expect(badFormat.status).toBe(400)

    const stolen = await createRequest(otherToken, 'replay-key-0001', sosPayload(hospital.id))
    expect(stolen.status).toBe(409)
    expect(stolen.body.error.code).toBe('CONFLICT')
    expect(await testClient.bloodRequest.count()).toBe(1)
  })

  it('flags a duplicate request in the 30 minute window and raises a TrustGuard flag', async () => {
    const hospitalA = await createHospital()
    const hospitalB = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)

    const first = await createRequest(token, `dup-key-${uniq()}`, sosPayload(hospitalA.id)).expect(201)
    const second = await createRequest(token, `dup-key-${uniq()}`, sosPayload(hospitalA.id)).expect(201)
    expect(first.body.request.isDuplicateSuspect).toBe(false)
    expect(second.body.request.isDuplicateSuspect).toBe(true)
    expect(second.body.request.duplicateOfId).toBe(first.body.request.id)

    const flags = await testClient.trustFlag.findMany({ where: { requestId: second.body.request.id } })
    expect(flags).toHaveLength(1)
    expect(flags[0]).toMatchObject({ rule: 'DUPLICATE_REQUEST', status: 'OPEN', severity: 'MEDIUM' })

    const differentHospital = await createRequest(token, `dup-key-${uniq()}`, sosPayload(hospitalB.id)).expect(201)
    expect(differentHospital.body.request.isDuplicateSuspect).toBe(false)

    const timeline = await testClient.requestTimelineEntry.findMany({
      where: { requestId: second.body.request.id, type: 'DUPLICATE_CHECKED' },
    })
    expect(timeline).toHaveLength(1)
  })

  it('validates input, rejects injected fields and blocks donors from creating SOS requests', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const donor = await createDonor({ email: `donor${uniq()}@example.com` })
    const token = await loginToken(patient.email)

    await request(app).post('/api/v1/requests').send(sosPayload(hospital.id)).expect(401)
    const donorAttempt = await createRequest(donor.token, `donor-key-${uniq()}`, sosPayload(hospital.id))
    expect(donorAttempt.status).toBe(403)
    expect(donorAttempt.body.error.code).toBe('FORBIDDEN')

    const badCases: Array<Record<string, unknown>> = [
      sosPayload(hospital.id, { status: 'FULFILLED' }),
      sosPayload(hospital.id, { requestedById: donor.userId }),
      sosPayload(hospital.id, { unitsRequired: 0 }),
      sosPayload(hospital.id, { unitsRequired: 11 }),
      sosPayload(hospital.id, { neededBy: new Date(Date.now() - 60_000).toISOString() }),
      sosPayload(hospital.id, { hospitalId: '01900000-0000-7000-8000-999999999999' }),
      sosPayload(hospital.id, { hospitalName: undefined, hospitalId: undefined }),
      sosPayload(hospital.id, { contactPhone: '9876543210' }),
      sosPayload(hospital.id, { latitude: 21.1, longitude: undefined }),
    ]
    for (const payload of badCases) {
      const response = await createRequest(token, `bad-key-${uniq()}`, payload)
      expect(response.status, JSON.stringify(payload).slice(0, 120)).toBe(400)
      expect(response.body.error.code).toBe('VALIDATION_ERROR')
    }
    expect(await testClient.bloodRequest.count()).toBe(0)

    const freeText = await createRequest(
      token,
      `free-key-${uniq()}`,
      sosPayload(hospital.id, { hospitalId: undefined, hospitalName: '[DEMO] Unlisted Hospital' }),
    ).expect(201)
    expect(freeText.body.request.hospital).toEqual({ id: null, name: '[DEMO] Unlisted Hospital' })
  })

  it('rate limits SOS creation per user', async () => {
    const limitedApp = createApp({
      prisma: testClient,
      authRateLimit: false,
      requestRateLimit: { windowMs: 60_000, limit: 2 },
      checkDatabase: async () => ({ status: 'up', latencyMs: 0 }),
    })
    const hospital = await createHospital()
    const patient = await createUser(`limited${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const send = (n: number) =>
      request(limitedApp)
        .post('/api/v1/requests')
        .set(auth(token))
        .set('Idempotency-Key', `limited-key-${n}-${uniq()}`)
        .send(sosPayload(hospital.id, { bloodGroup: 'O_NEG', hospitalId: hospital.id }))
    await send(1).expect(201)
    await send(2).expect(201)
    const third = await send(3)
    expect(third.status).toBe(429)
    expect(third.body.error.code).toBe('RATE_LIMITED')
    expect(third.body.requestId).toBeTruthy()
  })
})

describe('SOS access control and privacy', () => {
  it('limits request access to the requester, hospital staff and admins', async () => {
    const hospital = await createHospital()
    const otherHospital = await createHospital()
    const patientA = await createUser(`a${uniq()}@example.com`, 'PATIENT')
    const patientB = await createUser(`b${uniq()}@example.com`, 'PATIENT')
    const tokenA = await loginToken(patientA.email)
    const tokenB = await loginToken(patientB.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const otherStaff = await createStaff(otherHospital.id, `staff${uniq()}@example.com`)
    const admin = await createUser(`admin${uniq()}@example.com`, 'ADMIN')
    const adminToken = await loginToken(admin.email)
    const donor = await createDonor({ email: `donor${uniq()}@example.com` })

    const created = await createRequest(tokenA, `access-key-${uniq()}`, sosPayload(hospital.id)).expect(201)
    const id = created.body.request.id as string

    await request(app).get(`/api/v1/requests/${id}`).set(auth(tokenA)).expect(200)
    await request(app).get(`/api/v1/requests/${id}/timeline`).set(auth(tokenA)).expect(200)
    await request(app).get(`/api/v1/requests/${id}/matches`).set(auth(tokenA)).expect(200)
    await request(app).get(`/api/v1/requests/${id}`).set(auth(staff.token)).expect(200)
    await request(app).get(`/api/v1/requests/${id}`).set(auth(adminToken)).expect(200)

    // Unrelated accounts must not learn that the request exists.
    for (const token of [tokenB, otherStaff.token, donor.token]) {
      await request(app).get(`/api/v1/requests/${id}`).set(auth(token)).expect(404)
      await request(app).get(`/api/v1/requests/${id}/timeline`).set(auth(token)).expect(404)
      await request(app).get(`/api/v1/requests/${id}/matches`).set(auth(token)).expect(404)
    }
    // Donors do not use the request list at all.
    const donorList = await request(app).get('/api/v1/requests').set(auth(donor.token))
    expect(donorList.status).toBe(403)

    // Hospital staff list is scoped to their hospital.
    const ownList = await request(app).get('/api/v1/requests').set(auth(staff.token)).expect(200)
    expect(ownList.body.items.map((item: { id: string }) => item.id)).toContain(id)
    const otherList = await request(app).get('/api/v1/requests').set(auth(otherStaff.token)).expect(200)
    expect(otherList.body.items).toHaveLength(0)
    const adminList = await request(app).get('/api/v1/requests').set(auth(adminToken)).expect(200)
    expect(adminList.body.items).toHaveLength(1)

    // Malformed ids are rejected as validation errors.
    const badId = await request(app).get('/api/v1/requests/not-a-uuid').set(auth(tokenA))
    expect(badId.status).toBe(400)
  })

  it('hides donor identity and contact data from requesters and patient data from donors', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT', PATIENT_NAME)
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const donor = await createDonor({
      email: `hidden.donor${uniq()}@example.com`,
      bloodGroup: 'O_NEG',
      name: 'Hidden Donor Name',
    })
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)

    const detail = await request(app).get(`/api/v1/requests/${created.id}`).set(auth(token)).expect(200)
    const matches = detail.body.request.matches as Array<Record<string, unknown>>
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ donorLabel: 'Donor #1', status: 'NOTIFIED' })
    expect(matches[0]).not.toHaveProperty('donorId')
    expect(matches[0]).not.toHaveProperty('email')
    expect(typeof matches[0]?.distanceBand).toBe('string')
    const detailJson = JSON.stringify(detail.body)
    expect(detailJson).not.toContain(donor.email)
    expect(detailJson).not.toContain('Hidden Donor Name')
    expect(detailJson).not.toContain('21.15')
    expect(detailJson).not.toContain('79.09')
    expect(matches[0]?.compatibilityNote).toContain('must confirm')

    const donorMatches = await request(app).get('/api/v1/matches').set(auth(donor.token)).expect(200)
    expect(donorMatches.body.items).toHaveLength(1)
    const item = donorMatches.body.items[0] as Record<string, unknown>
    expect(item.request).toMatchObject({ code: created.code, bloodGroup: 'O_NEG', hospitalName: hospital.name })
    expect(JSON.stringify(donorMatches.body)).not.toContain(PATIENT_NAME)
    expect(JSON.stringify(donorMatches.body)).not.toContain(PHONE)
    expect(item.request).not.toHaveProperty('patientName')
    expect(item.request).not.toHaveProperty('contactPhoneEncrypted')
    expect(JSON.stringify(donorMatches.body)).not.toContain('Latitude')
  })
})


describe('hospital verification and donor matching', () => {
  it('verifies with the right hospital staff and proposes only eligible, compatible candidates', async () => {
    const hospital = await createHospital()
    const otherHospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT', PATIENT_NAME)
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const otherStaff = await createStaff(otherHospital.id, `staff${uniq()}@example.com`)
    const admin = await createUser(`admin${uniq()}@example.com`, 'ADMIN')
    const adminToken = await loginToken(admin.email)

    const wave1Donors = await Promise.all([
      createDonor({ email: `w1a${uniq()}@example.com`, lat: 21.15, lng: 79.09 }),
      createDonor({ email: `w1b${uniq()}@example.com`, lat: 21.16, lng: 79.09 }),
      createDonor({ email: `w1c${uniq()}@example.com`, lat: 21.18, lng: 79.1 }),
    ])
    const backupDonors = await Promise.all([
      createDonor({ email: `b1${uniq()}@example.com`, lat: 21.2, lng: 79.1 }),
      createDonor({ email: `b2${uniq()}@example.com`, lat: 21.21, lng: 79.11 }),
      createDonor({ email: `b3${uniq()}@example.com`, lat: 21.22, lng: 79.12 }),
    ])
    // Excluded candidates:
    await createDonor({ email: `w1${uniq()}@example.com`, bloodGroup: 'O_POS', lat: 21.146, lng: 79.088 })
    await createDonor({ email: `w1${uniq()}@example.com`, availability: 'UNAVAILABLE' })
    await createDonor({ email: `w1${uniq()}@example.com`, verificationStatus: 'UNVERIFIED' })
    await createDonor({ email: `w1${uniq()}@example.com`, consents: ['DATA_PROCESSING'] })
    await createDonor({ email: `w1${uniq()}@example.com`, district: 'Wardha', lat: 20.745, lng: 78.602 })
    await createDonor({ email: `w1${uniq()}@example.com`, lat: 21.6, lng: 79.2 })

    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    const id = created.id

    // Verification permissions.
    await action(token, id, 'verify').expect(403)
    await action(otherStaff.token, id, 'verify').expect(403)
    await action(staff.token, id, 'verify').expect(200)
    await action(staff.token, id, 'verify').expect(409)

    const verified = await request(app).get(`/api/v1/requests/${id}`).set(auth(staff.token)).expect(200)
    expect(verified.body.request.status).toBe('VERIFIED')
    const verifiedTypes = (verified.body.request.timeline as Array<{ type: string }>).map(entry => entry.type)
    expect(verifiedTypes).toContain('VALIDATED')
    expect(verifiedTypes).toContain('HOSPITAL_VERIFIED')

    // Start matching: requires hospital scope.
    await action(otherStaff.token, id, 'matching').expect(403)
    const matched = await action(staff.token, id, 'matching').expect(200)
    expect(matched.body.request.status).toBe('MATCHING')
    expect(matched.body.request.dbStatus).toBe('DONORS_NOTIFIED')
    expect(matched.body.request.escalated).toBe(false)

    const matches = await testClient.donorMatch.findMany({
      where: { requestId: id },
      orderBy: [{ rank: 'asc' }],
      include: { donor: { select: { id: true, bloodGroup: true, userId: true } } },
    })
    expect(matches).toHaveLength(6)
    expect(matches.filter(match => match.wave === 1)).toHaveLength(3)
    expect(matches.filter(match => match.wave === 2)).toHaveLength(3)
    expect(matches.slice(0, 3).every(match => match.status === 'NOTIFIED' && match.expiresAt !== null)).toBe(true)
    expect(matches.slice(3).every(match => match.status === 'BACKUP_QUEUED' && match.notifiedAt === null)).toBe(true)
    const matchedDonorIds = new Set(matches.map(match => match.donor.id))
    for (const donor of [...wave1Donors, ...backupDonors]) {
      expect(matchedDonorIds.has(donor.donorId)).toBe(true)
    }
    expect(matches.every(match => match.donor.bloodGroup === 'O_NEG')).toBe(true)
    expect(matches[0]?.compatibilityNote).toContain('qualified blood-bank staff must confirm')

    // Notifications are queued in the database only. No patient details inside.
    const notifications = await testClient.notification.findMany({ where: { relatedRequestId: id } })
    expect(notifications).toHaveLength(3)
    for (const notification of notifications) {
      expect(notification.status).toBe('QUEUED')
      expect(notification.channel).toBe('IN_APP')
      expect(notification.type).toBe('SOS_MATCH')
      const text = JSON.stringify(notification)
      expect(text).not.toContain(PATIENT_NAME)
      expect(text).not.toContain(PHONE)
    }
    expect(new Set(notifications.map(item => item.userId))).toEqual(
      new Set(matches.slice(0, 3).map(match => match.donor.userId)),
    )

    const timeline = await testClient.requestTimelineEntry.findMany({ where: { requestId: id } })
    const matchingEntry = timeline.find(entry => entry.type === 'MATCHING_STARTED')
    expect(matchingEntry?.metadata).toMatchObject({ eligibleCandidates: 6, wave1: 3, backup: 3 })
    expect(timeline.some(entry => entry.type === 'DONORS_NOTIFIED')).toBe(true)

    const audits = await testClient.auditLog.findMany()
    expect(audits.some(entry => entry.action === 'SOS_VERIFIED')).toBe(true)
    expect(audits.some(entry => entry.action === 'SOS_MATCHING_STARTED')).toBe(true)
    const auditJson = JSON.stringify(audits)
    expect(auditJson).not.toContain(PHONE)
    expect(auditJson).not.toContain(PATIENT_NAME)

    // Admin can coordinate requests even without a hospital staff link.
    const adminRequest = await startRequest({
      hospitalId: otherHospital.id,
      patientToken: token,
      payload: { bloodGroup: 'A_NEG', hospitalId: otherHospital.id },
    })
    await action(adminToken, adminRequest.id, 'verify').expect(200)
  })

  it('escalates manually to queued backup candidates and rejects escalation when none exist', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const otherStaff = await createStaff((await createHospital()).id, `staff${uniq()}@example.com`)
    await Promise.all([
      createDonor({ email: `d1${uniq()}@example.com` }),
      createDonor({ email: `d2${uniq()}@example.com`, lat: 21.16 }),
      createDonor({ email: `d3${uniq()}@example.com`, lat: 21.17 }),
      createDonor({ email: `d4${uniq()}@example.com`, lat: 21.2 }),
      createDonor({ email: `rare${uniq()}@example.com`, bloodGroup: 'B_NEG' }),
    ])
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)

    await action(token, created.id, 'escalate').expect(403)
    await action(otherStaff.token, created.id, 'escalate').expect(403)
    const escalated = await action(staff.token, created.id, 'escalate').expect(200)
    expect(escalated.body.request).toMatchObject({ status: 'MATCHING', dbStatus: 'ESCALATED', escalated: true })
    expect(escalated.body.request.matches.filter((m: { status: string }) => m.status === 'NOTIFIED')).toHaveLength(4)
    expect(escalated.body.request.matches.filter((m: { status: string }) => m.status === 'BACKUP_QUEUED')).toHaveLength(0)
    expect(await testClient.notification.count({ where: { relatedRequestId: created.id } })).toBe(4)
    expect(await testClient.requestTimelineEntry.count({ where: { requestId: created.id, type: 'BACKUP_ACTIVATED' } })).toBe(1)
    expect(await testClient.requestTimelineEntry.count({ where: { requestId: created.id, type: 'ESCALATED' } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'SOS_ESCALATED', entityId: created.id } })).toBe(1)

    const again = await action(staff.token, created.id, 'escalate')
    expect(again.status).toBe(409)

    // In a district with no eligible donors there are no backup candidates, so escalation is refused.
    const hospital2 = await createHospital({ district: 'Wardha' })
    const staff2 = await createStaff(hospital2.id, `staff${uniq()}@example.com`)
    const created2 = await startRequest({
      hospitalId: hospital2.id,
      patientToken: token,
      payload: { district: 'Wardha', city: 'Wardha', latitude: 20.745, longitude: 78.602 },
    })
    await action(staff2.token, created2.id, 'verify').expect(200)
    const matched2 = await action(staff2.token, created2.id, 'matching').expect(200)
    expect(matched2.body.request.matches).toHaveLength(0)
    expect(matched2.body.request.status).toBe('MATCHING')
    const noBackup = await action(staff2.token, created2.id, 'escalate')
    expect(noBackup.status).toBe(409)
    expect(noBackup.body.error.code).toBe('CONFLICT')
  })
})

describe('donor responses and backup wave', () => {
  it('accepts a match once, cancels other open matches, notifies requester and enforces ownership', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const donorA = await createDonor({ email: `a${uniq()}@example.com`, lat: 21.15 })
    const donorB = await createDonor({ email: `b${uniq()}@example.com`, lat: 21.16 })
    const outsider = await createDonor({ email: `c${uniq()}@example.com`, lat: 21.17 })
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)
    const matchA = await testClient.donorMatch.findFirstOrThrow({ where: { requestId: created.id, donorId: donorA.donorId } })
    const matchB = await testClient.donorMatch.findFirstOrThrow({ where: { requestId: created.id, donorId: donorB.donorId } })

    // Unrelated donor gets 404 (no match existence leak). Patient cannot use donor endpoints.
    await donorAction(outsider.token, matchA.id, 'accept').expect(404)
    await donorAction(token, matchA.id, 'accept').expect(403)
    await request(app).get('/api/v1/matches').set(auth(token)).expect(403)

    const accepted = await donorAction(donorA.token, matchA.id, 'accept').expect(200)
    expect(accepted.body).toMatchObject({
      idempotent: false,
      match: { status: 'ACCEPTED' },
      request: { status: 'MATCHED', dbStatus: 'DONOR_RESPONDED', escalated: false },
    })
    const response = await testClient.donorResponse.findUniqueOrThrow({ where: { matchId: matchA.id } })
    expect(response.response).toBe('ACCEPT')
    const row = await testClient.bloodRequest.findUniqueOrThrow({ where: { id: created.id } })
    expect(row.status).toBe('DONOR_RESPONDED')
    expect((await testClient.donorMatch.findUniqueOrThrow({ where: { id: matchB.id } })).status).toBe('CANCELLED')
    expect(await testClient.requestTimelineEntry.count({ where: { requestId: created.id, type: 'DONOR_ACCEPTED' } })).toBe(1)
    const requesterNotification = await testClient.notification.findFirst({
      where: { relatedRequestId: created.id, type: 'DONOR_ACCEPTED' },
    })
    expect(requesterNotification).toMatchObject({ userId: patient.id, status: 'QUEUED', channel: 'IN_APP' })
    expect(await testClient.auditLog.count({ where: { action: 'DONOR_RESPONSE_ACCEPTED' } })).toBe(1)

    // Idempotent repeat, conflicting change and closed match.
    const repeat = await donorAction(donorA.token, matchA.id, 'accept').expect(200)
    expect(repeat.body.idempotent).toBe(true)
    await donorAction(donorA.token, matchA.id, 'decline').expect(409)
    await donorAction(donorB.token, matchB.id, 'accept').expect(409)
  })

  it('declines a match and automatically activates the backup wave when wave 1 is exhausted', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const donors = await Promise.all([
      createDonor({ email: `d1${uniq()}@example.com`, lat: 21.15 }),
      createDonor({ email: `d2${uniq()}@example.com`, lat: 21.16 }),
      createDonor({ email: `d3${uniq()}@example.com`, lat: 21.17 }),
      createDonor({ email: `d4${uniq()}@example.com`, lat: 21.2 }),
    ])
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)

    const matches = await testClient.donorMatch.findMany({
      where: { requestId: created.id },
      orderBy: { rank: 'asc' },
      include: { donor: { select: { userId: true } } },
    })
    const wave1 = matches.filter(match => match.wave === 1)
    const backup = matches.find(match => match.wave === 2)
    expect(wave1).toHaveLength(3)
    expect(backup).toBeTruthy()

    for (let index = 0; index < wave1.length; index += 1) {
      const match = wave1[index]!
      const donor = donors.find(item => item.userId === match.donor.userId)!
      const response = await donorAction(donor.token, match.id, 'decline', { reason: 'Synthetic test decline' }).expect(200)
      expect(response.body.match.status).toBe('DECLINED')
      if (index < 2) {
        expect(response.body.request.dbStatus).toBe('DONORS_NOTIFIED')
      } else {
        // Last wave-1 donor declined: backup wave is now active.
        expect(response.body.request).toMatchObject({ status: 'MATCHING', dbStatus: 'ESCALATED', escalated: true })
      }
    }

    const backupRow = await testClient.donorMatch.findUniqueOrThrow({ where: { id: backup!.id } })
    expect(backupRow.status).toBe('NOTIFIED')
    expect(backupRow.notifiedAt).not.toBeNull()
    expect(backupRow.expiresAt).not.toBeNull()
    expect(await testClient.notification.count({ where: { relatedRequestId: created.id, type: 'SOS_MATCH' } })).toBe(4)
    expect(await testClient.requestTimelineEntry.count({ where: { requestId: created.id, type: 'BACKUP_ACTIVATED' } })).toBe(1)
    expect(await testClient.requestTimelineEntry.count({ where: { requestId: created.id, type: 'ESCALATED' } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'SOS_ESCALATED', entityId: created.id } })).toBe(1)
    const declined = await testClient.donorResponse.findFirstOrThrow({ where: { matchId: wave1[0]!.id } })
    expect(declined).toMatchObject({ response: 'DECLINE', reason: 'Synthetic test decline' })

    // Idempotent decline repeat works; switching to accept is rejected.
    const repeat = await donorAction(donors.find(d => d.userId === wave1[0]!.donor.userId)!.token, wave1[0]!.id, 'decline', {}).expect(200)
    expect(repeat.body.idempotent).toBe(true)
    await donorAction(donors.find(d => d.userId === wave1[0]!.donor.userId)!.token, wave1[0]!.id, 'accept').expect(409)

    // Backup donor can accept and moves the request to MATCHED.
    const backupDonor = donors.find(item => item.userId === backup!.donor.userId)!
    const accepted = await donorAction(backupDonor.token, backup!.id, 'accept').expect(200)
    expect(accepted.body.request).toMatchObject({ status: 'MATCHED', dbStatus: 'DONOR_RESPONDED' })
  })

  it('flags the request for staff when all donors decline and no backup exists', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const donor = await createDonor({ email: `only${uniq()}@example.com` })
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)
    const match = await testClient.donorMatch.findFirstOrThrow({ where: { requestId: created.id } })

    const declined = await donorAction(donor.token, match.id, 'decline').expect(200)
    expect(declined.body.request).toMatchObject({ status: 'MATCHING', dbStatus: 'ESCALATED', escalated: true })
    const timeline = await testClient.requestTimelineEntry.findFirstOrThrow({
      where: { requestId: created.id, type: 'ESCALATED' },
    })
    expect(timeline.metadata).toMatchObject({ reason: 'no_backup_candidates', automatic: true })
    expect(await testClient.auditLog.count({ where: { action: 'SOS_ESCALATED', entityId: created.id } })).toBe(1)
  })

  it('rejects a response after the match expiry time', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`p${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `s${uniq()}@example.com`)
    const donor = await createDonor({ email: `exp${uniq()}@example.com` })
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)
    const match = await testClient.donorMatch.findFirstOrThrow({ where: { requestId: created.id } })
    await testClient.donorMatch.update({
      where: { id: match.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })
    const response = await donorAction(donor.token, match.id, 'accept')
    expect(response.status).toBe(409)
    expect(response.body.error.code).toBe('CONFLICT')
    expect((await testClient.donorMatch.findUniqueOrThrow({ where: { id: match.id } })).status).toBe('EXPIRED')
    expect(await testClient.auditLog.count({ where: { action: 'MATCH_EXPIRED' } })).toBe(1)
  })
})

describe('coordinated lifecycle', () => {
  it('moves MATCHED to IN_PROGRESS to FULFILLED with hospital staff authorization and timeline', async () => {
    const { staff, patientToken, requestId } = await setupMatchedRequest()
    const otherStaff = await createStaff((await createHospital()).id, `other${uniq()}@example.com`)

    await action(patientToken, requestId, 'confirm').expect(403)
    await action(otherStaff.token, requestId, 'confirm').expect(403)
    const confirmed = await action(staff.token, requestId, 'confirm').expect(200)
    expect(confirmed.body.request).toMatchObject({ status: 'IN_PROGRESS', dbStatus: 'HOSPITAL_CONFIRMED' })
    await action(staff.token, requestId, 'confirm').expect(409)

    const tooMany = await request(app)
      .post(`/api/v1/requests/${requestId}/fulfill`)
      .set(auth(staff.token))
      .send({ unitsFulfilled: 3 })
    expect(tooMany.status).toBe(400)
    await request(app)
      .post(`/api/v1/requests/${requestId}/fulfill`)
      .set(auth(patientToken))
      .send({ unitsFulfilled: 2 })
      .expect(403)

    const fulfilled = await request(app)
      .post(`/api/v1/requests/${requestId}/fulfill`)
      .set(auth(staff.token))
      .send({ unitsFulfilled: 2 })
      .expect(200)
    expect(fulfilled.body.request).toMatchObject({
      status: 'FULFILLED',
      dbStatus: 'FULFILLED',
      unitsFulfilled: 2,
      unitsRequired: 2,
    })
    expect(fulfilled.body.request.closedAt).toBeTruthy()
    const types = (fulfilled.body.request.timeline as Array<{ type: string }>).map(entry => entry.type)
    expect(types).toEqual(expect.arrayContaining(['SUBMITTED', 'VALIDATED', 'HOSPITAL_VERIFIED', 'MATCHING_STARTED', 'DONORS_NOTIFIED', 'DONOR_ACCEPTED', 'HOSPITAL_CONFIRMED', 'FULFILLED']))
    expect(await testClient.auditLog.count({ where: { action: 'SOS_IN_PROGRESS', entityId: requestId } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'SOS_FULFILLED', entityId: requestId } })).toBe(1)

    await request(app)
      .post(`/api/v1/requests/${requestId}/fulfill`)
      .set(auth(staff.token))
      .send({ unitsFulfilled: 2 })
      .expect(409)
    const cancelAfter = await request(app).post(`/api/v1/requests/${requestId}/cancel`).set(auth(patientToken)).send({})
    expect(cancelAfter.status).toBe(409)
  })

  it('cancels only through the requester, own hospital staff or admin and closes open matches', async () => {
    const hospital = await createHospital()
    const otherHospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const otherPatient = await createUser(`other${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const otherToken = await loginToken(otherPatient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    const otherStaff = await createStaff(otherHospital.id, `staff${uniq()}@example.com`)
    await createDonor({ email: `donor${uniq()}@example.com` })

    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)
    expect(await testClient.donorMatch.count({ where: { requestId: created.id, status: 'NOTIFIED' } })).toBe(1)

    await request(app).post(`/api/v1/requests/${created.id}/cancel`).set(auth(otherToken)).send({}).expect(404)
    await request(app).post(`/api/v1/requests/${created.id}/cancel`).set(auth(otherStaff.token)).send({}).expect(404)

    const cancelled = await request(app)
      .post(`/api/v1/requests/${created.id}/cancel`)
      .set(auth(staff.token))
      .send({ reason: 'Synthetic test cancellation' })
      .expect(200)
    expect(cancelled.body.request).toMatchObject({
      status: 'CANCELLED',
      dbStatus: 'CANCELLED',
      cancelledReason: 'Synthetic test cancellation',
    })
    expect(cancelled.body.request.closedAt).toBeTruthy()
    expect(await testClient.donorMatch.count({ where: { requestId: created.id, status: 'CANCELLED' } })).toBe(1)
    expect(await testClient.requestTimelineEntry.count({ where: { requestId: created.id, type: 'CANCELLED' } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'SOS_CANCELLED', entityId: created.id } })).toBe(1)
    await request(app).post(`/api/v1/requests/${created.id}/cancel`).set(auth(token)).send({}).expect(409)

    // Requester can cancel their own pending request.
    const own = await startRequest({ hospitalId: hospital.id, patientToken: token, payload: { bloodGroup: 'A_NEG' } })
    const ownCancel = await request(app).post(`/api/v1/requests/${own.id}/cancel`).set(auth(token)).send({}).expect(200)
    expect(ownCancel.body.request.status).toBe('CANCELLED')

    // Request at an unlisted hospital cannot be verified by hospital staff, only a super admin.
    const admin = await createUser(`admin${uniq()}@example.com`, 'ADMIN')
    const adminToken = await loginToken(admin.email)
    const unlisted = await createRequest(
      token,
      `unlisted-${uniq()}`,
      sosPayload(null, { hospitalName: '[DEMO] Unlisted Hospital', bloodGroup: 'B_NEG' }),
    ).expect(201)
    await action(staff.token, unlisted.body.request.id, 'verify').expect(403)
    await action(adminToken, unlisted.body.request.id, 'verify').expect(200)
  })

  it('expires an open request and its matches; only coordinating staff can expire', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const staff = await createStaff(hospital.id, `staff${uniq()}@example.com`)
    await createDonor({ email: `donor${uniq()}@example.com` })
    const created = await startRequest({ hospitalId: hospital.id, patientToken: token })
    await action(staff.token, created.id, 'verify').expect(200)
    await action(staff.token, created.id, 'matching').expect(200)

    await action(token, created.id, 'expire').expect(403)
    const expired = await action(staff.token, created.id, 'expire').expect(200)
    expect(expired.body.request).toMatchObject({ status: 'EXPIRED', dbStatus: 'EXPIRED' })
    expect(expired.body.request.closedAt).toBeTruthy()
    expect(await testClient.donorMatch.count({ where: { requestId: created.id, status: 'EXPIRED' } })).toBe(1)
    const entry = await testClient.requestTimelineEntry.findFirstOrThrow({
      where: { requestId: created.id, type: 'CANCELLED' },
    })
    expect(entry.metadata).toMatchObject({ reason: 'EXPIRED' })
    expect(await testClient.auditLog.count({ where: { action: 'SOS_EXPIRED', entityId: created.id } })).toBe(1)
    await action(staff.token, created.id, 'expire').expect(409)
  })
})

describe('hospital directory and staff linking', () => {
  it('lists only verified hospitals with minimal fields to authenticated users', async () => {
    const verified = await createHospital()
    await createHospital({ verified: false, name: '[DEMO] Pending Hospital' })
    const patient = await createUser(`patient${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)

    await request(app).get('/api/v1/hospitals').expect(401)
    const response = await request(app).get('/api/v1/hospitals?state=Maharashtra').set(auth(token)).expect(200)
    expect(response.body.items).toHaveLength(1)
    expect(response.body.items[0]).toEqual({
      id: verified.id,
      name: verified.name,
      type: 'HOSPITAL',
      state: 'Maharashtra',
      district: 'Nagpur',
      city: 'Nagpur',
    })
    const text = JSON.stringify(response.body)
    expect(text).not.toContain('+910000000001')
    expect(text).not.toContain('registrationNumber')
    expect(text).not.toContain('registration')
  })

  it('lets a super admin link a user as hospital staff and the new permission applies to the existing token', async () => {
    const hospital = await createHospital()
    const patient = await createUser(`linked${uniq()}@example.com`, 'PATIENT')
    const token = await loginToken(patient.email)
    const admin = await createUser(`admin${uniq()}@example.com`, 'ADMIN')
    const adminToken = await loginToken(admin.email)
    const requester = await createUser(`req${uniq()}@example.com`, 'PATIENT')
    const requesterToken = await loginToken(requester.email)

    await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/staff`)
      .set(auth(token))
      .send({ userId: patient.id })
      .expect(403)
    const invalid = await request(app)
      .post('/api/v1/admin/hospitals/01900000-0000-7000-8000-999999999999/staff')
      .set(auth(adminToken))
      .send({ userId: patient.id })
    expect(invalid.status).toBe(404)

    const linked = await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/staff`)
      .set(auth(adminToken))
      .send({ userId: patient.id, staffRole: 'COORDINATOR' })
      .expect(201)
    expect(linked.body.staff).toMatchObject({ userId: patient.id, hospitalId: hospital.id, isActive: true })
    expect(await testClient.auditLog.count({ where: { action: 'HOSPITAL_STAFF_LINKED' } })).toBe(1)

    const created = await startRequest({ hospitalId: hospital.id, patientToken: requesterToken })
    // Existing token now carries hospital staff permissions from the database.
    const verified = await action(token, created.id, 'verify').expect(200)
    expect(verified.body.request.status).toBe('VERIFIED')
  })
})
