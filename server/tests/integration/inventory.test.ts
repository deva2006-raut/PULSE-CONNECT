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
  auth,
  createBankRow,
  createUnitRow,
  createUser,
  dateOffset,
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

async function setupBank() {
  const bank = await createBankRow(testClient)
  const user = await createUser(testClient, {
    email: `bank${uniq()}@example.com`,
    role: 'BLOOD_BANK_ADMIN',
    passwordHash: PASSWORD_HASH,
    fullName: 'Bank Admin',
  })
  await addBankStaff(testClient, user.id, bank.id, 'ADMIN')
  const token = await login(app, user.email, PASSWORD)
  return { bank, user, token }
}

function addPayload(overrides: Record<string, unknown> = {}) {
  return {
    component: 'PACKED_RBC',
    bloodGroup: 'O_NEG',
    collectionDate: dateOffset(-5),
    screeningStatus: 'PASSED',
    ...overrides,
  }
}

function inventoryUrl(bankId: string, suffix = '') {
  return `/api/v1/blood-banks/${bankId}/inventory${suffix}`
}

beforeEach(async () => {
  await resetTestDatabase(testClient)
  await seedDatabase(testClient, { mode: 'production' })
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('stock addition, screening and stock transitions', () => {
  it('adds stock with computed expiry, quarantines unscreened units and enforces valid transitions with audit', async () => {
    const { bank, token } = await setupBank()

    // Unscreened unit defaults to QUARANTINED. PLATELETS shelf life is 5 days.
    const quarantined = await request(app)
      .post(inventoryUrl(bank.id))
      .set(auth(token))
      .send({ component: 'PLATELETS', bloodGroup: 'O_POS', collectionDate: dateOffset(-2), screeningStatus: 'PENDING', storageLocation: 'Agitator 1' })
      .expect(201)
    expect(quarantined.body.unit).toMatchObject({
      status: 'QUARANTINED',
      rawStatus: 'QUARANTINED',
      screeningStatus: 'PENDING',
      component: 'PLATELETS',
      bloodGroup: 'O_POS',
      collectionDate: dateOffset(-2),
      expiryDate: dateOffset(3),
      storageLocation: 'Agitator 1',
      isExpired: false,
      daysToExpiry: 3,
    })
    const unitId = quarantined.body.unit.id as string
    expect(quarantined.body.unit.unitCode).toMatch(/^U-[0-9A-F]{8}$/)

    // Cleared unit is AVAILABLE directly; custom unit code and expiry are kept.
    const cleared = await request(app)
      .post(inventoryUrl(bank.id))
      .set(auth(token))
      .send(addPayload({ unitCode: 'CUSTOM-0001', expiryDate: dateOffset(15), storageLocation: 'Fridge B' }))
      .expect(201)
    expect(cleared.body.unit).toMatchObject({
      unitCode: 'CUSTOM-0001',
      status: 'AVAILABLE',
      screeningStatus: 'PASSED',
      expiryDate: dateOffset(15),
    })
    expect(cleared.body.unit).not.toHaveProperty('createdById')

    // Invalid stock input is rejected and nothing is created.
    const before = await testClient.inventoryUnit.count()
    const badInputs: Array<Record<string, unknown>> = [
      addPayload({ collectionDate: dateOffset(1) }),
      addPayload({ collectionDate: dateOffset(-5), expiryDate: dateOffset(-5) }),
      addPayload({ collectionDate: dateOffset(-40), expiryDate: dateOffset(-1) }),
      addPayload({ collectionDate: '2026-02-30' }),
      addPayload({ bloodGroup: 'UNKNOWN' }),
      addPayload({ component: 'INVALID_COMPONENT' }),
      addPayload({ unitCode: 'x' }),
      addPayload({ expiryDate: dateOffset(-1) }),
      { ...addPayload(), extraField: 'nope' },
      { component: 'PACKED_RBC' },
    ]
    for (const body of badInputs) {
      const response = await request(app).post(inventoryUrl(bank.id)).set(auth(token)).send(body)
      expect(response.status, JSON.stringify(body).slice(0, 100)).toBe(400)
      expect(response.body.error.code).toBe('VALIDATION_ERROR')
    }
    expect(await testClient.inventoryUnit.count()).toBe(before)

    // Duplicate unit code is a conflict.
    const duplicate = await request(app)
      .post(inventoryUrl(bank.id))
      .set(auth(token))
      .send(addPayload({ unitCode: 'CUSTOM-0001' }))
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.error.code).toBe('CONFLICT')

    // Screening workflow: only quarantined units can change screening.
    await request(app).post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/screening`)).set(auth(token)).send({ screeningStatus: 'FAILED' }).expect(409)
    const failed = await request(app)
      .post(inventoryUrl(bank.id, `/units/${unitId}/screening`))
      .set(auth(token))
      .send({ screeningStatus: 'FAILED', note: 'Synthetic screening failure' })
      .expect(200)
    expect(failed.body.unit).toMatchObject({ status: 'QUARANTINED', screeningStatus: 'FAILED' })
    const released = await request(app)
      .post(inventoryUrl(bank.id, `/units/${unitId}/screening`))
      .set(auth(token))
      .send({ screeningStatus: 'PASSED' })
      .expect(200)
    expect(released.body.unit).toMatchObject({ status: 'AVAILABLE', screeningStatus: 'PASSED' })
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/screening`)).set(auth(token)).send({ screeningStatus: 'PASSED' }).expect(409)
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/screening`)).set(auth(token)).send({ screeningStatus: 'MAYBE' }).expect(400)

    // Quarantine and discard transitions.
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/discard`)).set(auth(token)).send({ reason: 'Synthetic discard' }).expect(409)
    const quarantinedAgain = await request(app)
      .post(inventoryUrl(bank.id, `/units/${unitId}/quarantine`))
      .set(auth(token))
      .send({ reason: 'Synthetic bag leak' })
      .expect(200)
    expect(quarantinedAgain.body.unit).toMatchObject({ status: 'QUARANTINED' })
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/quarantine`)).set(auth(token)).send({ reason: 'Again' }).expect(409)
    const discarded = await request(app)
      .post(inventoryUrl(bank.id, `/units/${unitId}/discard`))
      .set(auth(token))
      .send({ reason: 'Synthetic leak confirmed' })
      .expect(200)
    expect(discarded.body.unit).toMatchObject({ status: 'DISCARDED' })
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/quarantine`)).set(auth(token)).send({ reason: 'Too late' }).expect(409)
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/discard`)).set(auth(token)).send({ reason: 'Too late' }).expect(409)

    // Adjustment: allowed only on available or quarantined units, requires a reason.
    const adjusted = await request(app)
      .post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/adjust`))
      .set(auth(token))
      .send({ expiryDate: dateOffset(20), storageLocation: 'Fridge C', reason: 'Synthetic label correction' })
      .expect(200)
    expect(adjusted.body.unit).toMatchObject({ status: 'AVAILABLE', expiryDate: dateOffset(20), storageLocation: 'Fridge C' })
    const adjustAudit = await testClient.auditLog.findFirstOrThrow({ where: { action: 'INVENTORY_UNIT_ADJUSTED', entityId: cleared.body.unit.id } })
    expect(adjustAudit.metadata).toMatchObject({
      reason: 'Synthetic label correction',
      changes: {
        expiryDate: { from: dateOffset(15), to: dateOffset(20) },
        storageLocation: { from: 'Fridge B', to: 'Fridge C' },
      },
    })
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/adjust`))
      .set(auth(token))
      .send({ expiryDate: dateOffset(-1), reason: 'Past date' })
      .expect(400)
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/adjust`))
      .set(auth(token))
      .send({ expiryDate: dateOffset(25) })
      .expect(400)
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/adjust`))
      .set(auth(token))
      .send({ storageLocation: 'Fridge C', reason: 'No actual change' })
      .expect(409)

    // Reserved units cannot be adjusted.
    await request(app).post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/reserve`)).set(auth(token)).send({}).expect(201)
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${cleared.body.unit.id}/adjust`))
      .set(auth(token))
      .send({ storageLocation: 'Fridge D', reason: 'Reserved' })
      .expect(409)

    // Audit rows exist for each action and carry no patient information.
    const actions = (await testClient.auditLog.findMany({ where: { entityType: 'InventoryUnit' } })).map(entry => entry.action)
    expect(actions).toEqual(expect.arrayContaining([
      'INVENTORY_UNIT_ADDED', 'INVENTORY_SCREENING_UPDATED', 'INVENTORY_UNIT_QUARANTINED',
      'INVENTORY_UNIT_DISCARDED', 'INVENTORY_UNIT_ADJUSTED',
    ]))
    expect(actions.filter(action => action === 'INVENTORY_UNIT_ADDED')).toHaveLength(2)
    expect(JSON.stringify(await testClient.auditLog.findMany())).not.toContain('Synthetic Patient')
  })
})

describe('inventory reservations', () => {
  it('reserves, releases and fulfils units and rejects invalid reservation requests', async () => {
    const { bank, user, token } = await setupBank()
    const added = await request(app).post(inventoryUrl(bank.id)).set(auth(token)).send(addPayload()).expect(201)
    const unitId = added.body.unit.id as string

    const reserved = await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/reserve`)).set(auth(token)).send({ notes: 'Synthetic hold' }).expect(201)
    expect(reserved.body.reservation).toMatchObject({
      inventoryUnitId: unitId,
      status: 'ACTIVE',
      bloodBankId: bank.id,
      reservedById: user.id,
      requestId: null,
      notes: 'Synthetic hold',
    })
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unitId } })).status).toBe('RESERVED')
    expect(await testClient.auditLog.count({ where: { action: 'INVENTORY_RESERVED', entityId: reserved.body.reservation.id } })).toBe(1)

    // A reserved unit cannot be reserved again, released twice or reserved directly by another path.
    await request(app).post(inventoryUrl(bank.id, `/units/${unitId}/reserve`)).set(auth(token)).send({}).expect(409)

    const released = await request(app)
      .post(inventoryUrl(bank.id, `/reservations/${reserved.body.reservation.id}/release`))
      .set(auth(token))
      .send({})
      .expect(200)
    expect(released.body.reservation.status).toBe('RELEASED')
    expect(released.body.reservation.releasedAt).toBeTruthy()
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unitId } })).status).toBe('AVAILABLE')
    await request(app).post(inventoryUrl(bank.id, `/reservations/${reserved.body.reservation.id}/release`)).set(auth(token)).send({}).expect(409)
    await request(app).post(inventoryUrl(bank.id, `/reservations/${reserved.body.reservation.id}/fulfill`)).set(auth(token)).send({}).expect(409)
    expect(await testClient.auditLog.count({ where: { action: 'INVENTORY_RESERVATION_RELEASED' } })).toBe(1)

    // Reservation linked to a request stores the request id and can be fulfilled (ISSUED).
    const patient = await createUser(testClient, { email: `patient${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const requestRow = await testClient.bloodRequest.create({
      data: {
        code: `REQ-${uniq()}`,
        type: 'SOS',
        priority: 'URGENT',
        bloodGroup: 'O_NEG',
        component: 'PACKED_RBC',
        unitsRequired: 1,
        patientName: 'Synthetic Patient',
        requestedById: patient.id,
        state: 'Maharashtra',
        district: 'Nagpur',
      },
    })
    const forRequest = await request(app)
      .post(inventoryUrl(bank.id, `/units/${unitId}/reserve`))
      .set(auth(token))
      .send({ requestId: requestRow.id })
      .expect(201)
    expect(forRequest.body.reservation.requestId).toBe(requestRow.id)
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unitId } })).reservedForRequestId).toBe(requestRow.id)
    const fulfilled = await request(app)
      .post(inventoryUrl(bank.id, `/reservations/${forRequest.body.reservation.id}/fulfill`))
      .set(auth(token))
      .send({})
      .expect(200)
    expect(fulfilled.body.reservation.status).toBe('FULFILLED')
    expect(fulfilled.body.reservation.fulfilledAt).toBeTruthy()
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: unitId } })).status).toBe('ISSUED')
    expect(await testClient.auditLog.count({ where: { action: 'INVENTORY_RESERVATION_FULFILLED' } })).toBe(1)

    // Invalid reservation inputs and states.
    const available2 = await createUnitRow(testClient, bank.id)
    const reserved2 = await request(app).post(inventoryUrl(bank.id, `/units/${available2.id}/reserve`)).set(auth(token)).send({}).expect(201)
    await request(app).post(inventoryUrl(bank.id, `/units/${available2.id}/reserve`)).set(auth(token)).send({}).expect(409)
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${available2.id}/reserve`))
      .set(auth(token))
      .send({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .expect(409) // unit is already reserved, state error takes precedence
    const available3 = await createUnitRow(testClient, bank.id)
    const past = await request(app)
      .post(inventoryUrl(bank.id, `/units/${available3.id}/reserve`))
      .set(auth(token))
      .send({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
    expect(past.status).toBe(400)
    const tooFar = await request(app)
      .post(inventoryUrl(bank.id, `/units/${available3.id}/reserve`))
      .set(auth(token))
      .send({ expiresAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString() })
    expect(tooFar.status).toBe(400)
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${available3.id}/reserve`))
      .set(auth(token))
      .send({ requestId: '01900000-0000-7000-8000-999999999999' })
      .expect(400)
    const closedRequest = await testClient.bloodRequest.create({
      data: {
        code: `REQ-${uniq()}`,
        status: 'CANCELLED',
        bloodGroup: 'O_NEG',
        component: 'PACKED_RBC',
        unitsRequired: 1,
        patientName: 'Synthetic Patient',
        requestedById: patient.id,
        state: 'Maharashtra',
        district: 'Nagpur',
      },
    })
    await request(app)
      .post(inventoryUrl(bank.id, `/units/${available3.id}/reserve`))
      .set(auth(token))
      .send({ requestId: closedRequest.id })
      .expect(400)
    await request(app).post(inventoryUrl(bank.id, `/units/${available3.id}/reserve`)).set(auth(token)).send({ expiresAt: 'not-a-date' }).expect(400)

    const quarantinedUnit = await createUnitRow(testClient, bank.id, { status: 'QUARANTINED', screeningStatus: 'PENDING' })
    await request(app).post(inventoryUrl(bank.id, `/units/${quarantinedUnit.id}/reserve`)).set(auth(token)).send({}).expect(409)

    // A stale AVAILABLE unit past expiry is swept to EXPIRED and cannot be reserved.
    const staleExpired = await createUnitRow(testClient, bank.id, {
      status: 'AVAILABLE',
      screeningStatus: 'PASSED',
      expiryDate: addDays(dateOnly(new Date()), -1),
      collectionDate: addDays(dateOnly(new Date()), -20),
    })
    const expiredReserve = await request(app).post(inventoryUrl(bank.id, `/units/${staleExpired.id}/reserve`)).set(auth(token)).send({})
    expect(expiredReserve.status).toBe(409)
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: staleExpired.id } })).status).toBe('EXPIRED')
    expect(await testClient.auditLog.count({ where: { action: 'INVENTORY_EXPIRED', entityId: bank.id } })).toBeGreaterThan(0)

    // Reservations list scope and filters.
    const activeList = await request(app).get(inventoryUrl(bank.id, '/reservations?status=ACTIVE')).set(auth(token)).expect(200)
    expect(activeList.body.items.map((item: { id: string }) => item.id)).toContain(reserved2.body.reservation.id)
    await request(app).get(inventoryUrl(bank.id, '/reservations?status=BOGUS')).set(auth(token)).expect(400)

    // Reservation on an expired unit that was reserved before expiry gets closed by the sweep.
    const soonExpired = await createUnitRow(testClient, bank.id, {
      status: 'RESERVED',
      screeningStatus: 'PASSED',
      expiryDate: addDays(dateOnly(new Date()), -2),
      collectionDate: addDays(dateOnly(new Date()), -20),
    })
    const soonReservation = await testClient.reservation.create({
      data: {
        inventoryUnitId: soonExpired.id,
        bloodBankId: bank.id,
        reservedById: user.id,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })
    const releaseExpired = await request(app)
      .post(inventoryUrl(bank.id, `/reservations/${soonReservation.id}/release`))
      .set(auth(token))
      .send({})
    expect(releaseExpired.status).toBe(409)
    expect((await testClient.reservation.findUniqueOrThrow({ where: { id: soonReservation.id } })).status).toBe('EXPIRED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: soonExpired.id } })).status).toBe('EXPIRED')
  })

  it('keeps stock consistent under concurrent reservations of the same units', async () => {
    const { bank, token } = await setupBank()
    const units = await Promise.all(Array.from({ length: 5 }, () => createUnitRow(testClient, bank.id)))
    const attempts = units.flatMap(unit => [0, 1].map(() =>
      request(app).post(inventoryUrl(bank.id, `/units/${unit.id}/reserve`)).set(auth(token)).send({}),
    ))
    const responses = await Promise.all(attempts)
    const statuses = responses.map(response => response.status).sort((a, b) => a - b)
    expect(statuses).toEqual([201, 201, 201, 201, 201, 409, 409, 409, 409, 409])

    const reservedUnits = await testClient.inventoryUnit.findMany({ where: { bloodBankId: bank.id, status: 'RESERVED' } })
    expect(reservedUnits).toHaveLength(5)
    const activeReservations = await testClient.reservation.findMany({ where: { bloodBankId: bank.id, status: 'ACTIVE' } })
    expect(activeReservations).toHaveLength(5)
    expect(new Set(activeReservations.map(item => item.inventoryUnitId)).size).toBe(5)
    expect(await testClient.inventoryUnit.count({ where: { bloodBankId: bank.id, status: 'AVAILABLE' } })).toBe(0)

    const summary = await request(app).get(inventoryUrl(bank.id, '/summary')).set(auth(token)).expect(200)
    expect(summary.body.totals).toMatchObject({ units: 5, available: 0, reserved: 5, quarantined: 0, expired: 0, other: 0 })
  })
})

describe('expiry sweep, alerts, summary and dashboard', () => {
  it('tracks available, reserved, quarantined and expired stock, low-stock and near-expiry alerts', async () => {
    const { bank, token } = await setupBank()
    const today = dateOnly(new Date())
    const availableSoon1 = await createUnitRow(testClient, bank.id, { unitCode: 'SOON-2', bloodGroup: 'O_NEG', component: 'PACKED_RBC', expiryDate: addDays(today, 2), storageLocation: 'Fridge A' })
    const availableSoon2 = await createUnitRow(testClient, bank.id, { unitCode: 'SOON-1', bloodGroup: 'A_POS', component: 'PACKED_RBC', expiryDate: addDays(today, 1), storageLocation: 'Fridge A' })
    const quarantineExpired = await createUnitRow(testClient, bank.id, { unitCode: 'QUAR-EXP', component: 'PACKED_RBC', status: 'QUARANTINED', screeningStatus: 'PENDING', expiryDate: addDays(today, -1) })
    const reservedExpired = await createUnitRow(testClient, bank.id, { unitCode: 'RES-EXP', component: 'PACKED_RBC', status: 'RESERVED', screeningStatus: 'PASSED', expiryDate: addDays(today, -2) })
    const staleAvailable = await createUnitRow(testClient, bank.id, { unitCode: 'STALE-EXP', component: 'WHOLE_BLOOD', status: 'AVAILABLE', screeningStatus: 'PASSED', expiryDate: addDays(today, -1) })
    const longLife = await createUnitRow(testClient, bank.id, { unitCode: 'LONG-PLASMA', component: 'PLASMA', bloodGroup: 'O_POS', expiryDate: addDays(today, 200) })
    // Reserved unit that expires today stays RESERVED until tomorrow.
    const reservedToday = await createUnitRow(testClient, bank.id, { unitCode: 'RES-TODAY', component: 'PLATELETS', bloodGroup: 'O_NEG', status: 'RESERVED', screeningStatus: 'PASSED', expiryDate: today })
    const reservation = await testClient.reservation.create({
      data: {
        inventoryUnitId: reservedToday.id,
        bloodBankId: bank.id,
        reservedById: (await testClient.bloodBankStaff.findFirstOrThrow({ where: { bloodBankId: bank.id } })).userId,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })
    const expiredReservation = await testClient.reservation.create({
      data: {
        inventoryUnitId: reservedExpired.id,
        bloodBankId: bank.id,
        reservedById: reservation.reservedById,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })

    const dashboard = await request(app).get(`/api/v1/blood-banks/${bank.id}/dashboard`).set(auth(token)).expect(200)
    expect(dashboard.body.bloodBank).toMatchObject({ id: bank.id, name: bank.name, licenseNumber: bank.licenseNumber })
    expect(dashboard.body.inventory.summary.totals).toEqual({ units: 7, available: 3, reserved: 1, quarantined: 0, expired: 3, other: 0 })
    expect(dashboard.body.reservations).toEqual({ active: 1 })
    expect(dashboard.body.transfers).toEqual({ outgoingOpen: 0, incomingOpen: 0 })

    // Sweep marked stale stock and its reservation as expired.
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: quarantineExpired.id } })).status).toBe('EXPIRED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: reservedExpired.id } })).status).toBe('EXPIRED')
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: staleAvailable.id } })).status).toBe('EXPIRED')
    expect((await testClient.reservation.findUniqueOrThrow({ where: { id: expiredReservation.id } })).status).toBe('EXPIRED')
    expect((await testClient.reservation.findUniqueOrThrow({ where: { id: reservation.id } })).status).toBe('ACTIVE')

    // Low-stock alerts are based on AVAILABLE, screened, unexpired units only.
    const lowStock = dashboard.body.inventory.alerts.lowStock as Array<{ component: string; availableUnits: number; threshold: number; shortfall: number }>
    expect(lowStock.find(item => item.component === 'PACKED_RBC')).toEqual({ component: 'PACKED_RBC', availableUnits: 2, threshold: 8, shortfall: 6 })
    expect(lowStock.find(item => item.component === 'PLASMA')).toEqual({ component: 'PLASMA', availableUnits: 1, threshold: 5, shortfall: 4 })
    expect(lowStock.find(item => item.component === 'PLATELETS')).toEqual({ component: 'PLATELETS', availableUnits: 0, threshold: 4, shortfall: 4 })
    expect(lowStock).toHaveLength(5)
    expect(dashboard.body.inventory.summary.thresholds.PACKED_RBC).toBe(8)

    // Near-expiry lists only live units in the window, sorted by expiry date.
    const nearExpiry = dashboard.body.inventory.alerts.nearExpiry as Array<{ unitCode: string; component: string; daysLeft: number; status: string; expiryDate: string }>
    expect(nearExpiry.map(item => item.unitCode)).toEqual(['RES-TODAY', 'SOON-1', 'SOON-2'])
    expect(nearExpiry[0]).toMatchObject({ component: 'PLATELETS', daysLeft: 0, status: 'RESERVED', expiryDate: dateOnly(today).toISOString().slice(0, 10) })
    expect(nearExpiry[2]).toMatchObject({ component: 'PACKED_RBC', daysLeft: 2, status: 'AVAILABLE' })

    const alerts = await request(app).get(inventoryUrl(bank.id, '/alerts?withinDays=1')).set(auth(token)).expect(200)
    expect(alerts.body.withinDays).toBe(1)
    expect(alerts.body.nearExpiry.map((item: { unitCode: string }) => item.unitCode)).toEqual(['RES-TODAY', 'SOON-1'])
    expect(alerts.body.lowStock).toHaveLength(5)
    await request(app).get(inventoryUrl(bank.id, '/alerts?withinDays=0')).set(auth(token)).expect(400)

    // Summary and inventory filters.
    const summary = await request(app).get(inventoryUrl(bank.id, '/summary')).set(auth(token)).expect(200)
    expect(summary.body.totals).toEqual({ units: 7, available: 3, reserved: 1, quarantined: 0, expired: 3, other: 0 })
    expect(summary.body.items.find((row: { component: string; bloodGroup: string }) => row.component === 'PACKED_RBC' && row.bloodGroup === 'O_NEG')).toMatchObject({
      available: 1, reserved: 0, quarantined: 0, expired: 2, total: 3,
    })
    const reservedOnly = await request(app).get(inventoryUrl(bank.id, '?state=RESERVED')).set(auth(token)).expect(200)
    expect(reservedOnly.body.items.map((item: { unitCode: string }) => item.unitCode)).toEqual(['RES-TODAY'])
    const expiredOnly = await request(app).get(inventoryUrl(bank.id, '?state=EXPIRED')).set(auth(token)).expect(200)
    expect(expiredOnly.body.items).toHaveLength(3)
    const plasmaOnly = await request(app).get(inventoryUrl(bank.id, '?component=PLASMA')).set(auth(token)).expect(200)
    expect(plasmaOnly.body.items.map((item: { unitCode: string }) => item.unitCode)).toEqual(['LONG-PLASMA'])
    const expiring = await request(app).get(inventoryUrl(bank.id, '?expiringWithinDays=2')).set(auth(token)).expect(200)
    expect(expiring.body.items.map((item: { unitCode: string }) => item.unitCode).sort()).toEqual(['RES-TODAY', 'SOON-1', 'SOON-2'])
    await request(app).get(inventoryUrl(bank.id, '?state=UNKNOWN_STATE')).set(auth(token)).expect(400)

    // Unit detail and cursor pagination boundaries.
    const detail = await request(app).get(inventoryUrl(bank.id, `/units/${longLife.id}`)).set(auth(token)).expect(200)
    expect(detail.body.unit).toMatchObject({ id: longLife.id, unitCode: 'LONG-PLASMA', status: 'AVAILABLE' })
    await request(app).get(inventoryUrl(bank.id, '/units/not-a-uuid')).set(auth(token)).expect(400)
    await request(app).get(inventoryUrl(bank.id, '/units/01900000-0000-7000-8000-999999999999')).set(auth(token)).expect(404)
    const page1 = await request(app).get(inventoryUrl(bank.id, '?limit=3')).set(auth(token)).expect(200)
    expect(page1.body.items).toHaveLength(3)
    expect(page1.body.nextCursor).toBeTruthy()
    const page2 = await request(app).get(inventoryUrl(bank.id, `?limit=3&cursor=${page1.body.nextCursor}`)).set(auth(token)).expect(200)
    expect(page2.body.items).toHaveLength(3)
    expect(new Set([...page1.body.items, ...page2.body.items].map((item: { id: string }) => item.id)).size).toBe(6)

    // Explicit expiry sweep handles stock that becomes overdue after the last read.
    const lateExpired = await createUnitRow(testClient, bank.id, {
      unitCode: 'LATE-EXP', component: 'PACKED_RBC', status: 'AVAILABLE', screeningStatus: 'PASSED',
      expiryDate: addDays(today, -3), collectionDate: addDays(today, -30),
    })
    const swept = await request(app).post(inventoryUrl(bank.id, '/expire')).set(auth(token)).send({}).expect(200)
    expect(swept.body).toMatchObject({ expiredUnits: 1, expiredUnitCodes: ['LATE-EXP'] })
    expect((await testClient.inventoryUnit.findUniqueOrThrow({ where: { id: lateExpired.id } })).status).toBe('EXPIRED')
    const secondSweep = await request(app).post(inventoryUrl(bank.id, '/expire')).set(auth(token)).send({}).expect(200)
    expect(secondSweep.body.expiredUnits).toBe(0)

    const expiryAudit = await testClient.auditLog.findFirstOrThrow({ where: { action: 'INVENTORY_EXPIRED', entityId: bank.id } })
    expect(expiryAudit.metadata).toMatchObject({ expiredUnits: 3, expiredReservations: 1 })
    // The dashboard sweep left the original expired fixtures available for inspection.
    expect(availableSoon1.id).toBeTruthy()
    expect(availableSoon2.id).toBeTruthy()
  })
})

describe('inventory authorization and organization isolation', () => {
  it('blocks unauthorized roles and other organizations from inventory and dashboard data', async () => {
    const { bank: bankA, token: tokenA } = await setupBank()
    const { bank: bankB, token: tokenB } = await setupBank()
    const unitA = await createUnitRow(testClient, bankA.id, { unitCode: 'BANK-A-UNIT' })
    const unitB = await createUnitRow(testClient, bankB.id, { unitCode: 'BANK-B-UNIT' })

    const patient = await createUser(testClient, { email: `invpatient${uniq()}@example.com`, role: 'PATIENT', passwordHash: PASSWORD_HASH })
    const patientToken = await login(app, patient.email, PASSWORD)
    const donor = await createUser(testClient, { email: `invdonor${uniq()}@example.com`, role: 'DONOR', passwordHash: PASSWORD_HASH })
    const donorToken = await login(app, donor.email, PASSWORD)
    const hospitalStaff = await createUser(testClient, { email: `invhosp${uniq()}@example.com`, role: 'HOSPITAL_ADMIN', passwordHash: PASSWORD_HASH })
    const hospitalStaffToken = await login(app, hospitalStaff.email, PASSWORD)
    const admin = await createUser(testClient, { email: `invadmin${uniq()}@example.com`, role: 'ADMIN', passwordHash: PASSWORD_HASH })
    const adminToken = await login(app, admin.email, PASSWORD)

    // Authentication is required.
    await request(app).get(inventoryUrl(bankA.id)).expect(401)
    await request(app).post(inventoryUrl(bankA.id)).send(addPayload()).expect(401)

    // Roles without inventory permissions.
    for (const token of [patientToken, donorToken, hospitalStaffToken]) {
      await request(app).get(inventoryUrl(bankA.id)).set(auth(token)).expect(403)
      await request(app).get(inventoryUrl(bankA.id, '/summary')).set(auth(token)).expect(403)
      await request(app).get(inventoryUrl(bankA.id, '/alerts')).set(auth(token)).expect(403)
      await request(app).get(`/api/v1/blood-banks/${bankA.id}/dashboard`).set(auth(token)).expect(403)
      await request(app).get(inventoryUrl(bankA.id, '/reservations')).set(auth(token)).expect(403)
    }
    // Hospital roles hold inventory.read but are not staff of the blood bank (organization isolation).
    await request(app).post(inventoryUrl(bankA.id)).set(auth(hospitalStaffToken)).send(addPayload()).expect(403)
    await request(app).get(inventoryUrl(bankA.id)).set(auth(hospitalStaffToken)).expect(403)
    // Patients and donors lack inventory.manage.
    await request(app).post(inventoryUrl(bankA.id, `/units/${unitA.id}/reserve`)).set(auth(patientToken)).send({}).expect(403)
    await request(app).post(inventoryUrl(bankA.id, `/units/${unitA.id}/reserve`)).set(auth(hospitalStaffToken)).send({}).expect(403)

    // Bank B staff cannot read or change bank A inventory through any route.
    await request(app).get(inventoryUrl(bankA.id)).set(auth(tokenB)).expect(403)
    await request(app).post(inventoryUrl(bankA.id)).set(auth(tokenB)).send(addPayload()).expect(403)
    await request(app).get(`/api/v1/blood-banks/${bankA.id}/dashboard`).set(auth(tokenB)).expect(403)
    await request(app).get(inventoryUrl(bankA.id, `/units/${unitA.id}`)).set(auth(tokenB)).expect(403)
    await request(app).post(inventoryUrl(bankA.id, `/units/${unitA.id}/reserve`)).set(auth(tokenB)).send({}).expect(403)
    await request(app).post(inventoryUrl(bankA.id, `/units/${unitA.id}/quarantine`)).set(auth(tokenB)).send({ reason: 'Cross org' }).expect(403)
    await request(app).post(inventoryUrl(bankA.id, '/expire')).set(auth(tokenB)).send({}).expect(403)
    await request(app).get(`/api/v1/blood-banks/${bankA.id}/staff`).set(auth(tokenB)).expect(403)
    await request(app).patch(`/api/v1/blood-banks/${bankA.id}`).set(auth(tokenB)).send({ phone: '+919876543200' }).expect(403)

    // Using the wrong bank path for a unit does not reveal the unit.
    await request(app).get(inventoryUrl(bankB.id, `/units/${unitA.id}`)).set(auth(tokenB)).expect(404)
    await request(app).post(inventoryUrl(bankB.id, `/units/${unitA.id}/reserve`)).set(auth(tokenB)).send({}).expect(404)
    const foreignReservation = await testClient.reservation.create({
      data: {
        inventoryUnitId: unitB.id,
        bloodBankId: bankB.id,
        reservedById: patient.id,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })
    await request(app).post(inventoryUrl(bankA.id, `/reservations/${foreignReservation.id}/release`)).set(auth(tokenA)).send({}).expect(404)
    await request(app).post(inventoryUrl(bankA.id, `/reservations/${foreignReservation.id}/release`)).set(auth(tokenB)).send({}).expect(403)
    // Unknown bank id.
    await request(app).get(inventoryUrl('01900000-0000-7000-8000-999999999999')).set(auth(tokenA)).expect(404)

    // Own bank works, and platform admin oversight can read inventory.
    const own = await request(app).get(inventoryUrl(bankA.id)).set(auth(tokenA)).expect(200)
    expect(own.body.items.map((item: { unitCode: string }) => item.unitCode)).toEqual(['BANK-A-UNIT'])
    const ownText = JSON.stringify(own.body)
    expect(ownText).not.toContain(bankA.licenseNumber)
    expect(ownText).not.toContain('BANK-B-UNIT')
    const adminView = await request(app).get(inventoryUrl(bankA.id)).set(auth(adminToken)).expect(200)
    expect(adminView.body.items).toHaveLength(1)
    await request(app).get(`/api/v1/blood-banks/${bankA.id}/dashboard`).set(auth(adminToken)).expect(200)
    expect(unitA.bloodBankId).toBe(bankA.id)
  })
})
