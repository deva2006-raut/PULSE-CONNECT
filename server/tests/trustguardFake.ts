import type { PrismaClient } from '../src/generated/prisma/client.ts'

// Deterministic in-memory fake Prisma client for DB-free TrustGuard tests.
// It stores only synthetic test rows and records any side-effect calls.

export const TG_IDS = {
  admin: '01900000-0000-7000-8000-000000000001',
  manager: '01900000-0000-7000-8000-000000000002',
  userA: '01900000-0000-7000-8000-000000000101',
  userB: '01900000-0000-7000-8000-000000000102',
  userC: '01900000-0000-7000-8000-000000000103',
  requestA1: '01900000-0000-7000-8000-000000000201',
  requestA2: '01900000-0000-7000-8000-000000000202',
  requestA3: '01900000-0000-7000-8000-000000000203',
  donorA: '01900000-0000-7000-8000-000000000301',
  donorB: '01900000-0000-7000-8000-000000000302',
  bankA: '01900000-0000-7000-8000-000000000401',
  bankB: '01900000-0000-7000-8000-000000000402',
  matchA1: '01900000-0000-7000-8000-000000000501',
  matchA2: '01900000-0000-7000-8000-000000000502',
  matchA3: '01900000-0000-7000-8000-000000000503',
  flag1: '01900000-0000-7000-8000-000000000601',
  flag2: '01900000-0000-7000-8000-000000000602',
} as const

export const FIXED_NOW = new Date('2026-12-25T12:00:00.000Z')
export function minutesAgo(minutes: number, base: Date = FIXED_NOW): Date {
  return new Date(base.getTime() - minutes * 60 * 1000)
}

type Row = Record<string, any>

export interface FakeSeed {
  users?: Row[]
  refreshTokens?: Row[]
  bloodRequests?: Row[]
  donationRecords?: Row[]
  donorResponses?: Row[]
  donors?: Row[]
  auditLogs?: Row[]
  trustFlags?: Row[]
  /** Pre-built deterministic rules data sets (optional convenience). */
  includeDefaultRulesData?: boolean
}

function matchesWhere(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  for (const [key, expected] of Object.entries(where)) {
    if (expected === undefined) continue
    if (key === 'OR' && Array.isArray(expected)) {
      if (!expected.some(condition => matchesWhere(row, condition as Row))) return false
      continue
    }
    if (key === 'AND' && Array.isArray(expected)) {
      if (!expected.every(condition => matchesWhere(row, condition as Row))) return false
      continue
    }
    const value = row[key]
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      const cond = expected as Row
      if ('in' in cond && Array.isArray(cond.in) && !cond.in.includes(value)) return false
      if ('notIn' in cond && Array.isArray(cond.notIn) && cond.notIn.includes(value)) return false
      if ('gte' in cond) {
        const left = value instanceof Date ? value.getTime() : value
        const right = cond.gte instanceof Date ? cond.gte.getTime() : cond.gte
        if (left < right) return false
      }
      if ('gt' in cond) {
        const left = value instanceof Date ? value.getTime() : value
        const right = cond.gt instanceof Date ? cond.gt.getTime() : cond.gt
        if (!(left > right)) return false
      }
      if ('lte' in cond) {
        const left = value instanceof Date ? value.getTime() : value
        const right = cond.lte instanceof Date ? cond.lte.getTime() : cond.lte
        if (left > right) return false
      }
      if ('not' in cond && value === cond.not) return false
      if (!('in' in cond) && !('notIn' in cond) && !('gte' in cond) && !('gt' in cond) && !('lte' in cond) && !('not' in cond)) {
        if (value !== expected) return false
      }
      continue
    }
    if (value !== expected) return false
  }
  return true
}

function pickFields(row: Row, select: Row | undefined): Row {
  if (!select) return { ...row }
  const out: Row = {}
  for (const [key, include] of Object.entries(select)) {
    if (include) out[key] = row[key]
  }
  return out
}

function compareByCreatedAtDesc(a: Row, b: Row): number {
  const at = a.createdAt instanceof Date ? a.createdAt.getTime() : new Date(a.createdAt).getTime()
  const bt = b.createdAt instanceof Date ? b.createdAt.getTime() : new Date(b.createdAt).getTime()
  if (bt !== at) return bt - at
  return String(b.id).localeCompare(String(a.id))
}

export function createFakeTrustGuardClient(seed: FakeSeed = {}) {
  const users = [...(seed.users ?? [])]
  const refreshTokens = [...(seed.refreshTokens ?? [])]
  const bloodRequests = [...(seed.bloodRequests ?? [])]
  const donationRecords = [...(seed.donationRecords ?? [])]
  const donorResponses = [...(seed.donorResponses ?? [])]
  const donors = [...(seed.donors ?? [])]
  const auditLogs = [...(seed.auditLogs ?? [])]
  const trustFlags = [...(seed.trustFlags ?? [])]

  let sequence = 1000
  function nextId(): string {
    sequence += 1
    return `01900000-0000-7000-8000-${sequence.toString(16).padStart(12, '0')}`
  }

  // Every write this fake performs is recorded. Tests assert that only the
  // expected TrustFlag and AuditLog writes happen.
  const writes: string[] = []
  // Calls that would enforce something on a person, request, session or stock.
  const enforcementCalls: string[] = []

  const client = {
    user: {
      findMany: async (args: Row = {}) => {
        const rows = users.filter(row => matchesWhere(row, args.where)).sort((a, b) => String(a.id).localeCompare(String(b.id)))
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
      findUnique: async (args: Row) => {
        const row = users.find(item => item.id === args.where.id)
        return row ? pickFields(row, args.select) : null
      },
      update: async () => {
        enforcementCalls.push('user.update')
        throw new Error('TrustGuard must never call user.update')
      },
      updateMany: async () => {
        enforcementCalls.push('user.updateMany')
        throw new Error('TrustGuard must never call user.updateMany')
      },
    },
    refreshToken: {
      findMany: async (args: Row = {}) => {
        const rows = refreshTokens.filter(row => matchesWhere(row, args.where)).sort(compareByCreatedAtDesc)
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
      updateMany: async () => {
        enforcementCalls.push('refreshToken.updateMany')
        throw new Error('TrustGuard must never call refreshToken.updateMany')
      },
    },
    bloodRequest: {
      findMany: async (args: Row = {}) => {
        const rows = bloodRequests.filter(row => matchesWhere(row, args.where)).sort(compareByCreatedAtDesc)
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
      findUnique: async (args: Row) => {
        const row = bloodRequests.find(item => item.id === args.where.id)
        return row ? pickFields(row, args.select) : null
      },
      update: async () => {
        enforcementCalls.push('bloodRequest.update')
        throw new Error('TrustGuard must never call bloodRequest.update')
      },
      updateMany: async () => {
        enforcementCalls.push('bloodRequest.updateMany')
        throw new Error('TrustGuard must never call bloodRequest.updateMany')
      },
    },
    donationRecord: {
      findMany: async (args: Row = {}) => {
        const rows = donationRecords.filter(row => matchesWhere(row, args.where)).sort(compareByCreatedAtDesc)
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
    },
    donorResponse: {
      findMany: async (args: Row = {}) => {
        const rows = donorResponses.filter(row => matchesWhere(row, args.where)).sort(compareByCreatedAtDesc)
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
    },
    donor: {
      findMany: async (args: Row = {}) => {
        const rows = donors.filter(row => matchesWhere(row, args.where))
        return rows.map(row => pickFields(row, args.select))
      },
    },
    auditLog: {
      findMany: async (args: Row = {}) => {
        const rows = auditLogs.filter(row => matchesWhere(row, args.where))
        if (args.orderBy?.createdAt === 'asc') rows.sort((a, b) => compareByCreatedAtDesc(b, a))
        else rows.sort(compareByCreatedAtDesc)
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
      findFirst: async (args: Row = {}) => {
        const rows = auditLogs.filter(row => matchesWhere(row, args.where)).sort(compareByCreatedAtDesc)
        const row = rows[0]
        return row ? pickFields(row, args.select) : null
      },
      create: async (args: Row) => {
        const row = {
          id: nextId(),
          createdAt: new Date(),
          actorId: args.data.actorId ?? null,
          actorRole: args.data.actorRole ?? null,
          action: args.data.action,
          entityType: args.data.entityType,
          entityId: args.data.entityId ?? null,
          metadata: args.data.metadata ?? null,
        }
        auditLogs.push(row)
        writes.push(`auditLog.create:${row.action}`)
        return pickFields(row, args.select)
      },
    },
    trustFlag: {
      findMany: async (args: Row = {}) => {
        let rows = trustFlags.filter(row => matchesWhere(row, args.where)).sort(compareByCreatedAtDesc)
        if (args.cursor?.id) {
          const index = rows.findIndex(row => row.id === args.cursor.id)
          if (index >= 0) rows = rows.slice(index + (args.skip ?? 0))
        }
        const sliced = typeof args.take === 'number' ? rows.slice(0, args.take) : rows
        return sliced.map(row => pickFields(row, args.select))
      },
      findUnique: async (args: Row) => {
        const row = trustFlags.find(item => item.id === args.where.id)
        return row ? pickFields(row, args.select) : null
      },
      count: async (args: Row = {}) => trustFlags.filter(row => matchesWhere(row, args.where)).length,
      create: async (args: Row) => {
        const now = new Date()
        const row = {
          id: nextId(),
          requestId: args.data.requestId ?? null,
          userId: args.data.userId ?? null,
          rule: args.data.rule,
          severity: args.data.severity ?? 'MEDIUM',
          score: args.data.score ?? null,
          status: args.data.status ?? 'OPEN',
          details: args.data.details ?? null,
          reviewedById: null,
          reviewNotes: null,
          reviewedAt: null,
          createdAt: now,
          updatedAt: now,
        }
        trustFlags.push(row)
        writes.push(`trustFlag.create:${row.rule}`)
        return pickFields(row, args.select)
      },
      update: async (args: Row) => {
        const index = trustFlags.findIndex(item => item.id === args.where.id)
        if (index < 0) throw new Error('Flag not found')
        trustFlags[index] = { ...trustFlags[index], ...args.data, updatedAt: new Date() }
        writes.push(`trustFlag.update:${trustFlags[index].id}`)
        return pickFields(trustFlags[index], args.select)
      },
      updateMany: async () => {
        enforcementCalls.push('trustFlag.updateMany')
        throw new Error('TrustGuard review uses update with explicit id only')
      },
      delete: async () => {
        enforcementCalls.push('trustFlag.delete')
        throw new Error('TrustGuard must not delete flags')
      },
    },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(client),
  }

  return {
    client: client as unknown as PrismaClient,
    db: { users, refreshTokens, bloodRequests, donationRecords, donorResponses, donors, auditLogs, trustFlags },
    writes,
    enforcementCalls,
  }
}

/** Rows that trigger every detection rule once for one or two synthetic subjects. */
export function defaultRuleSeed(): FakeSeed {
  const now = FIXED_NOW
  return {
    users: [
      {
        id: TG_IDS.userA,
        failedLoginCount: 6,
        lockedUntil: new Date(now.getTime() + 10 * 60 * 1000),
        status: 'ACTIVE',
        createdAt: minutesAgo(60 * 24 * 30),
        deletedAt: null,
      },
      { id: TG_IDS.userB, failedLoginCount: 0, lockedUntil: null, status: 'ACTIVE', createdAt: minutesAgo(60), deletedAt: null },
      { id: TG_IDS.userC, failedLoginCount: 0, lockedUntil: null, status: 'ACTIVE', createdAt: minutesAgo(60), deletedAt: null },
    ],
    refreshTokens: [
      { id: 'rt-1', userId: TG_IDS.userA, ipHash: 'ip-hash-1', createdAt: minutesAgo(30) },
      { id: 'rt-2', userId: TG_IDS.userA, ipHash: 'ip-hash-2', createdAt: minutesAgo(20) },
      { id: 'rt-3', userId: TG_IDS.userA, ipHash: 'ip-hash-3', createdAt: minutesAgo(10) },
      { id: 'rt-4', userId: TG_IDS.userB, ipHash: 'ip-hash-b', createdAt: minutesAgo(15) },
    ],
    bloodRequests: [
      { id: TG_IDS.requestA1, code: 'REQ-A1', requestedById: TG_IDS.userA, status: 'SUBMITTED', isDuplicateSuspect: false, createdAt: minutesAgo(180), patientName: 'Synthetic Patient' },
      { id: TG_IDS.requestA2, code: 'REQ-A2', requestedById: TG_IDS.userA, status: 'SUBMITTED', isDuplicateSuspect: true, createdAt: minutesAgo(120), patientName: 'Synthetic Patient' },
      { id: TG_IDS.requestA3, code: 'REQ-A3', requestedById: TG_IDS.userA, status: 'CANCELLED', isDuplicateSuspect: true, createdAt: minutesAgo(60), patientName: 'Synthetic Patient' },
      { id: '01900000-0000-7000-8000-000000000204', code: 'REQ-B1', requestedById: TG_IDS.userB, status: 'SUBMITTED', isDuplicateSuspect: false, createdAt: minutesAgo(50), patientName: 'Synthetic Patient' },
    ],
    donors: [
      { id: TG_IDS.donorA, userId: TG_IDS.userA },
      { id: TG_IDS.donorB, userId: TG_IDS.userB },
    ],
    donationRecords: [
      { id: 'don-1', donorId: TG_IDS.donorA, donatedAt: new Date('2026-12-20T00:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(60) },
      { id: 'don-2', donorId: TG_IDS.donorA, donatedAt: new Date('2026-12-20T00:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(50) },
      { id: 'don-3', donorId: TG_IDS.donorB, donatedAt: new Date('2026-12-21T00:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(40) },
    ],
    donorResponses: [
      { id: 'res-1', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(300) },
      { id: 'res-2', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(240) },
      { id: 'res-3', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(180) },
      { id: 'res-4', donorId: TG_IDS.donorB, response: 'ACCEPT', createdAt: minutesAgo(120) },
    ],
    auditLogs: [
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `01900000-0000-7000-8000-0000000007${index.toString().padStart(2, '0')}`,
        action: index < 3 ? 'INVENTORY_UNIT_QUARANTINED' : 'INVENTORY_UNIT_DISCARDED',
        actorId: TG_IDS.userC,
        entityType: 'InventoryUnit',
        entityId: `01900000-0000-7000-8000-0000000008${index.toString().padStart(2, '0')}`,
        metadata: { bloodBankId: TG_IDS.bankA, unitCode: `SYN-${index}` },
        createdAt: minutesAgo(60 + index * 5),
      })),
      {
        id: '01900000-0000-7000-8000-000000000799',
        action: 'INVENTORY_UNIT_ADDED',
        actorId: TG_IDS.userB,
        entityType: 'InventoryUnit',
        entityId: '01900000-0000-7000-8000-000000000899',
        metadata: { bloodBankId: TG_IDS.bankB, unitCode: 'SYN-B1' },
        createdAt: minutesAgo(30),
      },
    ],
  }
}
