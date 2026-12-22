import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { seedDatabase } from '../../src/db/seed.ts'
import { decryptField } from '../../src/lib/encryption.ts'
import { hashPassword } from '../../src/lib/password.ts'
import { createPrismaClient } from '../../src/lib/prisma.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../helpers/testDatabase.ts'
import {
  addBankStaff,
  addHospitalStaff,
  auth,
  createBankRow,
  createHospitalRow,
  createUser,
  login,
  uniq,
} from '../helpers/factories.ts'

const testClient = createPrismaClient(resolveTestDatabaseUrl())
const PASSWORD = 'Strong-Pass-2026'
const PASSWORD_HASH = await hashPassword(PASSWORD)

const app = createApp({
  prisma: testClient,
  authRateLimit: false,
  requestRateLimit: false,
  checkDatabase: async () => ({ status: 'up', latencyMs: 0 }),
})

function hospitalPayload(overrides: Record<string, unknown> = {}) {
  const n = uniq()
  return {
    name: `[DEMO] Sunrise Hospital ${n}`,
    registrationNumber: `REG-HOSP-${n}`,
    type: 'HOSPITAL',
    phone: '+919876543210',
    email: `sunrise${n}@demo.pulse-connect.example`,
    state: 'Maharashtra',
    district: 'Nagpur',
    city: 'Nagpur',
    area: 'Demo Area',
    address: '12 Synthetic Test Road, Nagpur',
    latitude: 21.1458,
    longitude: 79.0882,
    ...overrides,
  }
}

function bankPayload(overrides: Record<string, unknown> = {}) {
  const n = uniq()
  return {
    name: `[DEMO] Lifeline Blood Bank ${n}`,
    licenseNumber: `LIC-BB-${n}`,
    phone: '+919876543211',
    email: `lifeline${n}@demo.pulse-connect.example`,
    state: 'Maharashtra',
    district: 'Nagpur',
    city: 'Nagpur',
    area: 'Demo Area',
    address: '45 Synthetic Test Road, Nagpur',
    ...overrides,
  }
}

beforeEach(async () => {
  await resetTestDatabase(testClient)
  await seedDatabase(testClient, { mode: 'production' })
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('hospital registration, verification and profile', () => {
  it('runs registration -> admin verification -> public directory -> profile management', async () => {
    const owner = await createUser(testClient, { email: `owner${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const ownerToken = await login(app, owner.email, PASSWORD)
    const admin = await createUser(testClient, { email: `admin${uniq()}@example.com`, role: 'ADMIN', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, admin.email, PASSWORD)
    const stranger = await createUser(testClient, { email: `stranger${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const strangerToken = await login(app, stranger.email, PASSWORD)

    const payload = hospitalPayload()
    const registered = await request(app).post('/api/v1/hospitals/register').send(payload).expect(401)
    expect(registered.status).toBe(401)
    const bad = await request(app).post('/api/v1/hospitals/register').set(auth(ownerToken)).send({ ...payload, unknownField: true })
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('VALIDATION_ERROR')

    const created = await request(app).post('/api/v1/hospitals/register').set(auth(ownerToken)).send(payload).expect(201)
    const hospital = created.body.hospital
    expect(hospital).toMatchObject({
      name: payload.name,
      verificationStatus: 'PENDING',
      registrationNumber: payload.registrationNumber,
      phone: payload.phone,
      address: '12 Synthetic Test Road, Nagpur',
      latitude: 21.1458,
    })
    expect(hospital.verifiedAt).toBeNull()

    // Stored address is encrypted at rest; no plaintext in the row.
    const stored = await testClient.hospital.findUniqueOrThrow({ where: { id: hospital.id } })
    expect(stored.addressEncrypted).not.toBeNull()
    expect(stored.addressEncrypted).not.toContain('Synthetic Test Road')
    expect(decryptField(stored.addressEncrypted ?? '')).toBe('12 Synthetic Test Road, Nagpur')

    // Creator is linked as active hospital admin staff and holds the role immediately.
    const staffLink = await testClient.hospitalStaff.findUniqueOrThrow({
      where: { userId_hospitalId: { userId: owner.id, hospitalId: hospital.id } },
    })
    expect(staffLink).toMatchObject({ isActive: true, staffRole: 'ADMIN' })
    const me = await request(app).get('/api/v1/auth/me').set(auth(ownerToken)).expect(200)
    expect(me.body.user.roles).toContain('HOSPITAL_ADMIN')
    expect(me.body.user.permissions).toContain('hospital_staff.manage')

    const verification = await testClient.verificationRecord.findFirstOrThrow({
      where: { subjectType: 'HOSPITAL', subjectId: hospital.id },
    })
    expect(verification.status).toBe('PENDING')
    expect(verification.submittedById).toBe(owner.id)

    // Duplicate registration number is rejected.
    const duplicate = await request(app).post('/api/v1/hospitals/register').set(auth(strangerToken)).send(payload)
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.error.code).toBe('CONFLICT')

    // Pending hospital is not in the public directory and its detail is hidden from strangers.
    const directoryPending = await request(app).get('/api/v1/hospitals').set(auth(strangerToken)).expect(200)
    expect(directoryPending.body.items.map((item: { id: string }) => item.id)).not.toContain(hospital.id)
    await request(app).get(`/api/v1/hospitals/${hospital.id}`).set(auth(strangerToken)).expect(404)
    const ownerView = await request(app).get(`/api/v1/hospitals/${hospital.id}`).set(auth(ownerToken)).expect(200)
    expect(ownerView.body.view).toBe('owner')
    expect(ownerView.body.hospital.phone).toBe(payload.phone)

    // Only a verifications.review holder can list and verify.
    await request(app).get('/api/v1/admin/hospitals').set(auth(ownerToken)).expect(403)
    await request(app).get('/api/v1/admin/hospitals?verificationStatus=PENDING').set(auth(ownerToken)).expect(403)
    await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/verification`)
      .set(auth(ownerToken))
      .send({ decision: 'VERIFIED' })
      .expect(403)
    const pendingList = await request(app).get('/api/v1/admin/hospitals?verificationStatus=PENDING').set(auth(adminToken)).expect(200)
    expect(pendingList.body.items.map((item: { id: string }) => item.id)).toContain(hospital.id)

    const rejectedWithoutReason = await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'REJECTED' })
    expect(rejectedWithoutReason.status).toBe(400)

    const verified = await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'VERIFIED', notes: 'Synthetic registration checked.' })
      .expect(200)
    expect(verified.body.hospital).toMatchObject({ verificationStatus: 'VERIFIED' })
    expect(verified.body.hospital.verifiedAt).toBeTruthy()
    const reviewed = await testClient.verificationRecord.findFirstOrThrow({ where: { subjectType: 'HOSPITAL', subjectId: hospital.id } })
    expect(reviewed).toMatchObject({ status: 'VERIFIED', reviewedById: admin.id, reviewNotes: 'Synthetic registration checked.' })

    // Verified hospital appears in the directory and public view hides contact/registration/address.
    const directory = await request(app).get('/api/v1/hospitals?state=Maharashtra').set(auth(strangerToken)).expect(200)
    expect(directory.body.items.map((item: { id: string }) => item.id)).toContain(hospital.id)
    const publicView = await request(app).get(`/api/v1/hospitals/${hospital.id}`).set(auth(strangerToken)).expect(200)
    expect(publicView.body.view).toBe('public')
    expect(publicView.body.hospital).toMatchObject({ id: hospital.id, name: payload.name, state: 'Maharashtra', verificationStatus: 'VERIFIED' })
    const publicText = JSON.stringify(publicView.body)
    expect(publicText).not.toContain(payload.phone)
    expect(publicText).not.toContain(payload.registrationNumber)
    expect(publicText).not.toContain('Synthetic Test Road')
    expect(publicView.body.hospital).not.toHaveProperty('addressEncrypted')

    // Owner updates profile; audit records field names only, not address values.
    const updated = await request(app)
      .patch(`/api/v1/hospitals/${hospital.id}`)
      .set(auth(ownerToken))
      .send({ phone: '+919876543299', address: '99 Updated Synthetic Road, Nagpur', area: 'Updated Area' })
      .expect(200)
    expect(updated.body.hospital).toMatchObject({ phone: '+919876543299', address: '99 Updated Synthetic Road, Nagpur', area: 'Updated Area' })
    const updatedRow = await testClient.hospital.findUniqueOrThrow({ where: { id: hospital.id } })
    expect(decryptField(updatedRow.addressEncrypted ?? '')).toBe('99 Updated Synthetic Road, Nagpur')
    const profileAudit = await testClient.auditLog.findFirstOrThrow({ where: { action: 'HOSPITAL_PROFILE_UPDATED', entityId: hospital.id } })
    expect(JSON.stringify(profileAudit)).not.toContain('Updated Synthetic Road')
    await request(app).patch(`/api/v1/hospitals/${hospital.id}`).set(auth(strangerToken)).send({ phone: '+919876543299' }).expect(403)

    // Invalid verification transitions are rejected; expiry and re-verification work.
    const invalid = await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'REJECTED', notes: 'Should not be allowed.' })
    expect(invalid.status).toBe(409)
    const expired = await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'EXPIRED', notes: 'Synthetic expiry.' })
      .expect(200)
    expect(expired.body.hospital.verificationStatus).toBe('EXPIRED')
    const hideAfterExpiry = await request(app).get(`/api/v1/hospitals/${hospital.id}`).set(auth(strangerToken))
    expect(hideAfterExpiry.status).toBe(404)
    const reverified = await request(app)
      .post(`/api/v1/admin/hospitals/${hospital.id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'VERIFIED' })
      .expect(200)
    expect(reverified.body.hospital.verificationStatus).toBe('VERIFIED')

    // Audit trail.
    const actions = (await testClient.auditLog.findMany({ where: { entityId: hospital.id } })).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining(['HOSPITAL_REGISTERED', 'HOSPITAL_PROFILE_UPDATED', 'HOSPITAL_VERIFIED', 'HOSPITAL_VERIFICATION_EXPIRED']))
  })

  it('rejects and later re-verifies a hospital, and validates a rejected payload', async () => {
    const owner = await createUser(testClient, { email: `reject${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const ownerToken = await login(app, owner.email, PASSWORD)
    const admin = await createUser(testClient, { email: `admin${uniq()}@example.com`, role: 'ADMIN', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, admin.email, PASSWORD)
    const payload = hospitalPayload()
    const created = await request(app).post('/api/v1/hospitals/register').set(auth(ownerToken)).send(payload).expect(201)
    const id = created.body.hospital.id as string

    const rejected = await request(app)
      .post(`/api/v1/admin/hospitals/${id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'REJECTED', notes: 'Synthetic document mismatch.' })
      .expect(200)
    expect(rejected.body.hospital).toMatchObject({ verificationStatus: 'REJECTED', verifiedAt: null })
    const again = await request(app)
      .post(`/api/v1/admin/hospitals/${id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'REJECTED', notes: 'Duplicate rejection.' })
    expect(again.status).toBe(409)
    const reverified = await request(app)
      .post(`/api/v1/admin/hospitals/${id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'VERIFIED' })
      .expect(200)
    expect(reverified.body.hospital.verificationStatus).toBe('VERIFIED')
    const record = await testClient.verificationRecord.findFirstOrThrow({ where: { subjectType: 'HOSPITAL', subjectId: id } })
    expect(record.status).toBe('VERIFIED')
  })
})

describe('hospital staff linking, roles and dashboard scope', () => {
  it('links staff with roles, prevents self-deactivation and isolates other hospitals', async () => {
    const admin = await createUser(testClient, { email: `hadmin${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, admin.email, PASSWORD)
    const payload = hospitalPayload()
    const created = await request(app).post('/api/v1/hospitals/register').set(auth(adminToken)).send(payload).expect(201)
    const hospitalId = created.body.hospital.id as string

    const invitee = await createUser(testClient, { email: `invitee${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const inviteeToken = await login(app, invitee.email, PASSWORD)
    const lead = await createUser(testClient, { email: `lead${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })

    const linked = await request(app)
      .post(`/api/v1/hospitals/${hospitalId}/staff`)
      .set(auth(adminToken))
      .send({ userId: invitee.id, staffRole: 'COORDINATOR' })
      .expect(201)
    expect(linked.body.staff).toMatchObject({ userId: invitee.id, hospitalId, staffRole: 'COORDINATOR', isActive: true })
    await testClient.user.findUniqueOrThrow({ where: { id: invitee.id }, include: { roles: true } })
    expect(await testClient.userRole.count({ where: { userId: invitee.id, role: { code: 'HOSPITAL_STAFF' } } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'HOSPITAL_STAFF_LINKED', entityId: linked.body.staff.id } })).toBe(1)

    const linkedLead = await request(app)
      .post(`/api/v1/hospitals/${hospitalId}/staff`)
      .set(auth(adminToken))
      .send({ userId: lead.id, staffRole: 'ADMIN' })
      .expect(201)
    expect(await testClient.userRole.count({ where: { userId: lead.id, role: { code: 'HOSPITAL_ADMIN' } } })).toBe(1)

    // The coordinator lacks hospital_staff.manage, so staff endpoints are forbidden for them.
    await request(app).get(`/api/v1/hospitals/${hospitalId}/staff`).set(auth(inviteeToken)).expect(403)

    const list = await request(app).get(`/api/v1/hospitals/${hospitalId}/staff`).set(auth(adminToken)).expect(200)
    expect(list.body.items).toHaveLength(3)
    expect(list.body.items.map((item: { userId: string }) => item.userId)).toEqual(expect.arrayContaining([admin.id, invitee.id, lead.id]))

    // Another hospital's admin cannot list or change this hospital's staff.
    const otherHospital = await createHospitalRow(testClient)
    const otherAdminUser = await createUser(testClient, { email: `other${uniq()}@example.com`, role: 'HOSPITAL_ADMIN', passwordHash: PASSWORD_HASH })
    await addHospitalStaff(testClient, otherAdminUser.id, otherHospital.id, 'ADMIN')
    const otherToken = await login(app, otherAdminUser.email, PASSWORD)
    await request(app).get(`/api/v1/hospitals/${hospitalId}/staff`).set(auth(otherToken)).expect(403)
    await request(app)
      .post(`/api/v1/hospitals/${hospitalId}/staff`)
      .set(auth(otherToken))
      .send({ userId: lead.id })
      .expect(403)
    await request(app)
      .patch(`/api/v1/hospitals/${hospitalId}/staff/${linked.body.staff.id}`)
      .set(auth(otherToken))
      .send({ isActive: false })
      .expect(403)

    // Self-deactivation is refused; deactivating a coordinator removes dashboard access for their existing token.
    const selfLink = await testClient.hospitalStaff.findUniqueOrThrow({
      where: { userId_hospitalId: { userId: admin.id, hospitalId } },
    })
    const selfDeactivate = await request(app)
      .patch(`/api/v1/hospitals/${hospitalId}/staff/${selfLink.id}`)
      .set(auth(adminToken))
      .send({ isActive: false })
    expect(selfDeactivate.status).toBe(400)

    const deactivated = await request(app)
      .patch(`/api/v1/hospitals/${hospitalId}/staff/${linked.body.staff.id}`)
      .set(auth(adminToken))
      .send({ isActive: false, staffRole: 'NURSE' })
      .expect(200)
    expect(deactivated.body.staff).toMatchObject({ isActive: false, staffRole: 'NURSE' })
    await request(app).get(`/api/v1/hospitals/${hospitalId}/dashboard`).set(auth(inviteeToken)).expect(403)
    expect(await testClient.auditLog.count({ where: { action: 'HOSPITAL_STAFF_UPDATED', entityId: linked.body.staff.id } })).toBe(1)

    // Unknown user and unknown staff id.
    const unknownUser = await request(app)
      .post(`/api/v1/hospitals/${hospitalId}/staff`)
      .set(auth(adminToken))
      .send({ userId: '01900000-0000-7000-8000-999999999999' })
    expect(unknownUser.status).toBe(404)
    await request(app)
      .patch(`/api/v1/hospitals/${hospitalId}/staff/01900000-0000-7000-8000-999999999999`)
      .set(auth(adminToken))
      .send({ isActive: false })
      .expect(404)
  })

  it('shows hospital dashboards, incoming SOS requests and scopes them to authorized staff', async () => {
    const hospital = await createHospitalRow(testClient)
    const otherHospital = await createHospitalRow(testClient)
    const bank = await createBankRow(testClient, { hospitalId: hospital.id })
    const staffUser = await createUser(testClient, { email: `staff${uniq()}@example.com`, role: 'HOSPITAL_STAFF', passwordHash: PASSWORD_HASH })
    await addHospitalStaff(testClient, staffUser.id, hospital.id)
    const staffToken = await login(app, staffUser.email, PASSWORD)
    const otherStaffUser = await createUser(testClient, { email: `ostaff${uniq()}@example.com`, role: 'HOSPITAL_STAFF', passwordHash: PASSWORD_HASH })
    await addHospitalStaff(testClient, otherStaffUser.id, otherHospital.id)
    const otherStaffToken = await login(app, otherStaffUser.email, PASSWORD)
    const patient = await createUser(testClient, { email: `patient${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const patientToken = await login(app, patient.email, PASSWORD)
    const admin = await createUser(testClient, { email: `admin${uniq()}@example.com`, role: 'ADMIN', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, admin.email, PASSWORD)

    // Create two requests at this hospital and one at the other hospital through the live SOS API.
    async function createSos(targetHospitalId: string, bloodGroup: string) {
      const response = await request(app)
        .post('/api/v1/requests')
        .set(auth(patientToken))
        .set('Idempotency-Key', `dash-${uniq()}-${Date.now()}`)
        .send({
          type: 'SOS',
          priority: 'URGENT',
          bloodGroup,
          component: 'PACKED_RBC',
          unitsRequired: 1,
          patientName: 'Synthetic Patient For Dashboard',
          hospitalId: targetHospitalId,
          state: 'Maharashtra',
          district: 'Nagpur',
          searchRadiusKm: 10,
        })
        .expect(201)
      return response.body.request as { id: string }
    }
    const one = await createSos(hospital.id, 'O_NEG')
    const two = await createSos(hospital.id, 'A_POS')
    const foreign = await createSos(otherHospital.id, 'B_POS')
    // Move one request to a validated state so the dashboard has mixed statuses.
    await testClient.bloodRequest.update({ where: { id: two.id }, data: { status: 'VALIDATED' } })

    const dashboard = await request(app).get(`/api/v1/hospitals/${hospital.id}/dashboard`).set(auth(staffToken)).expect(200)
    expect(dashboard.body.hospital).toMatchObject({ id: hospital.id, name: hospital.name })
    expect(dashboard.body.requests).toMatchObject({ total: 2, open: 2 })
    expect(dashboard.body.requests.recent).toHaveLength(2)
    expect(dashboard.body.requests.recent.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([one.id, two.id]))
    expect(dashboard.body.requests.recent[0].patientName).toBe('Synthetic Patient For Dashboard')
    expect(dashboard.body.staff).toEqual({ total: 1, active: 1 })
    expect(dashboard.body.bloodBanks).toEqual([{ id: bank.id, name: bank.name, verificationStatus: 'VERIFIED' }])

    // Incoming request list and filters.
    const all = await request(app).get(`/api/v1/hospitals/${hospital.id}/requests`).set(auth(staffToken)).expect(200)
    expect(all.body.items).toHaveLength(2)
    expect(all.body.items.map((item: { id: string }) => item.id)).not.toContain(foreign.id)
    const pending = await request(app).get(`/api/v1/hospitals/${hospital.id}/requests?status=PENDING`).set(auth(staffToken)).expect(200)
    expect(pending.body.items.map((item: { id: string }) => item.id)).toEqual([one.id])
    const verified = await request(app).get(`/api/v1/hospitals/${hospital.id}/requests?status=VERIFIED`).set(auth(staffToken)).expect(200)
    expect(verified.body.items.map((item: { id: string }) => item.id)).toEqual([two.id])
    const badStatus = await request(app).get(`/api/v1/hospitals/${hospital.id}/requests?status=UNKNOWN`).set(auth(staffToken))
    expect(badStatus.status).toBe(400)

    // Isolation: other hospital staff and patients cannot read this hospital's dashboard or requests.
    await request(app).get(`/api/v1/hospitals/${hospital.id}/dashboard`).set(auth(otherStaffToken)).expect(403)
    await request(app).get(`/api/v1/hospitals/${hospital.id}/requests`).set(auth(otherStaffToken)).expect(403)
    await request(app).get(`/api/v1/hospitals/${hospital.id}/dashboard`).set(auth(patientToken)).expect(403)
    await request(app).get(`/api/v1/hospitals/${hospital.id}/requests`).set(auth(patientToken)).expect(403)
    const otherDashboard = await request(app).get(`/api/v1/hospitals/${otherHospital.id}/dashboard`).set(auth(otherStaffToken)).expect(200)
    expect(otherDashboard.body.requests.total).toBe(1)
    expect(otherDashboard.body.requests.recent[0].id).toBe(foreign.id)

    // Platform admin has oversight access; unknown hospital is 404.
    await request(app).get(`/api/v1/hospitals/${hospital.id}/dashboard`).set(auth(adminToken)).expect(200)
    await request(app).get('/api/v1/hospitals/01900000-0000-7000-8000-999999999999/dashboard').set(auth(adminToken)).expect(404)
    await request(app).get(`/api/v1/hospitals/${hospital.id}/dashboard`).expect(401)
  })
})

describe('blood bank registration, verification, profile and staff', () => {
  it('registers, verifies, manages profile/staff and keeps public data minimal', async () => {
    const owner = await createUser(testClient, { email: `bbowner${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const ownerToken = await login(app, owner.email, PASSWORD)
    const admin = await createUser(testClient, { email: `bbadmin${uniq()}@example.com`, role: 'ADMIN', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, admin.email, PASSWORD)
    const stranger = await createUser(testClient, { email: `bbstranger${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const strangerToken = await login(app, stranger.email, PASSWORD)
    const hospital = await createHospitalRow(testClient)
    const pendingHospital = await createHospitalRow(testClient, { verificationStatus: 'PENDING' })

    const payload = bankPayload({ hospitalId: hospital.id })
    const badHospital = await request(app)
      .post('/api/v1/blood-banks/register')
      .set(auth(ownerToken))
      .send(bankPayload({ hospitalId: '01900000-0000-7000-8000-999999999999' }))
    expect(badHospital.status).toBe(400)
    const invalid = await request(app).post('/api/v1/blood-banks/register').set(auth(ownerToken)).send({ ...payload, latitude: 21.1 })
    expect(invalid.status).toBe(400)

    const created = await request(app).post('/api/v1/blood-banks/register').set(auth(ownerToken)).send(payload).expect(201)
    const bank = created.body.bloodBank
    expect(bank).toMatchObject({ name: payload.name, licenseNumber: payload.licenseNumber, verificationStatus: 'PENDING', hospitalId: hospital.id })
    expect(bank.address).toBe('45 Synthetic Test Road, Nagpur')
    const stored = await testClient.bloodBank.findUniqueOrThrow({ where: { id: bank.id } })
    expect(stored.addressEncrypted).not.toContain('Synthetic Test Road')
    expect(decryptField(stored.addressEncrypted ?? '')).toBe('45 Synthetic Test Road, Nagpur')
    expect(await testClient.bloodBankStaff.count({ where: { bloodBankId: bank.id, userId: owner.id, isActive: true } })).toBe(1)
    expect(await testClient.userRole.count({ where: { userId: owner.id, role: { code: 'BLOOD_BANK_ADMIN' } } })).toBe(1)
    const record = await testClient.verificationRecord.findFirstOrThrow({ where: { subjectType: 'BLOOD_BANK', subjectId: bank.id } })
    expect(record.status).toBe('PENDING')

    // Duplicate license is rejected.
    const duplicate = await request(app).post('/api/v1/blood-banks/register').set(auth(strangerToken)).send(payload)
    expect(duplicate.status).toBe(409)

    // Pending bank is private; owner sees the owner view.
    await request(app).get(`/api/v1/blood-banks/${bank.id}`).set(auth(strangerToken)).expect(404)
    const ownView = await request(app).get(`/api/v1/blood-banks/${bank.id}`).set(auth(ownerToken)).expect(200)
    expect(ownView.body.view).toBe('owner')
    const mine = await request(app).get('/api/v1/blood-banks/mine').set(auth(ownerToken)).expect(200)
    expect(mine.body.items.map((item: { id: string }) => item.id)).toContain(bank.id)
    await request(app).get('/api/v1/blood-banks/mine').set(auth(strangerToken)).expect(403)

    // Admin list + verify; non-admin cannot.
    await request(app).get('/api/v1/admin/blood-banks').set(auth(ownerToken)).expect(403)
    const adminList = await request(app).get('/api/v1/admin/blood-banks?verificationStatus=PENDING').set(auth(adminToken)).expect(200)
    expect(adminList.body.items.map((item: { id: string }) => item.id)).toContain(bank.id)
    await request(app)
      .post(`/api/v1/admin/blood-banks/${bank.id}/verification`)
      .set(auth(ownerToken))
      .send({ decision: 'VERIFIED' })
      .expect(403)
    const verified = await request(app)
      .post(`/api/v1/admin/blood-banks/${bank.id}/verification`)
      .set(auth(adminToken))
      .send({ decision: 'VERIFIED', notes: 'Synthetic license checked.' })
      .expect(200)
    expect(verified.body.bloodBank.verificationStatus).toBe('VERIFIED')
    expect(await testClient.auditLog.count({ where: { action: 'BLOOD_BANK_VERIFIED', entityId: bank.id } })).toBe(1)

    const publicView = await request(app).get(`/api/v1/blood-banks/${bank.id}`).set(auth(strangerToken)).expect(200)
    expect(publicView.body.view).toBe('public')
    expect(publicView.body.bloodBank).toMatchObject({ id: bank.id, name: payload.name, verificationStatus: 'VERIFIED', hospitalId: hospital.id })
    const publicText = JSON.stringify(publicView.body)
    expect(publicText).not.toContain(payload.phone)
    expect(publicText).not.toContain(payload.licenseNumber)
    expect(publicText).not.toContain('Synthetic Test Road')

    // Profile update by owner; stranger gets 403; invalid hospital link is rejected.
    const updated = await request(app)
      .patch(`/api/v1/blood-banks/${bank.id}`)
      .set(auth(ownerToken))
      .send({ phone: '+919876543288', area: 'New Demo Area', hospitalId: pendingHospital.id })
      .expect(200)
    expect(updated.body.bloodBank).toMatchObject({ phone: '+919876543288', area: 'New Demo Area', hospitalId: pendingHospital.id })
    await request(app).patch(`/api/v1/blood-banks/${bank.id}`).set(auth(strangerToken)).send({ phone: '+919876543288' }).expect(403)
    const badUpdate = await request(app)
      .patch(`/api/v1/blood-banks/${bank.id}`)
      .set(auth(ownerToken))
      .send({ hospitalId: '01900000-0000-7000-8000-999999999999' })
    expect(badUpdate.status).toBe(400)

    // Staff management by the bank admin.
    const staffUser = await createUser(testClient, { email: `bbstaff${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const linkedStaff = await request(app)
      .post(`/api/v1/blood-banks/${bank.id}/staff`)
      .set(auth(ownerToken))
      .send({ userId: staffUser.id, staffRole: 'COORDINATOR' })
      .expect(201)
    expect(linkedStaff.body.staff).toMatchObject({ userId: staffUser.id, bloodBankId: bank.id, staffRole: 'COORDINATOR', isActive: true })
    expect(await testClient.userRole.count({ where: { userId: staffUser.id, role: { code: 'BLOOD_BANK_STAFF' } } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'BLOOD_BANK_STAFF_LINKED', entityId: linkedStaff.body.staff.id } })).toBe(1)

    const secondAdmin = await createUser(testClient, { email: `bbadmin2${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const linkedAdmin = await request(app)
      .post(`/api/v1/blood-banks/${bank.id}/staff`)
      .set(auth(ownerToken))
      .send({ userId: secondAdmin.id, staffRole: 'ADMIN' })
      .expect(201)
    expect(await testClient.userRole.count({ where: { userId: secondAdmin.id, role: { code: 'BLOOD_BANK_ADMIN' } } })).toBe(1)
    expect(linkedAdmin.body.staff.staffRole).toBe('ADMIN')

    const staffList = await request(app).get(`/api/v1/blood-banks/${bank.id}/staff`).set(auth(ownerToken)).expect(200)
    expect(staffList.body.items).toHaveLength(3)

    const otherBank = await createBankRow(testClient)
    const otherStaffUser = await createUser(testClient, { email: `otherbank${uniq()}@example.com`, role: 'BLOOD_BANK_ADMIN', passwordHash: PASSWORD_HASH })
    await addBankStaff(testClient, otherStaffUser.id, otherBank.id, 'ADMIN')
    const otherToken = await login(app, otherStaffUser.email, PASSWORD)
    await request(app).get(`/api/v1/blood-banks/${bank.id}/staff`).set(auth(otherToken)).expect(403)
    await request(app)
      .post(`/api/v1/blood-banks/${bank.id}/staff`)
      .set(auth(otherToken))
      .send({ userId: secondAdmin.id })
      .expect(403)
    await request(app)
      .patch(`/api/v1/blood-banks/${bank.id}/staff/${linkedStaff.body.staff.id}`)
      .set(auth(otherToken))
      .send({ isActive: false })
      .expect(403)

    await request(app)
      .patch(`/api/v1/blood-banks/${bank.id}/staff/${linkedStaff.body.staff.id}`)
      .set(auth(ownerToken))
      .send({ isActive: false })
      .expect(200)
    expect(await testClient.auditLog.count({ where: { action: 'BLOOD_BANK_STAFF_UPDATED', entityId: linkedStaff.body.staff.id } })).toBe(1)

    const ownerLink = await testClient.bloodBankStaff.findUniqueOrThrow({
      where: { userId_bloodBankId: { userId: owner.id, bloodBankId: bank.id } },
    })
    const selfDeactivate = await request(app)
      .patch(`/api/v1/blood-banks/${bank.id}/staff/${ownerLink.id}`)
      .set(auth(ownerToken))
      .send({ isActive: false })
    expect(selfDeactivate.status).toBe(400)
  })
})
