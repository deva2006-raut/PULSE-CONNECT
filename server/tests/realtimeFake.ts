import { randomUUID } from 'node:crypto'

// In-memory Prisma-shaped fake for Milestone I DB-free tests.
// It stores synthetic rows only and records every side-effect call.
type Row = Record<string, unknown>

function eq(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  return false
}

function matches(row: Row, where: unknown): boolean {
  if (!where || typeof where !== 'object') return true
  for (const [key, cond] of Object.entries(where as Record<string, unknown>)) {
    if (key === 'OR') {
      if (!Array.isArray(cond) || !cond.some(part => matches(row, part))) return false
      continue
    }
    if (key === 'AND') {
      if (!Array.isArray(cond) || !cond.every(part => matches(row, part))) return false
      continue
    }
    const value = row[key]
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as Row
      if ('in' in c) {
        if (!Array.isArray(c.in) || !c.in.some(item => eq(value, item))) return false
        continue
      }
      if ('notIn' in c) {
        if (Array.isArray(c.notIn) && c.notIn.some(item => eq(value, item))) return false
        continue
      }
      if ('not' in c) {
        if (c.not !== null && typeof c.not === 'object') {
          if (matches({ [key]: value }, { [key]: c.not })) return false
        } else if (eq(value, c.not)) return false
        continue
      }
      if ('lt' in c) {
        if (!(value instanceof Date && c.lt instanceof Date ? value.getTime() < c.lt.getTime() : (value as number) < (c.lt as number))) return false
        continue
      }
      if ('lte' in c) {
        if (!(value instanceof Date && c.lte instanceof Date ? value.getTime() <= c.lte.getTime() : (value as number) <= (c.lte as number))) return false
        continue
      }
      if ('gt' in c) {
        if (!(value instanceof Date && c.gt instanceof Date ? value.getTime() > c.gt.getTime() : (value as number) > (c.gt as number))) return false
        continue
      }
      if ('gte' in c) {
        if (!(value instanceof Date && c.gte instanceof Date ? value.getTime() >= c.gte.getTime() : (value as number) >= (c.gte as number))) return false
        continue
      }
      if (!eq(value, cond)) return false
      continue
    }
    if (!eq(value, cond)) return false
  }
  return true
}

function sortRows(rows: Row[], orderBy: unknown): Row[] {
  if (!orderBy) return rows
  const entries = (Array.isArray(orderBy) ? orderBy : [orderBy]) as Array<Record<string, 'asc' | 'desc'>>
  return [...rows].sort((left, right) => {
    for (const entry of entries) {
      const [field, direction] = Object.entries(entry)[0] ?? []
      if (!field) continue
      const a = left[field]
      const b = right[field]
      const av = a instanceof Date ? a.getTime() : a
      const bv = b instanceof Date ? b.getTime() : b
      if (av === bv) continue
      const result = (av as number | string) < (bv as number | string) ? -1 : 1
      return direction === 'desc' ? -result : result
    }
    return 0
  })
}

function applySelect(row: Row, select: unknown): Row {
  if (!select || typeof select !== 'object') return { ...row }
  const out: Row = {}
  for (const [key, enabled] of Object.entries(select as Record<string, unknown>)) {
    if (enabled) out[key] = row[key]
  }
  return out
}

function applyData(row: Row, data: Row): Row {
  const next = { ...row }
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && !(value instanceof Date) && 'increment' in (value as Row)) {
      next[key] = Number(next[key] ?? 0) + Number((value as { increment: number }).increment)
    } else if (value && typeof value === 'object' && !(value instanceof Date) && 'decrement' in (value as Row)) {
      next[key] = Number(next[key] ?? 0) - Number((value as { decrement: number }).decrement)
    } else {
      next[key] = value
    }
  }
  next.updatedAt = new Date()
  return next
}

export interface FakeRealtimeClient {
  client: unknown
  db: Record<string, Row[]>
  calls: Array<{ model: string; method: string; args: unknown }>
  resetCalls: () => void
}

export function createFakeRealtimeClient(now: () => Date = () => new Date()): FakeRealtimeClient {
  const db: Record<string, Row[]> = {
    user: [],
    hospitalStaff: [],
    bloodBankStaff: [],
    notification: [],
    notificationPreference: [],
    pushDevice: [],
    backgroundJob: [],
    auditLog: [],
    bloodRequest: [],
    donorMatch: [],
    requestTimelineEntry: [],
    bloodBank: [],
    inventoryUnit: [],
    reservation: [],
  }
  const calls: Array<{ model: string; method: string; args: unknown }> = []

  const defaultsFor = (model: string, data: Row): Row => {
    const base: Row = {
      id: typeof data.id === 'string' ? data.id : randomUUID(),
      createdAt: now(),
      updatedAt: now(),
      ...data,
    }
    if (model === 'notification') {
      base.status = base.status ?? 'QUEUED'
      base.attemptCount = base.attemptCount ?? 0
      base.data = base.data ?? null
      base.lastError = base.lastError ?? null
      base.sentAt = base.sentAt ?? null
      base.deliveredAt = base.deliveredAt ?? null
      base.readAt = base.readAt ?? null
      base.relatedRequestId = base.relatedRequestId ?? null
      base.nextAttemptAt = base.nextAttemptAt ?? null
      base.dedupeKey = base.dedupeKey ?? null
    }
    if (model === 'backgroundJob') {
      base.status = base.status ?? 'PENDING'
      base.attempts = base.attempts ?? 0
      base.maxAttempts = base.maxAttempts ?? 3
      base.runAt = base.runAt ?? now()
      base.lockedAt = base.lockedAt ?? null
      base.lastError = base.lastError ?? null
      base.result = base.result ?? null
      base.dedupeKey = base.dedupeKey ?? null
      base.entityId = base.entityId ?? null
      base.payload = base.payload ?? null
    }
    if (model === 'pushDevice') {
      base.isActive = base.isActive ?? true
      base.lastSeenAt = base.lastSeenAt ?? now()
    }
    if (model === 'notificationPreference') {
      base.inAppEnabled = base.inAppEnabled ?? true
      base.pushEnabled = base.pushEnabled ?? false
      base.emailEnabled = base.emailEnabled ?? false
      base.smsEnabled = base.smsEnabled ?? false
      base.operationalAlerts = base.operationalAlerts ?? true
    }
    return base
  }

  const uniqueFind = (model: string, where: Row): Row | undefined => {
    const rows = db[model] ?? []
    if ('id' in where) return rows.find(row => row.id === where.id)
    if ('dedupeKey' in where) return rows.find(row => row.dedupeKey === where.dedupeKey && where.dedupeKey !== null)
    if ('userId' in where && model === 'notificationPreference') return rows.find(row => row.userId === where.userId)
    if ('token' in where) return rows.find(row => row.token === where.token)
    return undefined
  }

  const delegate = (model: string) => ({
    async findUnique(args: { where: Row; select?: unknown }) {
      calls.push({ model, method: 'findUnique', args })
      const found = uniqueFind(model, args.where)
      return found ? applySelect(found, args.select) : null
    },
    async findFirst(args: { where?: Row; select?: unknown; orderBy?: unknown }) {
      calls.push({ model, method: 'findFirst', args })
      const rows = sortRows((db[model] ?? []).filter(row => matches(row, args.where)), args.orderBy)
      return rows[0] ? applySelect(rows[0], args.select) : null
    },
    async findMany(args: { where?: Row; select?: unknown; orderBy?: unknown; take?: number; cursor?: { id: string }; skip?: number } = {}) {
      calls.push({ model, method: 'findMany', args })
      let rows = sortRows((db[model] ?? []).filter(row => matches(row, args.where)), args.orderBy)
      if (args.cursor) {
        const index = rows.findIndex(row => row.id === args.cursor?.id)
        rows = index >= 0 ? rows.slice(index + (args.skip ?? 0)) : []
      }
      if (typeof args.take === 'number') rows = rows.slice(0, args.take)
      return rows.map(row => applySelect(row, args.select))
    },
    async count(args: { where?: Row } = {}) {
      calls.push({ model, method: 'count', args })
      return (db[model] ?? []).filter(row => matches(row, args.where)).length
    },
    async create(args: { data: Row; select?: unknown }) {
      calls.push({ model, method: 'create', args })
      if (model === 'backgroundJob' && args.data.dedupeKey) {
        const clash = db.backgroundJob.find(row => row.dedupeKey === args.data.dedupeKey)
        if (clash) throw Object.assign(new Error('Unique'), { code: 'P2002' })
      }
      if (model === 'auditLog') {
        const row = { id: randomUUID(), createdAt: now(), ...args.data }
        db.auditLog.push(row)
        return applySelect(row, args.select)
      }
      const row = defaultsFor(model, args.data)
      db[model].push(row)
      return applySelect(row, args.select)
    },
    async upsert(args: { where: Row; update: Row; create: Row; select?: unknown }) {
      calls.push({ model, method: 'upsert', args })
      const existing = uniqueFind(model, args.where)
      if (existing) {
        const updated = applyData(existing, args.update)
        Object.assign(existing, updated)
        return applySelect(existing, args.select)
      }
      const row = defaultsFor(model, { ...args.where, ...args.create })
      db[model].push(row)
      return applySelect(row, args.select)
    },
    async update(args: { where: Row; data: Row; select?: unknown }) {
      calls.push({ model, method: 'update', args })
      const found = uniqueFind(model, args.where)
      if (!found) throw new Error(`${model} not found`)
      const updated = applyData(found, args.data)
      Object.assign(found, updated)
      return applySelect(found, args.select)
    },
    async updateMany(args: { where?: Row; data: Row }) {
      calls.push({ model, method: 'updateMany', args })
      const rows = (db[model] ?? []).filter(row => matches(row, args.where))
      for (const row of rows) Object.assign(row, applyData(row, args.data))
      return { count: rows.length }
    },
  })

  const client: Record<string, unknown> = {
    db,
    calls,
    ...Object.fromEntries(Object.keys(db).map(model => [model, delegate(model)])),
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(client)
    },
  }
  client.$executeRaw = async () => 1

  return {
    client,
    db,
    calls,
    resetCalls: () => {
      calls.length = 0
    },
  }
}
