import type { PrismaClient } from '../src/generated/prisma/client.ts'
import type { DocumentStorage, StoredObjectInfo } from '../src/modules/documents/storage.ts'

// Deterministic in-memory fake Prisma client for DB-free Document Intelligence tests.
// Stores synthetic rows only and records every create/update/updateMany/delete call
// so tests can prove which tables were written and that no content reached logs.

export const DOC_IDS = {
  admin: '01920000-0000-7000-8000-000000000001',
  owner: '01920000-0000-7000-8000-000000000011',
  otherPatient: '01920000-0000-7000-8000-000000000012',
  donorUser: '01920000-0000-7000-8000-000000000013',
  hospitalAStaff: '01920000-0000-7000-8000-000000000021',
  hospitalBStaff: '01920000-0000-7000-8000-000000000022',
  hospitalAInactive: '01920000-0000-7000-8000-000000000023',
  noDocPerm: '01920000-0000-7000-8000-000000000031',
  hospitalA: '01920000-0000-7000-8000-000000001001',
  hospitalB: '01920000-0000-7000-8000-000000001002',
  ownerPatient: '01920000-0000-7000-8000-000000002001',
  otherPatientProfile: '01920000-0000-7000-8000-000000002002',
} as const

export const DOC_FIXED_NOW = new Date('2026-12-26T10:00:00.000Z')

type Row = Record<string, any>

export interface DocumentsFakeSeed {
  users?: Row[]
  patients?: Row[]
  hospitals?: Row[]
  bloodBanks?: Row[]
  hospitalStaff?: Row[]
  bloodBankStaff?: Row[]
  medicalDocuments?: Row[]
  documentVersions?: Row[]
  documentExtractions?: Row[]
  documentShares?: Row[]
  documentAccessLogs?: Row[]
  auditLogs?: Row[]
}

export interface FakeDocumentsClient {
  client: PrismaClient
  db: Required<DocumentsFakeSeed>
  writes: Array<{ table: string; op: string }>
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
  const hex = prefix.padEnd(4, '0').slice(0, 4).split('').map(char => char.charCodeAt(0).toString(16).slice(-1)).join('')
  return `01920000-0000-7000-9000-${hex}${idCounter.toString().padStart(8, '0')}`
}

export function defaultDocumentsSeed(): Required<DocumentsFakeSeed> {
  const createdAt = new Date('2026-11-01T00:00:00.000Z')
  return {
    users: [
      { id: DOC_IDS.admin, fullName: 'Synthetic Admin', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.owner, fullName: 'Synthetic Patient Owner', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.otherPatient, fullName: 'Synthetic Other Patient', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.donorUser, fullName: 'Synthetic Donor', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.hospitalAStaff, fullName: 'Synthetic Hospital A Staff', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.hospitalBStaff, fullName: 'Synthetic Hospital B Staff', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.hospitalAInactive, fullName: 'Synthetic Inactive Staff', deletedAt: null, status: 'ACTIVE', createdAt },
      { id: DOC_IDS.noDocPerm, fullName: 'Synthetic No Doc Permission', deletedAt: null, status: 'ACTIVE', createdAt },
    ],
    patients: [
      { id: DOC_IDS.ownerPatient, userId: DOC_IDS.owner, fullName: 'Synthetic Patient Owner', createdAt },
      { id: DOC_IDS.otherPatientProfile, userId: DOC_IDS.otherPatient, fullName: 'Synthetic Other Patient', createdAt },
    ],
    hospitals: [
      { id: DOC_IDS.hospitalA, name: 'Synthetic Hospital A', createdAt },
      { id: DOC_IDS.hospitalB, name: 'Synthetic Hospital B', createdAt },
    ],
    bloodBanks: [],
    hospitalStaff: [
      { id: 'doc-staff-a', userId: DOC_IDS.hospitalAStaff, hospitalId: DOC_IDS.hospitalA, isActive: true },
      { id: 'doc-staff-b', userId: DOC_IDS.hospitalBStaff, hospitalId: DOC_IDS.hospitalB, isActive: true },
      { id: 'doc-staff-ai', userId: DOC_IDS.hospitalAInactive, hospitalId: DOC_IDS.hospitalA, isActive: false },
    ],
    bloodBankStaff: [],
    medicalDocuments: [],
    documentVersions: [],
    documentExtractions: [],
    documentShares: [],
    documentAccessLogs: [],
    auditLogs: [],
  }
}

export function createFakeDocumentsClient(seed: DocumentsFakeSeed = defaultDocumentsSeed()): FakeDocumentsClient {
  const db: Required<DocumentsFakeSeed> = {
    users: [...(seed.users ?? [])],
    patients: [...(seed.patients ?? [])],
    hospitals: [...(seed.hospitals ?? [])],
    bloodBanks: [...(seed.bloodBanks ?? [])],
    hospitalStaff: [...(seed.hospitalStaff ?? [])],
    bloodBankStaff: [...(seed.bloodBankStaff ?? [])],
    medicalDocuments: [...(seed.medicalDocuments ?? [])],
    documentVersions: [...(seed.documentVersions ?? [])],
    documentExtractions: [...(seed.documentExtractions ?? [])],
    documentShares: [...(seed.documentShares ?? [])],
    documentAccessLogs: [...(seed.documentAccessLogs ?? [])],
    auditLogs: [...(seed.auditLogs ?? [])],
  }
  const writes: FakeDocumentsClient['writes'] = []
  const clock = new Date(DOC_FIXED_NOW)

  const tables: Record<string, keyof typeof db> = {
    user: 'users',
    patient: 'patients',
    hospital: 'hospitals',
    bloodBank: 'bloodBanks',
    hospitalStaff: 'hospitalStaff',
    bloodBankStaff: 'bloodBankStaff',
    medicalDocument: 'medicalDocuments',
    documentVersion: 'documentVersions',
    documentExtraction: 'documentExtractions',
    documentShare: 'documentShares',
    documentAccessLog: 'documentAccessLogs',
    auditLog: 'auditLogs',
  }

  function delegate(table: string) {
    const key = tables[table]
    if (!key) throw new Error(`Fake documents client has no table: ${table}`)
    const rows = db[key] as Row[]
    return {
      async findMany(args: Row = {}) {
        const filtered = rows.filter(row => matchesWhere(row, args.where))
        const sorted = sortRows(filtered, args.orderBy)
        const limited = typeof args.take === 'number' ? sorted.slice(0, args.take) : sorted
        return limited.map(row => ({ ...row }))
      },
      async findFirst(args: Row = {}) {
        const matched = rows.filter(row => matchesWhere(row, args.where))
        const sorted = sortRows(matched, args.orderBy)
        return sorted[0] ? { ...sorted[0] } : null
      },
      async findUnique(args: Row = {}) {
        const found = rows.find(row => matchesWhere(row, args.where))
        return found ? { ...found } : null
      },
      async count(args: Row = {}) {
        return rows.filter(row => matchesWhere(row, args.where)).length
      },
      async create(args: Row = {}) {
        writes.push({ table, op: 'create' })
        const data = { ...(args.data as Row) }
        const base: Row = {
          id: data.id ?? (table === 'medicalDocument'
            ? `01920000-0000-7000-8000-${(idCounter += 1).toString().padStart(12, '0')}`
            : nextId(table)),
          createdAt: new Date(clock),
          ...data,
        }
        if (table === 'medicalDocument') {
          base.patientId ??= null
          base.facilityKind ??= null
          base.facilityId ??= null
          base.description ??= null
          base.status ??= 'UPLOADED'
          base.version ??= 1
          base.storageProvider ??= 'memory-test'
          base.encryptedAtRest ??= true
          base.classificationSource ??= null
          base.classificationConfidence ??= null
          base.errorCode ??= null
          base.errorMessage ??= null
          base.attemptCount ??= 0
          base.lastProcessedAt ??= null
          base.deletedAt ??= null
          base.deletionReason ??= null
          base.updatedAt = new Date(clock)
        }
        if (table === 'documentExtraction') {
          base.ocrError ??= null
          base.textEncrypted ??= null
          base.textLength ??= 0
          base.ocrConfidence ??= null
          base.language ??= null
          base.structuredFields ??= null
          base.summaryEncrypted ??= null
          base.summaryGeneratedBy ??= null
          base.summaryProviderStatus ??= null
          base.summaryLimitations ??= null
          base.classificationSource ??= null
          base.classificationConfidence ??= null
        }
        if (table === 'documentShare') {
          base.sharedWithUserId ??= null
          base.sharedWithFacilityKind ??= null
          base.sharedWithFacilityId ??= null
          base.revokedAt ??= null
          base.revokedById ??= null
        }
        if (table === 'documentAccessLog') {
          base.actorId ??= null
          base.actorRole ??= null
          base.outcome ??= 'ALLOWED'
          base.ipHash ??= null
          base.userAgent ??= null
          base.traceId ??= null
          base.metadata ??= null
        }
        if (table === 'documentExtraction') base.createdAt = new Date(clock)
        if (table === 'auditLog') {
          base.actorId ??= null
          base.actorRole ??= null
          base.entityId ??= null
          base.metadata ??= null
        }
        rows.push(base)
        return { ...base }
      },
      async update(args: Row = {}) {
        writes.push({ table, op: 'update' })
        const found = rows.find(row => matchesWhere(row, args.where))
        if (!found) throw new Error(`Record not found for ${table}.update`)
        Object.assign(found, args.data as Row)
        if (table === 'medicalDocument') found.updatedAt = new Date(clock)
        return { ...found }
      },
      async updateMany(args: Row = {}) {
        writes.push({ table, op: 'updateMany' })
        const matching = rows.filter(row => matchesWhere(row, args.where))
        for (const row of matching) {
          Object.assign(row, args.data as Row)
          if (table === 'medicalDocument') row.updatedAt = new Date(clock)
        }
        return { count: matching.length }
      },
      async deleteMany(args: Row = {}) {
        writes.push({ table, op: 'deleteMany' })
        const before = rows.length
        const remaining = rows.filter(row => !matchesWhere(row, args.where))
        rows.length = 0
        rows.push(...remaining)
        return { count: before - remaining.length }
      },
    }
  }

  const client = new Proxy(
    {},
    {
      get(_target, property: string) {
        if (property in tables) return delegate(property)
        if (property === 'then') return undefined
        throw new Error(`Fake documents client does not support prisma.${property}`)
      },
    },
  )

  return { client: client as unknown as PrismaClient, db, writes }
}

/** In-memory storage fake. Tracks stored keys and deleted keys for assertions. */
export class MemoryDocumentStorage implements DocumentStorage {
  readonly provider = 'memory-test'
  readonly encryptedAtRest = true
  readonly objects = new Map<string, Buffer>()
  readonly removed: string[] = []
  private counter = 0

  async put(data: Buffer): Promise<StoredObjectInfo> {
    this.counter += 1
    const extension = data[0] === 0x25 ? 'pdf' : data[0] === 0x89 ? 'png' : 'jpg'
    const storageKey = `01920000-0000-7000-9500-${this.counter.toString().padStart(12, '0')}.${extension}.enc`
    this.objects.set(storageKey, Buffer.from(data))
    return { storageKey, storageProvider: this.provider, encryptedAtRest: true }
  }

  async get(storageKey: string): Promise<Buffer> {
    const value = this.objects.get(storageKey)
    if (!value) throw new Error('Object not found.')
    return Buffer.from(value)
  }

  async remove(storageKey: string): Promise<void> {
    this.removed.push(storageKey)
    this.objects.delete(storageKey)
  }

  async exists(storageKey: string): Promise<boolean> {
    return this.objects.has(storageKey)
  }
}
