import type { PrismaClient } from '../src/generated/prisma/client.ts'

// Deterministic in-memory fake Prisma client for DB-free Predictive Intelligence tests.
// It stores synthetic rows only and records every create call so tests can prove
// that forecasts never write operational tables.

export const AN_IDS = {
  admin: '01910000-0000-7000-8000-000000000001',
  hospitalAUser: '01910000-0000-7000-8000-000000000011',
  hospitalBUser: '01910000-0000-7000-8000-000000000012',
  hospitalCUser: '01910000-0000-7000-8000-000000000013',
  bankAUser: '01910000-0000-7000-8000-000000000021',
  bankBUser: '01910000-0000-7000-8000-000000000022',
  bankEmptyUser: '01910000-0000-7000-8000-000000000023',
  noLinkUser: '01910000-0000-7000-8000-000000000031',
  patient: '01910000-0000-7000-8000-000000000041',
  donor: '01910000-0000-7000-8000-000000000042',
  hospitalA: '01910000-0000-7000-8000-000000001001',
  hospitalB: '01910000-0000-7000-8000-000000001002',
  hospitalC: '01910000-0000-7000-8000-000000001003',
  bankA: '01910000-0000-7000-8000-000000002001',
  bankB: '01910000-0000-7000-8000-000000002002',
  bankEmpty: '01910000-0000-7000-8000-000000002003',
  requestA1: '01910000-0000-7000-8000-000000003001',
  requestB1: '01910000-0000-7000-8000-000000003101',
  donorA: '01910000-0000-7000-8000-000000004001',
  donorB: '01910000-0000-7000-8000-000000004002',
} as const

export const FIXED_NOW = new Date('2026-12-25T12:00:00.000Z')
const TODAY_START = new Date('2026-12-25T00:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

/** Complete UTC day inside the 28-day history window. n=1 is yesterday. */
export function dayOffset(n: number, hour = 12): Date {
  return new Date(TODAY_START.getTime() - n * DAY + hour * 60 * 60 * 1000)
}

export function expiryInDays(days: number): Date {
  return new Date(TODAY_START.getTime() + days * DAY)
}

type Row = Record<string, any>

export interface AnalyticsFakeSeed {
  hospitals?: Row[]
  bloodBanks?: Row[]
  hospitalStaff?: Row[]
  bloodBankStaff?: Row[]
  bloodComponents?: Row[]
  bloodRequests?: Row[]
  inventoryUnits?: Row[]
  reservations?: Row[]
  donorMatches?: Row[]
  donorResponses?: Row[]
  donationRecords?: Row[]
  predictions?: Row[]
  auditLogs?: Row[]
}

export interface FakeAnalyticsClient {
  client: PrismaClient
  db: Required<AnalyticsFakeSeed>
  writes: Array<{ table: string; op: 'create' }>
}

function toComparable(value: unknown): number | string | boolean | null {
  if (value instanceof Date) return value.getTime()
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value
  return String(value)
}

function matchesCondition(value: unknown, expected: unknown): boolean {
  if (expected === undefined) return true
  if (expected === null) return value === null || value === undefined
  if (expected instanceof Date) return toComparable(value) === expected.getTime()
  if (typeof expected === 'object' && expected !== null && !Array.isArray(expected)) {
    const cond = expected as Row
    if ('in' in cond) return Array.isArray(cond.in) && cond.in.some((item: unknown) => matchesCondition(value, item))
    if ('notIn' in cond) return Array.isArray(cond.notIn) && !cond.notIn.some((item: unknown) => matchesCondition(value, item))
    if ('not' in cond) return !matchesCondition(value, cond.not)
    let ok = true
    if ('gte' in cond) ok = ok && (toComparable(value) as number) >= (toComparable(cond.gte) as number)
    if ('gt' in cond) ok = ok && (toComparable(value) as number) > (toComparable(cond.gt) as number)
    if ('lt' in cond) ok = ok && (toComparable(value) as number) < (toComparable(cond.lt) as number)
    if ('lte' in cond) ok = ok && (toComparable(value) as number) <= (toComparable(cond.lte) as number)
    if ('equals' in cond) ok = ok && matchesCondition(value, cond.equals)
    return ok
  }
  return toComparable(value) === toComparable(expected)
}

function matchesWhere(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  for (const [key, expected] of Object.entries(where)) {
    if (expected === undefined) continue
    if (key === 'OR') {
      if (!Array.isArray(expected)) return false
      if (!expected.some(condition => matchesWhere(row, condition as Row))) return false
      continue
    }
    if (key === 'AND') {
      if (!Array.isArray(expected)) return false
      if (!expected.every(condition => matchesWhere(row, condition as Row))) return false
      continue
    }
    if (key === 'NOT') {
      if (Array.isArray(expected)) {
        if (expected.some(condition => matchesWhere(row, condition as Row))) return false
      } else if (matchesWhere(row, expected as Row)) {
        return false
      }
      continue
    }
    if (!matchesCondition(row[key], expected)) return false
  }
  return true
}

function sortRows(rows: Row[], orderBy: unknown): Row[] {
  if (!orderBy) return rows
  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy]
  return [...rows].sort((left, right) => {
    for (const clause of clauses) {
      if (!clause || typeof clause !== 'object') continue
      for (const [field, direction] of Object.entries(clause as Record<string, unknown>)) {
        const leftValue = toComparable(left[field])
        const rightValue = toComparable(right[field])
        if (leftValue === rightValue) continue
        if (leftValue === null) return 1
        if (rightValue === null) return -1
        const order = leftValue < rightValue ? -1 : 1
        return direction === 'desc' ? -order : order
      }
    }
    return 0
  })
}

let idCounter = 0

function nextId(prefix: string): string {
  idCounter += 1
  const hexPrefix = prefix === 'p' ? '1' : prefix === 'a' ? '2' : '3'
  return `01910000-0000-7000-9000-${hexPrefix}${idCounter.toString().padStart(11, '0')}`
}

export function defaultAnalyticsSeed(): Required<AnalyticsFakeSeed> {
  const oldDate = new Date('2026-09-01T08:00:00.000Z')
  const components = [
    { id: 1, code: 'WHOLE_BLOOD', name: 'Whole Blood', shelfLifeDays: 35, isActive: true },
    { id: 2, code: 'PACKED_RBC', name: 'Packed Red Blood Cells', shelfLifeDays: 42, isActive: true },
    { id: 3, code: 'PLATELETS', name: 'Platelets', shelfLifeDays: 5, isActive: true },
    { id: 4, code: 'PLASMA', name: 'Plasma', shelfLifeDays: 365, isActive: true },
    { id: 5, code: 'CRYOPRECIPITATE', name: 'Cryoprecipitate', shelfLifeDays: 365, isActive: true },
  ]
  const hospitals = [
    { id: AN_IDS.hospitalA, name: 'Synthetic Hospital A', city: 'Nagpur', district: 'Nagpur', createdAt: oldDate, verificationStatus: 'VERIFIED' },
    { id: AN_IDS.hospitalB, name: 'Synthetic Hospital B', city: 'Pune', district: 'Pune', createdAt: oldDate, verificationStatus: 'VERIFIED' },
    { id: AN_IDS.hospitalC, name: 'Synthetic New Hospital C', city: 'Nashik', district: 'Nashik', createdAt: dayOffset(5), verificationStatus: 'VERIFIED' },
  ]
  const bloodBanks = [
    { id: AN_IDS.bankA, name: 'Synthetic Blood Bank A', city: 'Nagpur', district: 'Nagpur', createdAt: oldDate, hospitalId: AN_IDS.hospitalA, verificationStatus: 'VERIFIED' },
    { id: AN_IDS.bankB, name: 'Synthetic Blood Bank B', city: 'Pune', district: 'Pune', createdAt: oldDate, hospitalId: AN_IDS.hospitalB, verificationStatus: 'VERIFIED' },
    { id: AN_IDS.bankEmpty, name: 'Synthetic Empty Bank C', city: 'Nashik', district: 'Nashik', createdAt: oldDate, hospitalId: null, verificationStatus: 'VERIFIED' },
  ]
  const hospitalStaff = [
    { id: 'staff-ha', userId: AN_IDS.hospitalAUser, hospitalId: AN_IDS.hospitalA, isActive: true },
    { id: 'staff-hb', userId: AN_IDS.hospitalBUser, hospitalId: AN_IDS.hospitalB, isActive: true },
    { id: 'staff-hc', userId: AN_IDS.hospitalCUser, hospitalId: AN_IDS.hospitalC, isActive: true },
  ]
  const bloodBankStaff = [
    { id: 'staff-ba', userId: AN_IDS.bankAUser, bloodBankId: AN_IDS.bankA, isActive: true },
    { id: 'staff-bb', userId: AN_IDS.bankBUser, bloodBankId: AN_IDS.bankB, isActive: true },
    { id: 'staff-be', userId: AN_IDS.bankEmptyUser, bloodBankId: AN_IDS.bankEmpty, isActive: true },
  ]

  const bloodRequests: Row[] = []
  let requestSeq = 0
  const nextRequestId = () => `01910000-0000-7000-8000-000000003${(requestSeq += 1).toString().padStart(3, '0')}`
  const addRequest = (input: Row) => {
    bloodRequests.push({
      id: nextRequestId(),
      code: `SYN-REQ-${requestSeq}`,
      type: 'STANDARD',
      priority: 'NORMAL',
      status: 'SUBMITTED',
      bloodGroup: 'O_POS',
      component: 'PACKED_RBC',
      unitsRequired: 1,
      unitsFulfilled: 0,
      patientName: 'Synthetic Patient',
      isDuplicateSuspect: false,
      createdAt: dayOffset(1),
      ...input,
    })
  }

  // Hospital A: increasing demand (prior 7 days = 2 units/day; recent 7 days = 6 units/day for PACKED_RBC O_POS).
  for (let n = 8; n <= 14; n += 1) {
    addRequest({
      hospitalId: AN_IDS.hospitalA,
      requestedById: AN_IDS.patient,
      component: 'PACKED_RBC',
      bloodGroup: 'O_POS',
      unitsRequired: 2,
      unitsFulfilled: 2,
      status: 'FULFILLED',
      type: n % 2 === 0 ? 'SOS' : 'STANDARD',
      priority: n % 2 === 0 ? 'URGENT' : 'NORMAL',
      createdAt: dayOffset(n),
    })
  }
  for (let n = 1; n <= 7; n += 1) {
    for (let i = 0; i < 2; i += 1) {
      addRequest({
        hospitalId: AN_IDS.hospitalA,
        requestedById: AN_IDS.patient,
        component: 'PACKED_RBC',
        bloodGroup: 'O_POS',
        unitsRequired: 3,
        unitsFulfilled: 0,
        status: 'SUBMITTED',
        type: 'SOS',
        priority: 'URGENT',
        createdAt: dayOffset(n, 8 + i * 3),
      })
    }
  }
  // Hospital A: platelets demand only in recent days.
  for (let n = 3; n <= 7; n += 1) {
    addRequest({
      hospitalId: AN_IDS.hospitalA,
      requestedById: AN_IDS.patient,
      component: 'PLATELETS',
      bloodGroup: 'A_POS',
      unitsRequired: 1,
      unitsFulfilled: 1,
      status: 'FULFILLED',
      createdAt: dayOffset(n, 14),
    })
  }
  // Excluded rows: cancelled and duplicate-suspect requests must not affect forecasts.
  addRequest({
    hospitalId: AN_IDS.hospitalA,
    requestedById: AN_IDS.patient,
    component: 'PACKED_RBC',
    bloodGroup: 'O_POS',
    unitsRequired: 99,
    status: 'CANCELLED',
    createdAt: dayOffset(2),
  })
  addRequest({
    hospitalId: AN_IDS.hospitalA,
    requestedById: AN_IDS.patient,
    component: 'PACKED_RBC',
    bloodGroup: 'O_POS',
    unitsRequired: 99,
    status: 'SUBMITTED',
    isDuplicateSuspect: true,
    createdAt: dayOffset(2),
  })

  // Hospital B: stable low volume.
  for (let n = 1; n <= 14; n += 1) {
    addRequest({
      hospitalId: AN_IDS.hospitalB,
      requestedById: AN_IDS.patient,
      component: 'PACKED_RBC',
      bloodGroup: 'B_POS',
      unitsRequired: 1,
      unitsFulfilled: 1,
      status: 'FULFILLED',
      createdAt: dayOffset(n, 10),
    })
  }

  // Hospital C: only 5 days of history (insufficient).
  addRequest({
    hospitalId: AN_IDS.hospitalC,
    requestedById: AN_IDS.patient,
    component: 'PACKED_RBC',
    bloodGroup: 'A_POS',
    unitsRequired: 2,
    status: 'SUBMITTED',
    createdAt: dayOffset(2),
  })

  const inventoryUnits: Row[] = []
  let unitSeq = 0
  const addUnit = (input: Row) => {
    unitSeq += 1
    inventoryUnits.push({
      id: `01910000-0000-7000-8000-000000006${unitSeq.toString().padStart(3, '0')}`,
      unitCode: `SYN-UNIT-${unitSeq}`,
      bloodBankId: AN_IDS.bankA,
      componentId: 2,
      bloodGroup: 'O_POS',
      collectionDate: expiryInDays(-10),
      expiryDate: expiryInDays(30),
      status: 'AVAILABLE',
      screeningStatus: 'PASSED',
      createdAt: oldDate,
      ...input,
    })
    return inventoryUnits[inventoryUnits.length - 1]!
  }

  // Bank A: 4 regular usable units + 1 unit expiring in 2 days.
  addUnit({ expiryDate: expiryInDays(30) })
  addUnit({ expiryDate: expiryInDays(35) })
  addUnit({ expiryDate: expiryInDays(40) })
  addUnit({ expiryDate: expiryInDays(50) })
  addUnit({ expiryDate: expiryInDays(2) })
  // Issued units behind recent fulfilled reservations (usage history).
  const reservations: Row[] = []
  for (let n = 1; n <= 7; n += 1) {
    const issued = addUnit({ status: 'ISSUED', expiryDate: expiryInDays(20), createdAt: dayOffset(n + 1) })
    reservations.push({
      id: `01910000-0000-7000-8000-000000007${n.toString().padStart(3, '0')}`,
      inventoryUnitId: issued.id,
      requestId: null,
      bloodBankId: AN_IDS.bankA,
      reservedById: AN_IDS.bankAUser,
      status: 'FULFILLED',
      expiresAt: dayOffset(n - 1),
      createdAt: dayOffset(n + 1),
      fulfilledAt: dayOffset(n),
    })
  }
  // Bank A: platelets expiring in 5 days, no usage history.
  addUnit({ componentId: 3, bloodGroup: 'A_POS', expiryDate: expiryInDays(5), createdAt: oldDate })

  // Bank B: normal usable stock, no usage history.
  addUnit({ bloodBankId: AN_IDS.bankB, componentId: 2, bloodGroup: 'B_POS', expiryDate: expiryInDays(25), createdAt: oldDate })
  addUnit({ bloodBankId: AN_IDS.bankB, componentId: 2, bloodGroup: 'B_POS', expiryDate: expiryInDays(26), createdAt: oldDate })
  addUnit({ bloodBankId: AN_IDS.bankB, componentId: 2, bloodGroup: 'B_POS', expiryDate: expiryInDays(27), createdAt: oldDate })

  // Donor responses for Hospital A (older than 14 days so history is sufficient).
  const hospitalARequestIds = bloodRequests.filter(row => row.hospitalId === AN_IDS.hospitalA).slice(0, 12).map(row => row.id)
  const donorMatches: Row[] = []
  const donorResponses: Row[] = []
  const responseDays = [20, 18, 16, 13, 11, 9, 7, 5, 3, 1]
  responseDays.forEach((n, index) => {
    const matchId = `01910000-0000-7000-8000-000000005${(index + 1).toString().padStart(3, '0')}`
    donorMatches.push({
      id: matchId,
      requestId: hospitalARequestIds[index % hospitalARequestIds.length]!,
      donorId: index % 2 === 0 ? AN_IDS.donorA : AN_IDS.donorB,
      status: 'NOTIFIED',
      createdAt: dayOffset(n),
    })
    donorResponses.push({
      id: `01910000-0000-7000-8000-0000000058${index.toString().padStart(2, '0')}`,
      matchId,
      donorId: index % 2 === 0 ? AN_IDS.donorA : AN_IDS.donorB,
      response: index < 6 ? 'ACCEPT' : 'DECLINE',
      createdAt: dayOffset(n, 15),
    })
  })
  // Hospital B donor response (must not appear in Hospital A scope).
  const hospitalBRequestId = bloodRequests.find(row => row.hospitalId === AN_IDS.hospitalB)!.id
  donorMatches.push({ id: '01910000-0000-7000-8000-000000005999', requestId: hospitalBRequestId, donorId: AN_IDS.donorA, status: 'NOTIFIED', createdAt: dayOffset(4) })
  donorResponses.push({ id: '01910000-0000-7000-8000-000000005998', matchId: '01910000-0000-7000-8000-000000005999', donorId: AN_IDS.donorA, response: 'DECLINE', createdAt: dayOffset(4, 15) })

  const donationRecords = [
    { id: '01910000-0000-7000-8000-000000008001', donorId: AN_IDS.donorA, bloodBankId: AN_IDS.bankA, hospitalId: null, componentId: 2, bloodGroup: 'O_POS', units: 1, status: 'COMPLETED', donatedAt: dayOffset(10), createdAt: dayOffset(10) },
    { id: '01910000-0000-7000-8000-000000008002', donorId: AN_IDS.donorB, bloodBankId: AN_IDS.bankA, hospitalId: null, componentId: 2, bloodGroup: 'O_POS', units: 1, status: 'COMPLETED', donatedAt: dayOffset(5), createdAt: dayOffset(5) },
    { id: '01910000-0000-7000-8000-000000008003', donorId: AN_IDS.donorA, bloodBankId: null, hospitalId: AN_IDS.hospitalB, componentId: 2, bloodGroup: 'B_POS', units: 1, status: 'COMPLETED', donatedAt: dayOffset(3), createdAt: dayOffset(3) },
  ]

  return {
    hospitals,
    bloodBanks,
    hospitalStaff,
    bloodBankStaff,
    bloodComponents: components,
    bloodRequests,
    inventoryUnits,
    reservations,
    donorMatches,
    donorResponses,
    donationRecords,
    predictions: [],
    auditLogs: [],
  }
}

export function createFakeAnalyticsClient(seed: AnalyticsFakeSeed = defaultAnalyticsSeed()): FakeAnalyticsClient {
  const db: Required<AnalyticsFakeSeed> = {
    hospitals: [...(seed.hospitals ?? [])],
    bloodBanks: [...(seed.bloodBanks ?? [])],
    hospitalStaff: [...(seed.hospitalStaff ?? [])],
    bloodBankStaff: [...(seed.bloodBankStaff ?? [])],
    bloodComponents: [...(seed.bloodComponents ?? [])],
    bloodRequests: [...(seed.bloodRequests ?? [])],
    inventoryUnits: [...(seed.inventoryUnits ?? [])],
    reservations: [...(seed.reservations ?? [])],
    donorMatches: [...(seed.donorMatches ?? [])],
    donorResponses: [...(seed.donorResponses ?? [])],
    donationRecords: [...(seed.donationRecords ?? [])],
    predictions: [...(seed.predictions ?? [])],
    auditLogs: [...(seed.auditLogs ?? [])],
  }
  const writes: FakeAnalyticsClient['writes'] = []
  let clock = new Date(FIXED_NOW)

  const tables: Record<string, keyof typeof db> = {
    hospital: 'hospitals',
    bloodBank: 'bloodBanks',
    hospitalStaff: 'hospitalStaff',
    bloodBankStaff: 'bloodBankStaff',
    bloodComponent: 'bloodComponents',
    bloodRequest: 'bloodRequests',
    inventoryUnit: 'inventoryUnits',
    reservation: 'reservations',
    donorMatch: 'donorMatches',
    donorResponse: 'donorResponses',
    donationRecord: 'donationRecords',
    prediction: 'predictions',
    auditLog: 'auditLogs',
  }

  function delegate(table: string) {
    const key = tables[table]
    if (!key) throw new Error(`Fake analytics client has no table: ${table}`)
    const rows = db[key] as Row[]
    return {
      async findMany(args: Row = {}) {
        const filtered = rows.filter(row => matchesWhere(row, args.where))
        const sorted = sortRows(filtered, args.orderBy)
        const limited = typeof args.take === 'number' ? sorted.slice(0, args.take) : sorted
        return limited.map(row => ({ ...row }))
      },
      async findFirst(args: Row = {}) {
        const found = rows.find(row => matchesWhere(row, args.where))
        return found ? { ...found } : null
      },
      async findUnique(args: Row = {}) {
        const found = rows.find(row => matchesWhere(row, args.where))
        return found ? { ...found } : null
      },
      async create(args: Row = {}) {
        writes.push({ table, op: 'create' })
        const data = { ...(args.data as Row) }
        if (table === 'prediction') {
          const row = {
            id: nextId('p'),
            bloodGroup: null,
            componentId: null,
            shortageRisk: null,
            confidence: null,
            createdAt: new Date(clock),
            ...data,
          }
          rows.push(row)
          return { ...row }
        }
        if (table === 'auditLog') {
          const row = {
            id: nextId('a'),
            createdAt: new Date(clock),
            actorId: null,
            actorRole: null,
            entityId: null,
            metadata: null,
            ...data,
          }
          rows.push(row)
          return { id: row.id, action: row.action, createdAt: row.createdAt }
        }
        const row = { id: nextId(table.slice(0, 2)), createdAt: new Date(clock), ...data }
        rows.push(row)
        return { ...row }
      },
    }
  }

  const client = new Proxy(
    {
      setClock(value: Date) {
        clock = value
      },
    },
    {
      get(target, property: string) {
        if (property in target) return (target as Record<string, unknown>)[property]
        if (property in tables) return delegate(property)
        if (property === 'then') return undefined
        throw new Error(`Fake analytics client does not support prisma.${property}`)
      },
    },
  )

  return { client: client as unknown as PrismaClient, db, writes }
}
