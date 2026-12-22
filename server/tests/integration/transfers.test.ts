import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { seedDatabase } from '../../src/db/seed.ts'
import { hashPassword } from '../../src/lib/password.ts'
import { createPrismaClient } from '../../src/lib/prisma.ts'
import { addDays, dateOnly } from '../../src/modules/inventory/rules.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../helpers/testDatabase.ts'
import {
  addBankStaff,
  addHospitalStaff,
  auth,
  createBankRow,
  createHospitalRow,
  createUnitRow,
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

async function setupOrg(options: { district?: string; pendingHospital?: boolean; pendingBank?: boolean } = {}) {
  const hospital = await createHospitalRow(testClient, {
    district: options.district,
    verificationStatus: options.pendingHospital ? 'PENDING' : 'VERIFIED',
  })
  const bank = await createBankRow(testClient, {
    hospitalId: hospital.id,
    district: options.district,
    verificationStatus: options.pendingBank ? 'PENDING' : 'VERIFIED',
  })
  const hospitalUser = await createUser(testClient, { email: `hosp${uniq()}@example.com`, role: 'HOSPITAL_ADMIN', passwordHash: PASSWORD_HASH, fullName: 'Hospital Coordinator' })
  await addHospitalStaff(testClient, hospitalUser.id, hospital.id, 'ADMIN')
  const hospitalToken = await login(app, hospitalUser.email, PASSWORD)
  const bankUser = await createUser(testClient, { email: `bank${uniq()}@example.com`, role: 'BLOOD_BANK_ADMIN', passwordHash: PASSWORD_HASH, fullName: 'Bank Coordinator' })
  await addBankStaff(testClient, bankUser.id, bank.id, 'ADMIN')
  const bankToken = await login(app, bankUser.email, PASSWORD)
  return { hospital, bank, hospitalUser, hospitalToken, bankUser, bankToken }
}

function createTransferRequest(token: string, body: Record<string, unknown>) {
  return request(app).post('/api/v1/transfers').set(auth(token)).send(body)
}

function transferAction(id: string, action: 'approve' | 'reject' | 'dispatch' | 'receive' | 'cancel', token: string, body: Record<string, unknown> = {}) {
  return request(app).post(`/api/v1/transfers/${id}/${action}`).set(auth(token)).send(body)
}

beforeEach(async () => {
  await resetTestDatabase(testClient)
  await seedDatabase(testClient, { mode: 'production' })
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('verified network availability', () => {
  it('lists verified facilities with aggregate available counts only and hides inventory from unauthorized roles', async () => {
    const main = await setupOrg()
    const pendingOrg = await setupOrg({ pendingHospital: true, pendingBank: true })
    const wardhaBank = await createBankRow(testClient, { district: 'Wardha', city: 'Wardha' })
    const wardhaHospital = await createHospitalRow(testClient, { district: 'Wardha', city: 'Wardha' })

    await createUnitRow(testClient, main.bank.id, { component: 'PACKED_RBC', bloodGroup: 'O_NEG', status: 'AVAILABLE', screeningStatus: 'PASSED' })
    await createUnitRow(testClient, main.bank.id, { component: 'PACKED_RBC', bloodGroup: 'O_NEG', status: 'AVAILABLE', screeningStatus: 'NOT_REQUIRED' })
    await createUnitRow(testClient, main.bank.id, { component: 'PLASMA', bloodGroup: 'A_POS', status: 'AVAILABLE', screeningStatus: 'PASSED' })
    await createUnitRow(testClient, main.bank.id, { component: 'PACKED_RBC', bloodGroup: 'O_NEG', status: 'RESERVED', screeningStatus: 'PASSED' })
    await createUnitRow(testClient, main.bank.id, { component: 'PACKED_RBC', bloodGroup: 'O_NEG', status: 'QUARANTINED', screeningStatus: 'PENDING' })
    await createUnitRow(testClient, main.bank.id, {
      component: 'PACKED_RBC', bloodGroup: 'O_NEG', status: 'AVAILABLE', screeningStatus: 'PASSED',
      expiryDate: addDays(dateOnly(new Date()), -1), collectionDate: addDays(dateOnly(new Date()), -30),
    })
    await createUnitRow(testClient, wardhaBank.id, { component: 'PLATELETS', bloodGroup: 'A_POS', status: 'AVAILABLE', screeningStatus: 'PASSED' })
    await createUnitRow(testClient, pendingOrg.bank.id, { component: 'PACKED_RBC', bloodGroup: 'O_NEG', status: 'AVAILABLE', screeningStatus: 'PASSED' })

    const patient = await createUser(testClient, { email: `netpatient${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const patientToken = await login(app, patient.email, PASSWORD)
    const donor = await createUser(testClient, { email: `netdonor${uniq()}@example.com`, role: 'DONOR', passwordHash: PASSWORD_HASH })
    const donorToken = await login(app, donor.email, PASSWORD)

    await request(app).get('/api/v1/network/availability').expect(401)
    await request(app).get('/api/v1/network/availability').set(auth(patientToken)).expect(403)
    await request(app).get('/api/v1/network/availability').set(auth(donorToken)).expect(403)

    const response = await request(app).get('/api/v1/network/availability?state=Maharashtra').set(auth(main.hospitalToken)).expect(200)
    const items = response.body.items as Array<Record<string, unknown>>
    const bankItem = items.find(item => item.id === main.bank.id) as {
      kind: string; availableUnits: number; availability: Array<{ component: string; bloodGroup: string; availableUnits: number }>
    }
    expect(bankItem).toMatchObject({ kind: 'BLOOD_BANK', availableUnits: 3, verificationStatus: 'VERIFIED' })
    expect(bankItem.availability).toEqual([
      { component: 'PACKED_RBC', bloodGroup: 'O_NEG', availableUnits: 2 },
      { component: 'PLASMA', bloodGroup: 'A_POS', availableUnits: 1 },
    ])
    expect(items.some(item => item.id === main.hospital.id && item.kind === 'HOSPITAL' && item.availableUnits === 0)).toBe(true)
    expect(items.some(item => item.id === wardhaBank.id)).toBe(true)
    expect(items.some(item => item.id === wardhaHospital.id)).toBe(true)
    // Unverified facilities are never part of the verified network.
    expect(items.some(item => item.id === pendingOrg.bank.id || item.id === pendingOrg.hospital.id)).toBe(false)
    // Aggregate counts only: no unit codes, addresses or contacts.
    const text = JSON.stringify(response.body)
    expect(text).not.toContain('TEST-U-')
    expect(text).not.toContain('Fridge A')
    expect(text).not.toContain('+910000000001')
    expect(text).not.toContain('+910000000002')

    // Filters by group, component, district and kind.
    const oneGroup = await request(app).get('/api/v1/network/availability?bloodGroup=O_NEG').set(auth(main.hospitalToken)).expect(200)
    const filteredBank = (oneGroup.body.items as Array<{ id: string; availableUnits: number; availability: unknown[] }>).find(item => item.id === main.bank.id)
    expect(filteredBank).toMatchObject({ availableUnits: 2 })
    expect(filteredBank?.availability).toEqual([{ component: 'PACKED_RBC', bloodGroup: 'O_NEG', availableUnits: 2 }])
    const plasma = await request(app).get('/api/v1/network/availability?component=PLASMA').set(auth(main.hospitalToken)).expect(200)
    const plasmaBank = (plasma.body.items as Array<{ id: string; availableUnits: number }>).find(item => item.id === main.bank.id)
    expect(plasmaBank?.availableUnits).toBe(1)
    const wardha = await request(app).get('/api/v1/network/availability?district=Wardha').set(auth(main.hospitalToken)).expect(200)
    expect((wardha.body.items as Array<{ id: string }>).map(item => item.id).sort()).toEqual([wardhaBank.id, wardhaHospital.id].sort())
    const banksOnly = await request(app).get('/api/v1/network/availability?kind=BLOOD_BANK').set(auth(main.hospitalToken)).expect(200)
    expect((banksOnly.body.items as Array<{ kind: string }>).every(item => item.kind === 'BLOOD_BANK')).toBe(true)
    const noMatch = await request(app).get('/api/v1/network/availability?component=CRYOPRECIPITATE&bloodGroup=AB_NEG').set(auth(main.hospitalToken)).expect(200)
    expect((noMatch.body.items as Array<{ id: string; availableUnits: number }>).find(item => item.id === main.bank.id)?.availableUnits).toBe(0)
    await request(app).get('/api/v1/network/availability?kind=CLINIC').set(auth(main.hospitalToken)).expect(400)
    // Bank staff also hold transfers.manage and can read aggregate availability.
    await request(app).get('/api/v1/network/availability').set(auth(main.bankToken)).expect(200)
  })
})

describe('transfer request, approval, dispatch and receipt', () => {
  it('runs the full transfer workflow with authorization checks and status history', async () => {
    const { hospital, bank, hospitalUser, hospitalToken, bankUser, bankToken } = await setupOrg()
    const unit1 = await createUnitRow(testClient, bank.id, { unitCode: 'XFER-U-1', component: 'PACKED_RBC', bloodGroup: 'O_NEG' })
    const unit2 = await createUnitRow(testClient, bank.id, { unitCode: 'XFER-U-2', component: 'PLASMA', bloodGroup: 'A_POS' })

    const otherHospital = await createHospitalRow(testClient)
    const outsiderUser = await createUser(testClient, { email: `outsider${uniq()}@example.com`, role: 'HOSPITAL_ADMIN', passwordHash: PASSWORD_HASH })
    await addHospitalStaff(testClient, outsiderUser.id, otherHospital.id, 'ADMIN')
    const outsiderToken = await login(app, outsiderUser.email, PASSWORD)
    const adminUser = await createUser(testClient, { email: `xferadmin${uniq()}@example.com`, role: 'ADMIN', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, adminUser.email, PASSWORD)

    // Invalid create payloads.
    await request(app).post('/api/v1/transfers').send({ fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [unit1.id] }).expect(401)
    const bothTargets = await createTransferRequest(hospitalToken, { fromBloodBankId: bank.id, toHospitalId: hospital.id, toBloodBankId: bank.id, unitIds: [unit1.id] })
    expect(bothTargets.status).toBe(400)
    const noTarget = await createTransferRequest(hospitalToken, { fromBloodBankId: bank.id, unitIds: [unit1.id] })
    expect(noTarget.status).toBe(400)
    const duplicateUnits = await createTransferRequest(hospitalToken, { fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [unit1.id, unit1.id] })
    expect(duplicateUnits.status).toBe(400)
    const emptyUnits = await createTransferRequest(hospitalToken, { fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [] })
    expect(emptyUnits.status).toBe(400)
    const extraField = await createTransferRequest(hospitalToken, { fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [unit1.id], status: 'APPROVED' })
    expect(extraField.status).toBe(400)

    const created = await createTransferRequest(hospitalToken, {
      fromBloodBankId: bank.id,
      toHospitalId: hospital.id,
      unitIds: [unit1.id, unit2.id],
      note: 'Synthetic request note',
    }).expect(201)
    const transfer = created.body.transfer
    expect(transfer).toMatchObject({
      status: 'REQUESTED',
      fromBloodBank: { id: bank.id, name: bank.name },
      toHospital: { id: hospital.id, name: hospital.name },
      toBloodBank: null,
      requestedBy: { id: hospitalUser.id },
      approvedById: null,
      rejectedReason: null,
      dispatchedAt: null,
      receivedAt: null,
    })
    expect(transfer.code).toMatch(/^TR-\d{6}-[0-9A-F]{6}$/)
    expect(transfer.items).toHaveLength(2)
    expect(transfer.items.map((item: { unitCode: string }) => item.unitCode).sort()).toEqual(['XFER-U-1', 'XFER-U-2'])
    expect(transfer.items.every((item: { receivedAt: string | null }) => item.receivedAt === null)).toBe(true)
    // Units stay AVAILABLE until the sending bank approves.
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit1.id } })).status).toBe('AVAILABLE')
    expect(await testClient.auditLog.count({ where: { action: 'TRANSFER_REQUESTED', entityId: transfer.id } })).toBe(1)
    expect(await testClient.auditLog.count({ where: { action: 'TRANSFER_REQUESTED', entityId: transfer.id, actorId: hospitalUser.id } })).toBe(1)

    const initialHistory = await request(app).get(`/api/v1/transfers/${transfer.id}/history`).set(auth(hospitalToken)).expect(200)
    expect((initialHistory.body.items as Array<{ action: string }>).map(item => item.action)).toEqual(['TRANSFER_REQUESTED'])

    // Approve: only sending bank staff (or platform admin) can approve.
    const hospitalApprove = await transferAction(transfer.id, 'approve', hospitalToken)
    expect(hospitalApprove.status).toBe(403)
    const outsiderApprove = await transferAction(transfer.id, 'approve', outsiderToken)
    expect(outsiderApprove.status).toBe(404)
    const approved = await transferAction(transfer.id, 'approve', bankToken).expect(200)
    expect(approved.body.transfer).toMatchObject({ status: 'APPROVED', approvedById: bankUser.id })
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit1.id } })).status).toBe('RESERVED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit2.id } })).status).toBe('RESERVED')
    expect((await transferAction(transfer.id, 'approve', bankToken)).status).toBe(409)
    expect((await transferAction(transfer.id, 'reject', bankToken, { reason: 'Too late' })).status).toBe(409)
    // An approved unit cannot be reserved or quarantined independently.
    await request(app).post(`/api/v1/blood-banks/${bank.id}/inventory/units/${unit1.id}/reserve`).set(auth(bankToken)).send({}).expect(409)
    await request(app).post(`/api/v1/blood-banks/${bank.id}/inventory/units/${unit1.id}/quarantine`).set(auth(bankToken)).send({ reason: 'Blocked' }).expect(409)

    // Dispatch: only sending bank staff.
    expect((await transferAction(transfer.id, 'dispatch', hospitalToken, { note: 'Wrong party' })).status).toBe(403)
    expect((await transferAction(transfer.id, 'receive', hospitalToken)).status).toBe(409)
    const dispatched = await transferAction(transfer.id, 'dispatch', bankToken, { note: 'Synthetic courier van' }).expect(200)
    expect(dispatched.body.transfer).toMatchObject({ status: 'DISPATCHED', dispatchNote: 'Synthetic courier van' })
    expect(dispatched.body.transfer.dispatchedAt).toBeTruthy()
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit1.id } })).status).toBe('IN_TRANSIT')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit2.id } })).status).toBe('IN_TRANSIT')
    expect((await transferAction(transfer.id, 'dispatch', bankToken)).status).toBe(409)
    expect((await transferAction(transfer.id, 'cancel', bankToken)).status).toBe(409)
    expect((await transferAction(transfer.id, 'cancel', hospitalToken)).status).toBe(409)

    // Receipt: only receiving organisation staff.
    expect((await transferAction(transfer.id, 'receive', bankToken)).status).toBe(403)
    const received = await transferAction(transfer.id, 'receive', hospitalToken).expect(200)
    expect(received.body.transfer).toMatchObject({ status: 'RECEIVED' })
    expect(received.body.transfer.receivedAt).toBeTruthy()
    for (const item of received.body.transfer.items as Array<{ receivedAt: string | null; unitStatus: string }>) {
      expect(item.receivedAt).toBeTruthy()
      expect(item.unitStatus).toBe('TRANSFERRED')
    }
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit1.id } })).status).toBe('TRANSFERRED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit2.id } })).status).toBe('TRANSFERRED')
    expect(await testClient.transferItem.count({ where: { transferId: transfer.id, receivedAt: { not: null } } })).toBe(2)
    expect((await transferAction(transfer.id, 'receive', hospitalToken)).status).toBe(409)
    expect((await transferAction(transfer.id, 'dispatch', bankToken)).status).toBe(409)
    expect((await transferAction(transfer.id, 'approve', bankToken)).status).toBe(409)

    // Full traceable history from the audit log.
    const history = await request(app).get(`/api/v1/transfers/${transfer.id}/history`).set(auth(hospitalToken)).expect(200)
    const entries = history.body.items as Array<{ action: string; actorId: string; createdAt: string; metadata: { code?: string } }>
    expect(entries.map(entry => entry.action)).toEqual([
      'TRANSFER_REQUESTED', 'TRANSFER_APPROVED', 'TRANSFER_DISPATCHED', 'TRANSFER_RECEIVED',
    ])
    expect(entries.map(entry => entry.actorId)).toEqual([hospitalUser.id, bankUser.id, bankUser.id, hospitalUser.id])
    expect(entries.every(entry => typeof entry.createdAt === 'string' && entry.metadata.code === transfer.code)).toBe(true)
    expect(await testClient.auditLog.count({ where: { entityType: 'Transfer', entityId: transfer.id } })).toBe(4)

    // Listing and detail scope.
    const hospitalList = await request(app).get('/api/v1/transfers').set(auth(hospitalToken)).expect(200)
    expect(hospitalList.body.items.map((item: { id: string }) => item.id)).toContain(transfer.id)
    const bankList = await request(app).get('/api/v1/transfers?status=RECEIVED').set(auth(bankToken)).expect(200)
    expect(bankList.body.items.map((item: { id: string }) => item.id)).toContain(transfer.id)
    await request(app).get('/api/v1/transfers?status=FAKE').set(auth(bankToken)).expect(400)
    const outsiderList = await request(app).get('/api/v1/transfers').set(auth(outsiderToken)).expect(200)
    expect(outsiderList.body.items).toHaveLength(0)
    await request(app).get(`/api/v1/transfers/${transfer.id}`).set(auth(outsiderToken)).expect(404)
    await request(app).get(`/api/v1/transfers/${transfer.id}/history`).set(auth(outsiderToken)).expect(404)
    await request(app).get(`/api/v1/transfers/${transfer.id}`).set(auth(hospitalToken)).expect(200)
    await request(app).get(`/api/v1/transfers/${transfer.id}`).set(auth(bankToken)).expect(200)
    // Platform admin has oversight access.
    await request(app).get(`/api/v1/transfers/${transfer.id}`).set(auth(adminToken)).expect(200)
    const adminList = await request(app).get('/api/v1/transfers').set(auth(adminToken)).expect(200)
    expect(adminList.body.items.map((item: { id: string }) => item.id)).toContain(transfer.id)
    await request(app).get('/api/v1/transfers/01900000-0000-7000-8000-999999999999').set(auth(adminToken)).expect(404)
    await request(app).get('/api/v1/transfers/not-a-uuid').set(auth(adminToken)).expect(400)
  })

  it('supports bank-to-bank transfers where the receiving blood bank confirms receipt', async () => {
    const sender = await setupOrg()
    const receiverBank = await createBankRow(testClient)
    const receiverUser = await createUser(testClient, { email: `recvbank${uniq()}@example.com`, role: 'BLOOD_BANK_ADMIN', passwordHash: PASSWORD_HASH })
    await addBankStaff(testClient, receiverUser.id, receiverBank.id, 'ADMIN')
    const receiverToken = await login(app, receiverUser.email, PASSWORD)
    const unit = await createUnitRow(testClient, sender.bank.id)

    const created = await createTransferRequest(receiverToken, {
      fromBloodBankId: sender.bank.id,
      toBloodBankId: receiverBank.id,
      unitIds: [unit.id],
    }).expect(201)
    const id = created.body.transfer.id as string
    expect(created.body.transfer).toMatchObject({ toBloodBank: { id: receiverBank.id }, toHospital: null })

    // Sender bank staff cannot create on behalf of the receiver bank, but can approve/dispatch.
    await createTransferRequest(sender.bankToken, {
      fromBloodBankId: sender.bank.id,
      toBloodBankId: receiverBank.id,
      unitIds: [unit.id],
    }).expect(403)
    await transferAction(id, 'approve', sender.bankToken).expect(200)
    await transferAction(id, 'dispatch', sender.bankToken).expect(200)
    // Receiving bank staff cannot dispatch or approve; sender cannot confirm receipt.
    await transferAction(id, 'receive', sender.bankToken).expect(403)
    const received = await transferAction(id, 'receive', receiverToken).expect(200)
    expect(received.body.transfer.status).toBe('RECEIVED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe('TRANSFERRED')
  })
})

describe('transfer rejection, cancellation and release', () => {
  it('rejects, cancels and releases held stock according to status and party', async () => {
    const { hospital, bank, hospitalToken, bankToken } = await setupOrg()
    const unit1 = await createUnitRow(testClient, bank.id)
    const unit2 = await createUnitRow(testClient, bank.id)
    const unit3 = await createUnitRow(testClient, bank.id)

    const makeTransfer = async (unitId: string) => {
      const response = await createTransferRequest(hospitalToken, { fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [unitId] }).expect(201)
      return response.body.transfer.id as string
    }

    // Reject flow.
    const t1 = await makeTransfer(unit1.id)
    expect((await transferAction(t1, 'reject', bankToken)).status).toBe(400)
    const rejected = await transferAction(t1, 'reject', bankToken, { reason: 'Synthetic stock mismatch' }).expect(200)
    expect(rejected.body.transfer).toMatchObject({ status: 'REJECTED', rejectedReason: 'Synthetic stock mismatch' })
    expect((await transferAction(t1, 'reject', bankToken, { reason: 'Again' })).status).toBe(409)
    expect((await transferAction(t1, 'approve', bankToken)).status).toBe(409)
    expect((await transferAction(t1, 'dispatch', bankToken)).status).toBe(409)
    expect((await transferAction(t1, 'cancel', hospitalToken)).status).toBe(409)
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit1.id } })).status).toBe('AVAILABLE')
    expect(await testClient.auditLog.count({ where: { action: 'TRANSFER_REJECTED', entityId: t1 } })).toBe(1)

    // Cancel while REQUESTED: receiving organisation staff can cancel.
    const t2 = await makeTransfer(unit2.id)
    const cancelledBefore = await transferAction(t2, 'cancel', hospitalToken, { reason: 'No longer needed' }).expect(200)
    expect(cancelledBefore.body.transfer.status).toBe('CANCELLED')
    expect((await transferAction(t2, 'approve', bankToken)).status).toBe(409)
    expect((await transferAction(t2, 'cancel', hospitalToken)).status).toBe(409)
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit2.id } })).status).toBe('AVAILABLE')

    // Cancel while APPROVED: only sending bank staff; held units are released back to AVAILABLE.
    const t3 = await makeTransfer(unit3.id)
    await transferAction(t3, 'approve', bankToken).expect(200)
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit3.id } })).status).toBe('RESERVED')
    expect((await transferAction(t3, 'cancel', hospitalToken)).status).toBe(403)
    expect((await transferAction(t3, 'dispatch', hospitalToken)).status).toBe(403)
    expect((await transferAction(t3, 'reject', bankToken, { reason: 'Cannot reject approved' })).status).toBe(409)
    const cancelledApproved = await transferAction(t3, 'cancel', bankToken, { reason: 'Synthetic stock recall' }).expect(200)
    expect(cancelledApproved.body.transfer.status).toBe('CANCELLED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit3.id } })).status).toBe('AVAILABLE')
    expect((await transferAction(t3, 'dispatch', bankToken)).status).toBe(409)
    expect((await transferAction(t3, 'receive', hospitalToken)).status).toBe(409)
    expect((await transferAction(t3, 'approve', bankToken)).status).toBe(409)

    // Released unit is usable again by the inventory workflow.
    const reserve = await request(app).post(`/api/v1/blood-banks/${bank.id}/inventory/units/${unit3.id}/reserve`).set(auth(bankToken)).send({}).expect(201)
    expect(reserve.body.reservation.status).toBe('ACTIVE')

    const history3 = await request(app).get(`/api/v1/transfers/${t3}/history`).set(auth(bankToken)).expect(200)
    expect((history3.body.items as Array<{ action: string }>).map(item => item.action)).toEqual([
      'TRANSFER_REQUESTED', 'TRANSFER_APPROVED', 'TRANSFER_CANCELLED',
    ])
    const history2 = await request(app).get(`/api/v1/transfers/${t2}/history`).set(auth(hospitalToken)).expect(200)
    expect((history2.body.items as Array<{ action: string }>).map(item => item.action)).toEqual(['TRANSFER_REQUESTED', 'TRANSFER_CANCELLED'])
  })
})

describe('transfer authorization, isolation and validation', () => {
  it('blocks wrong organisations, invalid units and unauthorized roles', async () => {
    const main = await setupOrg()
    const other = await setupOrg()
    const pendingBankOrg = await setupOrg({ pendingBank: true })
    const pendingHospitalOrg = await setupOrg({ pendingHospital: true })

    const patient = await createUser(testClient, { email: `xferpatient${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const patientToken = await login(app, patient.email, PASSWORD)
    const donor = await createUser(testClient, { email: `xferdonor${uniq()}@example.com`, role: 'DONOR', passwordHash: PASSWORD_HASH })
    const donorToken = await login(app, donor.email, PASSWORD)

    const unit1 = await createUnitRow(testClient, main.bank.id)
    const reservedUnit = await createUnitRow(testClient, main.bank.id, { status: 'RESERVED' })
    const unexpiredReservation = await testClient.reservation.create({
      data: {
        inventoryUnitId: reservedUnit.id,
        bloodBankId: main.bank.id,
        reservedById: main.bankUser.id,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })
    const quarantinedUnit = await createUnitRow(testClient, main.bank.id, { status: 'QUARANTINED', screeningStatus: 'PENDING' })
    const expiredUnit = await createUnitRow(testClient, main.bank.id, {
      status: 'AVAILABLE',
      screeningStatus: 'PASSED',
      expiryDate: addDays(dateOnly(new Date()), -1),
      collectionDate: addDays(dateOnly(new Date()), -30),
    })
    const otherBankUnit = await createUnitRow(testClient, other.bank.id)

    // Role guards.
    await request(app).get('/api/v1/transfers').expect(401)
    await createTransferRequest(patientToken, { fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [unit1.id] }).expect(403)
    await createTransferRequest(donorToken, { fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [unit1.id] }).expect(403)
    await request(app).get('/api/v1/transfers').set(auth(patientToken)).expect(403)

    // Hospital staff can only request for their own hospital.
    await createTransferRequest(other.hospitalToken, { fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [unit1.id] }).expect(403)
    await createTransferRequest(main.hospitalToken, { fromBloodBankId: main.bank.id, toHospitalId: other.hospital.id, unitIds: [unit1.id] }).expect(403)
    // Bank staff cannot request on behalf of another hospital.
    await createTransferRequest(main.bankToken, { fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [unit1.id] }).expect(403)

    // Unverified sending or receiving organisations are refused.
    await createTransferRequest(pendingBankOrg.hospitalToken, { fromBloodBankId: pendingBankOrg.bank.id, toHospitalId: pendingBankOrg.hospital.id, unitIds: [unit1.id] }).expect(409)
    await createTransferRequest(pendingHospitalOrg.hospitalToken, { fromBloodBankId: main.bank.id, toHospitalId: pendingHospitalOrg.hospital.id, unitIds: [unit1.id] }).expect(409)

    // Unit validation.
    const unknownUnit = await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: ['01900000-0000-7000-8000-999999999999'],
    })
    expect(unknownUnit.status).toBe(400)
    const wrongBankUnit = await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [otherBankUnit.id],
    })
    expect(wrongBankUnit.status).toBe(400)
    await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [reservedUnit.id],
    }).expect(409)
    await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [quarantinedUnit.id],
    }).expect(409)
    await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [expiredUnit.id],
    }).expect(409)
    const tooMany = await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id,
      toHospitalId: main.hospital.id,
      unitIds: Array.from({ length: 11 }, () => unit1.id),
    })
    expect(tooMany.status).toBe(400)
    // A unit can only be linked to one transfer record.
    const valid = await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [unit1.id],
    }).expect(201)
    await createTransferRequest(main.hospitalToken, {
      fromBloodBankId: main.bank.id, toHospitalId: main.hospital.id, unitIds: [unit1.id],
    }).expect(409)

    // Unrelated organisations cannot see or act on the transfer.
    await request(app).get(`/api/v1/transfers/${valid.body.transfer.id}`).set(auth(other.hospitalToken)).expect(404)
    await request(app).get(`/api/v1/transfers/${valid.body.transfer.id}`).set(auth(other.bankToken)).expect(404)
    await transferAction(valid.body.transfer.id, 'approve', other.bankToken).expect(404)
    await transferAction(valid.body.transfer.id, 'cancel', other.hospitalToken).expect(404)
    // Receiving staff can view but cannot approve/reject/dispatch.
    await transferAction(valid.body.transfer.id, 'approve', main.hospitalToken).expect(403)
    await transferAction(valid.body.transfer.id, 'reject', main.hospitalToken, { reason: 'Nope' }).expect(403)
    await transferAction(valid.body.transfer.id, 'dispatch', main.hospitalToken).expect(403)
    const ok = await transferAction(valid.body.transfer.id, 'approve', main.bankToken).expect(200)
    expect(ok.body.transfer.status).toBe('APPROVED')
    await transferAction(valid.body.transfer.id, 'receive', main.bankToken).expect(403)
    expect(unexpiredReservation.status).toBe('ACTIVE')
  })
})

describe('transfer concurrency and stock conflicts', () => {
  it('allows only one approval under race conditions and rolls back when a unit is no longer available', async () => {
    const { hospital, bank, hospitalToken, bankToken } = await setupOrg()
    const unit1 = await createUnitRow(testClient, bank.id)
    const unit2 = await createUnitRow(testClient, bank.id)

    const first = await createTransferRequest(hospitalToken, {
      fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [unit1.id, unit2.id],
    }).expect(201)
    const firstId = first.body.transfer.id as string

    // Two concurrent approvals: exactly one wins.
    const race = await Promise.all([
      transferAction(firstId, 'approve', bankToken),
      transferAction(firstId, 'approve', bankToken),
    ])
    expect(race.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 409])
    expect((await testClient.transfer.findUniqueOrThrow({ where: { id: firstId } })).status).toBe('APPROVED')
    expect(await testClient.inventoryUnit.count({ where: { id: { in: [unit1.id, unit2.id] }, status: 'RESERVED' } })).toBe(2)
    expect(await testClient.auditLog.count({ where: { action: 'TRANSFER_APPROVED', entityId: firstId } })).toBe(1)

    // Approval rolls back completely if one requested unit was reserved directly after the request.
    const unit3 = await createUnitRow(testClient, bank.id)
    const unit4 = await createUnitRow(testClient, bank.id)
    const second = await createTransferRequest(hospitalToken, {
      fromBloodBankId: bank.id, toHospitalId: hospital.id, unitIds: [unit3.id, unit4.id],
    }).expect(201)
    const secondId = second.body.transfer.id as string
    const reservation = await request(app)
      .post(`/api/v1/blood-banks/${bank.id}/inventory/units/${unit3.id}/reserve`)
      .set(auth(bankToken))
      .send({})
      .expect(201)
    const conflict = await transferAction(secondId, 'approve', bankToken)
    expect(conflict.status).toBe(409)
    expect(conflict.body.error.code).toBe('CONFLICT')
    expect((await testClient.transfer.findUniqueOrThrow({ where: { id: secondId } })).status).toBe('REQUESTED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit3.id } })).status).toBe('RESERVED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unit4.id } })).status).toBe('AVAILABLE')
    expect(await testClient.auditLog.count({ where: { action: 'TRANSFER_APPROVED', entityId: secondId } })).toBe(0)

    // Releasing the reservation lets the original request be approved.
    await request(app)
      .post(`/api/v1/blood-banks/${bank.id}/inventory/reservations/${reservation.body.reservation.id}/release`)
      .set(auth(bankToken))
      .send({})
      .expect(200)
    const approved = await transferAction(secondId, 'approve', bankToken).expect(200)
    expect(approved.body.transfer.status).toBe('APPROVED')
    expect(await testClient.inventoryUnit.count({ where: { id: { in: [unit3.id, unit4.id] }, status: 'RESERVED' } })).toBe(2)
  })
})
