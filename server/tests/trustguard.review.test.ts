import express, { type Express, type RequestHandler } from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { AppError } from '../src/lib/errors.ts'
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.ts'
import { requestId } from '../src/middleware/requestId.ts'
import { AGENTS, detectWriteIntent, routeMessage } from '../src/modules/assistant/agents.ts'
import { defaultToolMetadata, createDefaultToolRegistry, TOOL_PERMISSIONS } from '../src/modules/assistant/tools.ts'
import type { AssistantActor } from '../src/modules/assistant/types.ts'
import { createTrustGuardRouter } from '../src/modules/trustguard/router.ts'
import {
  createFakeTrustGuardClient,
  defaultRuleSeed,
  FIXED_NOW,
  TG_IDS,
} from './trustguardFake.ts'

const fakeAuth: RequestHandler = (req, _res, next) => {
  const userId = req.header('x-test-user')
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
    return
  }
  const permissions = (req.header('x-test-perms') ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const roles = (req.header('x-test-roles') ?? 'ADMIN').split(',').map(value => value.trim()).filter(Boolean)
  req.auth = { userId, roles, permissions }
  next()
}

function makeApp(
  tg: ReturnType<typeof createFakeTrustGuardClient>,
  options: { rateLimit?: { windowMs?: number; limit?: number } | false } = {},
): Express {
  const app = express()
  app.use(requestId)
  app.use(express.json())
  app.use(
    '/api/v1/admin/trust-guard',
    createTrustGuardRouter({
      client: tg.client,
      authenticate: fakeAuth,
      rateLimit: options.rateLimit ?? false,
      now: () => FIXED_NOW,
    }),
  )
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}

const ADMIN_HEADERS = {
  'x-test-user': TG_IDS.admin,
  'x-test-perms': 'flags.review',
  'x-test-roles': 'ADMIN',
}

const FACILITY_ROLES: Array<{ name: string; role: string; perms: string }> = [
  { name: 'donor', role: 'DONOR', perms: 'donors.manage.self,matches.respond' },
  { name: 'patient', role: 'PATIENT', perms: 'requests.create,requests.cancel.own' },
  { name: 'hospital staff', role: 'HOSPITAL_STAFF', perms: 'requests.create,requests.verify,requests.coordinate,hospitals.manage.own,inventory.read,transfers.manage' },
  { name: 'hospital admin', role: 'HOSPITAL_ADMIN', perms: 'hospitals.manage.own,hospital_staff.manage,inventory.read,requests.coordinate' },
  { name: 'blood bank staff', role: 'BLOOD_BANK_STAFF', perms: 'bloodbanks.manage.own,inventory.read,inventory.manage,transfers.manage' },
  { name: 'blood bank admin', role: 'BLOOD_BANK_ADMIN', perms: 'bloodbanks.manage.own,bloodbank_staff.manage,inventory.read,inventory.manage' },
  { name: 'user manager without flags.review', role: 'ADMIN', perms: 'users.manage,verifications.review,audit.read' },
]

async function seedFlag(tg: ReturnType<typeof createFakeTrustGuardClient>): Promise<string> {
  const app = makeApp(tg)
  const scan = await request(app).post('/api/v1/admin/trust-guard/scan').set(ADMIN_HEADERS).send({})
  expect(scan.status).toBe(201)
  expect(scan.body.scan.created).toBeGreaterThan(0)
  const flags = scan.body.scan.flags as Array<{ id: string; rule: string }>
  return flags.find(flag => flag.rule === 'ACCOUNT_ANOMALY')!.id
}

describe('TrustGuard admin API authentication, RBAC and facility isolation', () => {
  const endpoints: Array<['get' | 'post', string]> = [
    ['get', '/api/v1/admin/trust-guard/overview'],
    ['get', '/api/v1/admin/trust-guard/rules'],
    ['post', '/api/v1/admin/trust-guard/scan'],
    ['get', '/api/v1/admin/trust-guard/flags'],
    ['get', `/api/v1/admin/trust-guard/flags/${TG_IDS.flag1}`],
    ['post', `/api/v1/admin/trust-guard/flags/${TG_IDS.flag1}/review`],
    ['get', `/api/v1/admin/trust-guard/risk/${TG_IDS.userA}`],
  ]

  it('requires authentication on every TrustGuard route', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg)
    for (const [method, path] of endpoints) {
      const response = await request(app)[method](path).send({ decision: 'START_REVIEW', notes: 'Not allowed' })
      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(401)
      expect(response.body.error.code).toBe('UNAUTHENTICATED')
    }
    expect(tg.db.trustFlags).toHaveLength(0)
    expect(tg.db.auditLogs.filter(row => row.action.startsWith('TRUSTGUARD'))).toHaveLength(0)
  })

  it('denies every non-reviewer role, including facility admins and user managers', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg)
    const reviewBody = { decision: 'START_REVIEW', notes: 'Attempt without permission' }

    for (const actor of FACILITY_ROLES) {
      const headers = {
        'x-test-user': actor.role === 'BLOOD_BANK_ADMIN' ? TG_IDS.userC : TG_IDS.userB,
        'x-test-perms': actor.perms,
        'x-test-roles': actor.role,
      }
      for (const [method, path] of endpoints) {
        const response = await request(app)[method](path).set(headers).send(reviewBody)
        expect(response.status, `${actor.name} ${method.toUpperCase()} ${path}`).toBe(403)
        expect(response.body.error.code).toBe('FORBIDDEN')
      }
    }
    expect(tg.db.trustFlags).toHaveLength(0)
    expect(tg.enforcementCalls).toEqual([])
  })

  it('allows an admin with flags.review and keeps facility data isolated inside flag evidence', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg)

    const scan = await request(app).post('/api/v1/admin/trust-guard/scan').set(ADMIN_HEADERS).send({})
    expect(scan.status).toBe(201)
    expect(scan.body.scan.created).toBe(6)

    // Inventory anomaly is scoped to bank A only; bank B has one normal unit add.
    const inventoryFlags = tg.db.trustFlags.filter(flag => flag.rule === 'INVENTORY_ANOMALY')
    expect(inventoryFlags).toHaveLength(1)
    expect(inventoryFlags[0]!.details.evidence.bloodBankId).toBe(TG_IDS.bankA)

    const listed = await request(app).get('/api/v1/admin/trust-guard/flags?rule=INVENTORY_ANOMALY').set(ADMIN_HEADERS)
    expect(listed.status).toBe(200)
    expect(listed.body.items).toHaveLength(1)
    expect(listed.body.items[0]).toMatchObject({ facilityId: TG_IDS.bankA, rule: 'INVENTORY_ANOMALY' })
    expect(JSON.stringify(listed.body)).not.toContain(TG_IDS.bankB)

    const inventoryDetail = await request(app)
      .get(`/api/v1/admin/trust-guard/flags/${listed.body.items[0].id}`)
      .set(ADMIN_HEADERS)
    expect(inventoryDetail.status).toBe(200)
    expect(inventoryDetail.body.flag.evidence).toMatchObject({ bloodBankId: TG_IDS.bankA })
    expect(inventoryDetail.body.subject.user).toMatchObject({ id: TG_IDS.userC, status: 'ACTIVE' })

    // A facility-specific query is rejected, not silently widened.
    const facilityQuery = await request(app)
      .get(`/api/v1/admin/trust-guard/flags?facilityId=${TG_IDS.bankB}`)
      .set(ADMIN_HEADERS)
    expect(facilityQuery.status).toBe(400)

    // Even an admin request for a flag id from another facility scope cannot be
    // accessed by facility staff: they already receive 403 above.
    const staff = await request(app)
      .get(`/api/v1/admin/trust-guard/flags/${inventoryFlags[0]!.id}`)
      .set({ 'x-test-user': TG_IDS.userB, 'x-test-perms': 'inventory.read,inventory.manage', 'x-test-roles': 'BLOOD_BANK_ADMIN' })
    expect(staff.status).toBe(403)
    expect(JSON.stringify(staff.body)).not.toContain(TG_IDS.bankA)
  })
})

describe('TrustGuard human review workflow and audit history', () => {
  it('requires human decisions, tracks transitions, handles false positives and audits every decision', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg)
    const flagId = await seedFlag(tg)
    const flagBefore = tg.db.trustFlags.find(flag => flag.id === flagId)
    expect(flagBefore?.status).toBe('OPEN')

    const start = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'START_REVIEW', notes: 'Checking the failed-login history.' })
    expect(start.status).toBe(200)
    expect(start.body.flag).toMatchObject({
      id: flagId,
      status: 'UNDER_REVIEW',
      reviewedById: TG_IDS.admin,
      reviewNotes: 'Checking the failed-login history.',
      reviewedAt: FIXED_NOW.toISOString(),
      advisoryOnly: true,
    })
    expect(start.body.audit.action).toBe('TRUSTGUARD_FLAG_REVIEWED')
    expect(tg.enforcementCalls).toEqual([])

    const auditAfterStart = tg.db.auditLogs.filter(row => row.action === 'TRUSTGUARD_FLAG_REVIEWED' && row.entityId === flagId)
    expect(auditAfterStart).toHaveLength(1)
    expect(auditAfterStart[0]!.metadata).toMatchObject({
      decision: 'START_REVIEW',
      previousStatus: 'OPEN',
      newStatus: 'UNDER_REVIEW',
      reviewNotes: 'Checking the failed-login history.',
      falsePositive: false,
      automaticAction: 'NONE',
    })

    // Same decision again is not a valid transition and must not add audit rows.
    const invalidRepeat = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'START_REVIEW', notes: 'Repeat must fail.' })
    expect(invalidRepeat.status).toBe(409)
    expect(invalidRepeat.body.error.code).toBe('CONFLICT')
    expect(tg.db.auditLogs.filter(row => row.action === 'TRUSTGUARD_FLAG_REVIEWED' && row.entityId === flagId)).toHaveLength(1)

    // Notes are mandatory and unknown fields (for example an enforcement flag) are rejected.
    for (const body of [
      { decision: 'ESCALATE', notes: '' },
      { decision: 'ESCALATE', notes: 'no' },
      { decision: 'ESCALATE', notes: 'x'.repeat(601) },
      { decision: 'ESCALATE', notes: 'Valid notes here', enforce: 'SUSPEND_USER' },
      { decision: 'SUSPEND_USER', notes: 'Valid notes here' },
    ]) {
      const bad = await request(app).post(`/api/v1/admin/trust-guard/flags/${flagId}/review`).set(ADMIN_HEADERS).send(body)
      expect(bad.status).toBe(400)
      expect(bad.body.error.code).toBe('VALIDATION_ERROR')
    }
    expect(tg.enforcementCalls).toEqual([])

    const clear = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'CLEAR_FALSE_POSITIVE', notes: 'Confirmed with the account owner; test login script.' })
    expect(clear.status).toBe(200)
    expect(clear.body.flag.status).toBe('CLEARED_FALSE_POSITIVE')
    const clearAudit = tg.db.auditLogs.filter(row => row.action === 'TRUSTGUARD_FLAG_REVIEWED' && row.entityId === flagId).at(-1)
    expect(clearAudit?.metadata).toMatchObject({
      decision: 'CLEAR_FALSE_POSITIVE',
      previousStatus: 'UNDER_REVIEW',
      newStatus: 'CLEARED_FALSE_POSITIVE',
      falsePositive: true,
    })

    // Reopen -> escalate -> confirm -> clear again exercises every documented branch.
    const reopen = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'REOPEN', notes: 'New login alert arrived.' })
    expect(reopen.status).toBe(200)
    expect(reopen.body.flag.status).toBe('UNDER_REVIEW')

    const escalate = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'ESCALATE', notes: 'Needs senior reviewer attention.' })
    expect(escalate.status).toBe(200)
    expect(escalate.body.flag.status).toBe('ESCALATED')

    const confirm = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'CONFIRM', notes: 'Human follow-up needed in user management.' })
    expect(confirm.status).toBe(200)
    expect(confirm.body.flag.status).toBe('CONFIRMED')

    const confirmAgain = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'CONFIRM', notes: 'Already confirmed.' })
    expect(confirmAgain.status).toBe(409)

    const finalClear = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'CLEAR_FALSE_POSITIVE', notes: 'Senior review overturned the concern.' })
    expect(finalClear.status).toBe(200)
    expect(finalClear.body.flag.status).toBe('CLEARED_FALSE_POSITIVE')

    const reopenFromCleared = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'REOPEN', notes: 'Reopened for a second look.' })
    expect(reopenFromCleared.status).toBe(200)
    expect(reopenFromCleared.body.flag.status).toBe('UNDER_REVIEW')
    const reopenFromOpen = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'REOPEN', notes: 'Cannot reopen from under review.' })
    expect(reopenFromOpen.status).toBe(409)

    // Investigation history is complete, ordered and includes notes for every decision.
    const detail = await request(app).get(`/api/v1/admin/trust-guard/flags/${flagId}`).set(ADMIN_HEADERS)
    expect(detail.status).toBe(200)
    expect(detail.body.flag).toMatchObject({
      id: flagId,
      status: 'UNDER_REVIEW',
      reviewedById: TG_IDS.admin,
      reviewNotes: 'Reopened for a second look.',
    })
    const history = detail.body.history as Array<Record<string, unknown>>
    expect(history[0]).toMatchObject({ action: 'TRUSTGUARD_FLAG_CREATED', decision: null })
    const decisions = history.filter(entry => entry.action === 'TRUSTGUARD_FLAG_REVIEWED')
    expect(decisions).toHaveLength(7)
    expect(decisions.map(entry => entry.decision)).toEqual([
      'START_REVIEW',
      'CLEAR_FALSE_POSITIVE',
      'REOPEN',
      'ESCALATE',
      'CONFIRM',
      'CLEAR_FALSE_POSITIVE',
      'REOPEN',
    ])
    expect(decisions[0]).toMatchObject({
      actorId: TG_IDS.admin,
      actorRole: 'ADMIN',
      previousStatus: 'OPEN',
      newStatus: 'UNDER_REVIEW',
      falsePositive: false,
      reviewNotes: 'Checking the failed-login history.',
    })
    expect(decisions[1]).toMatchObject({ falsePositive: true, newStatus: 'CLEARED_FALSE_POSITIVE' })
    for (const entry of history) {
      expect(entry).not.toHaveProperty('metadata')
      expect(entry).not.toHaveProperty('ipHash')
      expect(entry).not.toHaveProperty('userAgent')
    }

    // No human review decision changed any account, request or session.
    expect(tg.enforcementCalls).toEqual([])
    expect(tg.db.users.every(user => user.status === 'ACTIVE')).toBe(true)
    expect(tg.db.bloodRequests.every(row => row.status !== 'REJECTED')).toBe(true)
    expect(tg.db.refreshTokens.every(row => row.revokedAt === undefined)).toBe(true)
  })

  it('returns 404 for unknown flags and safe detail without private patient or account fields', async () => {
    const tg = createFakeTrustGuardClient({
      ...defaultRuleSeed(),
      users: defaultRuleSeed().users!.map(user => ({
        ...user,
        email: 'synthetic-account@example.test',
        phone: '+919000000000',
        fullName: 'Synthetic Account Name',
      })),
    })
    const app = makeApp(tg)
    const flagId = await seedFlag(tg)

    const missing = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/01900000-0000-7000-8000-000000009999/review`)
      .set(ADMIN_HEADERS)
      .send({ decision: 'START_REVIEW', notes: 'Missing flag check' })
    expect(missing.status).toBe(404)
    const missingDetail = await request(app)
      .get('/api/v1/admin/trust-guard/flags/01900000-0000-7000-8000-000000009999')
      .set(ADMIN_HEADERS)
    expect(missingDetail.status).toBe(404)

    const detail = await request(app).get(`/api/v1/admin/trust-guard/flags/${flagId}`).set(ADMIN_HEADERS)
    expect(detail.status).toBe(200)
    expect(detail.body.flag).not.toHaveProperty('details')
    expect(detail.body.subject.user).toEqual({
      id: TG_IDS.userA,
      status: 'ACTIVE',
      createdAt: detail.body.subject.user.createdAt,
    })
    const text = JSON.stringify(detail.body)
    expect(text).not.toContain('synthetic-account@example.test')
    expect(text).not.toContain('+919000000000')
    expect(text).not.toContain('Synthetic Account Name')
    expect(text).not.toContain('Synthetic Patient')
    expect(text).not.toContain('patientName')
  })

  it('rejects a review by a non-reviewer without changing the flag or audit log', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg)
    const flagId = await seedFlag(tg)
    const before = tg.db.trustFlags.find(flag => flag.id === flagId)
    const auditBefore = tg.db.auditLogs.length
    const response = await request(app)
      .post(`/api/v1/admin/trust-guard/flags/${flagId}/review`)
      .set({ 'x-test-user': TG_IDS.userB, 'x-test-perms': 'requests.create', 'x-test-roles': 'PATIENT' })
      .send({ decision: 'CLEAR_FALSE_POSITIVE', notes: 'Unauthorised attempt.' })
    expect(response.status).toBe(403)
    expect(tg.db.trustFlags.find(flag => flag.id === flagId)).toEqual(before)
    expect(tg.db.auditLogs.length).toBe(auditBefore)
    expect(tg.db.trustFlags.find(flag => flag.id === flagId)?.status).toBe('OPEN')
  })
})

describe('TrustGuard dashboard, filtering, risk view and rate limit', () => {
  it('returns overview counts, rule catalogue, filtered cursor-paginated queue and risk assessment', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg)

    const rules = await request(app).get('/api/v1/admin/trust-guard/rules').set(ADMIN_HEADERS)
    expect(rules.status).toBe(200)
    expect(rules.body.rules).toHaveLength(6)
    expect(rules.body.rules.filter((rule: { scanEnabled: boolean }) => rule.scanEnabled)).toHaveLength(5)
    expect(rules.body.rules.every((rule: { advisoryOnly: boolean }) => rule.advisoryOnly === true)).toBe(true)

    await seedFlag(tg)

    const overview = await request(app).get('/api/v1/admin/trust-guard/overview').set(ADMIN_HEADERS)
    expect(overview.status).toBe(200)
    expect(overview.body.overview).toMatchObject({
      totalFlags: 6,
      activeFlags: 6,
      advisoryOnly: true,
      automaticAction: 'NONE',
      enforcement: 'HUMAN_APPROVAL_REQUIRED',
      byStatus: { OPEN: 6, UNDER_REVIEW: 0, CLEARED_FALSE_POSITIVE: 0, CONFIRMED: 0, ESCALATED: 0 },
    })
    expect(overview.body.overview.lastScan).toMatchObject({ rulesEvaluated: 5, findings: 6, created: 6, duplicatesSkipped: 0 })
    expect(overview.body.overview.reviewDecisions).toHaveLength(5)
    expect(JSON.stringify(overview.body)).not.toContain(TG_IDS.userA)

    const filtered = await request(app)
      .get('/api/v1/admin/trust-guard/flags?status=OPEN&severity=MEDIUM&rule=INVENTORY_ANOMALY')
      .set(ADMIN_HEADERS)
    expect(filtered.status).toBe(200)
    expect(filtered.body.items).toHaveLength(1)
    expect(filtered.body.items[0]).toMatchObject({ rule: 'INVENTORY_ANOMALY', severity: 'MEDIUM', facilityId: TG_IDS.bankA })

    const page1 = await request(app).get('/api/v1/admin/trust-guard/flags?limit=2').set(ADMIN_HEADERS)
    expect(page1.status).toBe(200)
    expect(page1.body.items).toHaveLength(2)
    expect(page1.body.nextCursor).toBeTruthy()
    const page2 = await request(app)
      .get(`/api/v1/admin/trust-guard/flags?limit=2&cursor=${page1.body.nextCursor}`)
      .set(ADMIN_HEADERS)
    expect(page2.status).toBe(200)
    expect(page2.body.items).toHaveLength(2)
    const ids = new Set([...page1.body.items, ...page2.body.items].map((flag: { id: string }) => flag.id))
    expect(ids.size).toBe(4)

    const invalid = await request(app).get('/api/v1/admin/trust-guard/flags?status=BANNED&limit=999').set(ADMIN_HEADERS)
    expect(invalid.status).toBe(400)

    const riskA = await request(app).get(`/api/v1/admin/trust-guard/risk/${TG_IDS.userA}`).set(ADMIN_HEADERS)
    expect(riskA.status).toBe(200)
    expect(riskA.body.risk).toMatchObject({
      userId: TG_IDS.userA,
      riskScore: 1,
      severity: 'CRITICAL',
      advisoryOnly: true,
      automaticAction: 'NONE',
      enforcement: 'HUMAN_APPROVAL_REQUIRED',
      recommendedAction: 'PRIORITY_HUMAN_REVIEW',
    })
    expect(riskA.body.risk.reasons.length).toBeGreaterThan(0)
    expect(riskA.body.risk.findings.length).toBeGreaterThan(0)
    expect(JSON.stringify(riskA.body)).not.toContain('Synthetic Patient')

    const riskB = await request(app).get(`/api/v1/admin/trust-guard/risk/${TG_IDS.userB}`).set(ADMIN_HEADERS)
    expect(riskB.status).toBe(200)
    expect(riskB.body.risk).toMatchObject({ riskScore: 0, severity: 'LOW', recommendedAction: 'MONITOR_ONLY', signalCount: 0, findings: [] })

    const badRisk = await request(app).get('/api/v1/admin/trust-guard/risk/not-a-uuid').set(ADMIN_HEADERS)
    expect(badRisk.status).toBe(400)

    // On-demand risk reads must not create flags or audit history.
    expect(tg.db.trustFlags).toHaveLength(6)
    expect(tg.enforcementCalls).toEqual([])
  })

  it('rate limits scans per admin account', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const app = makeApp(tg, { rateLimit: { windowMs: 60_000, limit: 1 } })
    const first = await request(app).post('/api/v1/admin/trust-guard/scan').set(ADMIN_HEADERS).send({})
    expect(first.status).toBe(201)
    const second = await request(app).post('/api/v1/admin/trust-guard/scan').set(ADMIN_HEADERS).send({})
    expect(second.status).toBe(429)
    expect(second.body.error.code).toBe('RATE_LIMITED')
    expect(tg.db.trustFlags).toHaveLength(6)
  })
})

describe('PULSE AI TrustGuard integration is read-only and permission-gated', () => {
  const adminActor: AssistantActor = { userId: TG_IDS.admin, roles: ['ADMIN'], permissions: ['flags.review', 'users.manage'] }
  const patientActor: AssistantActor = { userId: TG_IDS.userA, roles: ['PATIENT'], permissions: ['requests.create'] }

  it('registers one extra read-only tool and gates it behind flags.review', async () => {
    expect(Object.keys(TOOL_PERMISSIONS)).toHaveLength(17)
    expect(TOOL_PERMISSIONS.get_trustguard_summary).toBe('flags.review')
    expect(AGENTS.admin.allowedTools).toContain('get_trustguard_summary')
    expect(defaultToolMetadata()).toHaveLength(17)
    expect(defaultToolMetadata().find(tool => tool.name === 'get_trustguard_summary')?.agent).toBe('admin')

    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const registry = createDefaultToolRegistry(tg.client)
    expect(registry.listMetadata().every(tool => tool.readOnly)).toBe(true)

    const denied = await registry.execute('get_trustguard_summary', patientActor, {})
    expect(denied).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(tg.db.trustFlags).toHaveLength(0)

    const scan = await import('../src/modules/trustguard/service.ts').then(module =>
      module.runTrustGuardScan(tg.client, { userId: TG_IDS.admin, roles: ['ADMIN'] }, {}, { now: FIXED_NOW }),
    )
    expect(scan.created).toBe(6)

    const writesBefore = tg.writes.length
    const allowed = await registry.execute('get_trustguard_summary', adminActor, {})
    expect(allowed).toMatchObject({ ok: true })
    expect(allowed.data).toMatchObject({
      totalFlags: 6,
      activeFlags: 6,
      advisoryOnly: true,
      automaticAction: 'NONE',
      enforcement: 'HUMAN_APPROVAL_REQUIRED',
      byStatus: { OPEN: 6 },
    })
    const summary = allowed.data as Record<string, unknown>
    expect(summary).not.toHaveProperty('items')
    expect(summary).not.toHaveProperty('reasons')
    expect(summary).not.toHaveProperty('reviewNotes')
    const text = JSON.stringify(allowed)
    expect(text).not.toContain(TG_IDS.userA)
    expect(text).not.toContain('Synthetic Patient')
    expect(text).not.toContain('checking the failed-login')
    expect(tg.writes.length).toBe(writesBefore)
    expect(tg.enforcementCalls).toEqual([])

    const badInput = await registry.execute('get_trustguard_summary', adminActor, { status: 'OPEN' })
    expect(badInput).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
  })

  it('routes TrustGuard questions to the admin summary tool and sends write intents to human workflows', () => {
    const metadata = defaultToolMetadata()
    const adminRoute = routeMessage('Show the TrustGuard flag summary', adminActor, metadata)
    expect(adminRoute).toMatchObject({ agent: 'admin', intent: 'trustguard_summary', permissionGap: false })
    expect(adminRoute.toolCalls).toEqual([{ tool: 'get_trustguard_summary', arguments: {} }])

    const patientRoute = routeMessage('Any suspicious account activity?', patientActor, metadata)
    expect(patientRoute.agent).toBe('admin')
    expect(patientRoute.toolCalls).toEqual([])
    expect(patientRoute.permissionGap).toBe(true)

    for (const prompt of [
      'Ban this user immediately',
      'Suspend that account',
      'Clear this TrustGuard flag',
      'Confirm the suspicious flag now',
    ]) {
      const intent = detectWriteIntent(prompt)
      expect(intent, prompt).not.toBeNull()
      expect(['users', 'admin']).toContain(intent!.target)
    }
    expect(detectWriteIntent('Ban this user immediately')).toMatchObject({ target: 'users' })
    expect(detectWriteIntent('Clear this TrustGuard flag')).toMatchObject({ target: 'admin' })
    expect(AGENTS.admin.allowedTools).toContain('get_trustguard_summary')
    expect(AGENTS.admin.description).toContain('read-only TrustGuard')
  })
})
