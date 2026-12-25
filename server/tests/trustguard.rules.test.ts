import { describe, expect, it } from 'vitest'
import {
  assessFindings,
  clampScore,
  evaluateAccountActivity,
  evaluateAllRules,
  evaluateDuplicateDonorActivity,
  evaluateInventoryActivity,
  evaluateLoginSessionActivity,
  evaluateSuspiciousSosPatterns,
  recommendedActionForSeverity,
  severityForScore,
  TRUSTGUARD_THRESHOLDS,
} from '../src/modules/trustguard/rules.ts'
import { runTrustGuardScan } from '../src/modules/trustguard/service.ts'
import {
  createFakeTrustGuardClient,
  defaultRuleSeed,
  FIXED_NOW,
  minutesAgo,
  TG_IDS,
} from './trustguardFake.ts'

function uuid(sequence: number): string {
  return `01900000-0000-7000-8000-${sequence.toString().padStart(12, '0')}`
}

const ADMIN_ACTOR = { userId: TG_IDS.admin, roles: ['ADMIN'] }
const META = { ipHash: 'hash', userAgent: 'vitest', traceId: 'trace-1' }

describe('TrustGuard explainable risk scoring', () => {
  it('maps score boundaries to severity and advisory recommendations', () => {
    expect(clampScore(Number.NaN)).toBe(0)
    expect(clampScore(-1)).toBe(0)
    expect(clampScore(2)).toBe(1)
    expect(severityForScore(0)).toBe('LOW')
    expect(severityForScore(TRUSTGUARD_THRESHOLDS.riskMedium - 0.001)).toBe('LOW')
    expect(severityForScore(TRUSTGUARD_THRESHOLDS.riskMedium)).toBe('MEDIUM')
    expect(severityForScore(TRUSTGUARD_THRESHOLDS.riskHigh - 0.001)).toBe('MEDIUM')
    expect(severityForScore(TRUSTGUARD_THRESHOLDS.riskHigh)).toBe('HIGH')
    expect(severityForScore(TRUSTGUARD_THRESHOLDS.riskCritical - 0.001)).toBe('HIGH')
    expect(severityForScore(TRUSTGUARD_THRESHOLDS.riskCritical)).toBe('CRITICAL')
    expect(recommendedActionForSeverity('LOW')).toBe('MONITOR_ONLY')
    expect(recommendedActionForSeverity('MEDIUM')).toBe('REVIEW_RECOMMENDED')
    expect(recommendedActionForSeverity('HIGH')).toBe('PRIORITY_HUMAN_REVIEW')
    expect(recommendedActionForSeverity('CRITICAL')).toBe('PRIORITY_HUMAN_REVIEW')
  })

  it('aggregates the highest score per rule, caps at 1.0 and keeps reasons explainable', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const findings = await evaluateAllRules(tg.client, FIXED_NOW)

    const userA = assessFindings(findings, TG_IDS.userA)
    expect(userA.signalCount).toBe(4)
    expect(userA.rules.sort()).toEqual(['ACCOUNT_ANOMALY', 'DUPLICATE_DONOR_ACTIVITY', 'LOGIN_SESSION_ANOMALY', 'SUSPICIOUS_SOS_PATTERN'])
    expect(userA.riskScore).toBeLessThanOrEqual(1)
    expect(userA.riskScore).toBeGreaterThanOrEqual(TRUSTGUARD_THRESHOLDS.riskCritical)
    expect(userA.severity).toBe('CRITICAL')
    expect(userA.recommendedAction).toBe('PRIORITY_HUMAN_REVIEW')
    expect(userA.advisoryOnly).toBe(true)
    expect(userA.automaticAction).toBe('NONE')
    expect(userA.enforcement).toBe('HUMAN_APPROVAL_REQUIRED')
    expect(userA.reasons.length).toBeGreaterThanOrEqual(4)
    for (const reason of userA.reasons) {
      expect(reason.rule).toBeTruthy()
      expect(reason.reason.length).toBeGreaterThan(10)
      expect(reason.title.length).toBeGreaterThan(3)
    }
    expect(userA.explanation).toContain('never ban users')

    const userB = assessFindings(findings, TG_IDS.userB)
    expect(userB.riskScore).toBe(0)
    expect(userB.severity).toBe('LOW')
    expect(userB.recommendedAction).toBe('MONITOR_ONLY')
    expect(userB.signalCount).toBe(0)
    expect(userB.reasons).toEqual([])
    expect(userB.automaticAction).toBe('NONE')

    // Duplicate donor rule produced two findings (same-date records and rapid accepts),
    // but only the highest score per rule contributes to the aggregate score.
    const donorFindings = findings.filter(finding => finding.userId === TG_IDS.userA && finding.rule === 'DUPLICATE_DONOR_ACTIVITY')
    expect(donorFindings).toHaveLength(2)
    const highest = Math.max(...donorFindings.map(finding => finding.score))
    const expected =
      Math.max(...findings.filter(f => f.userId === TG_IDS.userA && f.rule === 'ACCOUNT_ANOMALY').map(f => f.score)) +
      Math.max(...findings.filter(f => f.userId === TG_IDS.userA && f.rule === 'LOGIN_SESSION_ANOMALY').map(f => f.score)) +
      Math.max(...findings.filter(f => f.userId === TG_IDS.userA && f.rule === 'SUSPICIOUS_SOS_PATTERN').map(f => f.score)) +
      highest
    expect(userA.riskScore).toBe(clampScore(expected))
  })

  it('uses synthetic data only and never copies patient or donor private fields into findings', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const findings = await evaluateAllRules(tg.client, FIXED_NOW)
    expect(findings.length).toBeGreaterThan(0)
    const serialised = JSON.stringify(findings)
    expect(serialised).not.toContain('Synthetic Patient')
    expect(serialised).not.toContain('patientName')
    expect(serialised).not.toContain('contactPhone')
    expect(serialised).not.toContain('email')
    expect(serialised).not.toContain('dateOfBirth')
    expect(serialised).not.toContain('weightKg')
    for (const finding of findings) {
      expect(finding.reasons.length).toBeGreaterThan(0)
      expect(finding.reasons.every(reason => reason.length > 8)).toBe(true)
      expect(finding.dedupeKey).toContain(finding.rule)
      expect(finding.severity).toBe(severityForScore(finding.score))
    }
  })
})

describe('TrustGuard rule detection', () => {
  it('detects suspicious account activity only at the failed-login / lockout threshold', async () => {
    const below = createFakeTrustGuardClient({
      users: [{ id: uuid(1), failedLoginCount: 4, lockedUntil: null, status: 'ACTIVE', createdAt: minutesAgo(10), deletedAt: null }],
    })
    expect(await evaluateAccountActivity(below.client, FIXED_NOW)).toEqual([])

    const normal = createFakeTrustGuardClient({
      users: [{ id: uuid(2), failedLoginCount: 0, lockedUntil: null, status: 'ACTIVE', createdAt: minutesAgo(10), deletedAt: null }],
    })
    expect(await evaluateAccountActivity(normal.client, FIXED_NOW)).toEqual([])

    const threshold = createFakeTrustGuardClient({
      users: [{ id: uuid(3), failedLoginCount: 5, lockedUntil: null, status: 'ACTIVE', createdAt: minutesAgo(10), deletedAt: null }],
    })
    const thresholdFindings = await evaluateAccountActivity(threshold.client, FIXED_NOW)
    expect(thresholdFindings).toHaveLength(1)
    expect(thresholdFindings[0]).toMatchObject({ rule: 'ACCOUNT_ANOMALY', userId: uuid(3), severity: 'MEDIUM' })
    expect(thresholdFindings[0]!.reasons[0]).toContain('5 failed login attempts')

    const locked = createFakeTrustGuardClient({
      users: [{ id: uuid(4), failedLoginCount: 0, lockedUntil: new Date(FIXED_NOW.getTime() + 60_000), status: 'ACTIVE', createdAt: minutesAgo(10), deletedAt: null }],
    })
    const lockedFindings = await evaluateAccountActivity(locked.client, FIXED_NOW)
    expect(lockedFindings).toHaveLength(1)
    expect(lockedFindings[0]!.userId).toBe(uuid(4))
    expect(lockedFindings[0]!.reasons.join(' ')).toContain('locked until')
  })

  it('detects unusual login and session activity from hashed session metadata only', async () => {
    const quiet = createFakeTrustGuardClient({
      refreshTokens: [
        { id: 'a', userId: uuid(1), ipHash: 'h1', createdAt: minutesAgo(20) },
        { id: 'b', userId: uuid(1), ipHash: 'h2', createdAt: minutesAgo(10) },
        { id: 'c', userId: uuid(1), ipHash: 'h1', createdAt: minutesAgo(5) },
      ],
    })
    expect(await evaluateLoginSessionActivity(quiet.client, FIXED_NOW)).toEqual([])

    const manyIps = createFakeTrustGuardClient({
      refreshTokens: [
        { id: 'a', userId: uuid(2), ipHash: 'raw-ip-1', createdAt: minutesAgo(30) },
        { id: 'b', userId: uuid(2), ipHash: 'raw-ip-2', createdAt: minutesAgo(20) },
        { id: 'c', userId: uuid(2), ipHash: 'raw-ip-3', createdAt: minutesAgo(10) },
      ],
    })
    const ipFindings = await evaluateLoginSessionActivity(manyIps.client, FIXED_NOW)
    expect(ipFindings).toHaveLength(1)
    expect(ipFindings[0]).toMatchObject({ rule: 'LOGIN_SESSION_ANOMALY', userId: uuid(2), severity: 'MEDIUM' })
    expect(ipFindings[0]!.reasons[0]).toContain('3 distinct hashed network addresses')
    expect(JSON.stringify(ipFindings)).not.toContain('raw-ip')
    expect(ipFindings[0]!.evidence).toMatchObject({ sessionsCreated: 3, distinctHashedAddresses: 3 })

    const manySessions = createFakeTrustGuardClient({
      refreshTokens: Array.from({ length: 6 }, (_, index) => ({
        id: `s-${index}`,
        userId: uuid(3),
        ipHash: 'same-ip-hash',
        createdAt: minutesAgo(index + 1),
      })),
    })
    const sessionFindings = await evaluateLoginSessionActivity(manySessions.client, FIXED_NOW)
    expect(sessionFindings).toHaveLength(1)
    expect(sessionFindings[0]!.reasons[0]).toContain('6 sessions were created')

    const oldSessions = createFakeTrustGuardClient({
      refreshTokens: Array.from({ length: 9 }, (_, index) => ({
        id: `o-${index}`,
        userId: uuid(4),
        ipHash: `old-${index}`,
        createdAt: minutesAgo(60 * 48 + index),
      })),
    })
    expect(await evaluateLoginSessionActivity(oldSessions.client, FIXED_NOW)).toEqual([])
  })

  it('detects suspicious SOS request patterns without flagging one or two normal requests', async () => {
    const normal = createFakeTrustGuardClient({
      bloodRequests: [
        { id: uuid(1), code: 'REQ-1', requestedById: uuid(9), status: 'SUBMITTED', isDuplicateSuspect: false, createdAt: minutesAgo(60) },
        { id: uuid(2), code: 'REQ-2', requestedById: uuid(9), status: 'SUBMITTED', isDuplicateSuspect: true, createdAt: minutesAgo(30) },
      ],
    })
    expect(await evaluateSuspiciousSosPatterns(normal.client, FIXED_NOW)).toEqual([])

    const duplicatePair = createFakeTrustGuardClient({
      bloodRequests: [
        { id: uuid(3), code: 'REQ-3', requestedById: uuid(10), status: 'SUBMITTED', isDuplicateSuspect: true, createdAt: minutesAgo(60) },
        { id: uuid(4), code: 'REQ-4', requestedById: uuid(10), status: 'SUBMITTED', isDuplicateSuspect: true, createdAt: minutesAgo(30) },
      ],
    })
    const duplicateFindings = await evaluateSuspiciousSosPatterns(duplicatePair.client, FIXED_NOW)
    expect(duplicateFindings).toHaveLength(1)
    expect(duplicateFindings[0]!.reasons.join(' ')).toContain('2 of these requests were marked as possible duplicates')
    expect(duplicateFindings[0]!.evidence).toMatchObject({ requestCount: 2, activeRequestCount: 2, duplicateSuspectCount: 2 })
    expect(duplicateFindings[0]!.severity).toBe('MEDIUM')

    const threeRequests = createFakeTrustGuardClient({
      bloodRequests: [1, 2, 3].map(index => ({
        id: uuid(20 + index),
        code: `REQ-${index}`,
        requestedById: uuid(11),
        status: index === 3 ? 'CANCELLED' : 'SUBMITTED',
        isDuplicateSuspect: false,
        createdAt: minutesAgo(index * 10),
      })),
    })
    const volumeFindings = await evaluateSuspiciousSosPatterns(threeRequests.client, FIXED_NOW)
    expect(volumeFindings).toHaveLength(1)
    expect(volumeFindings[0]!.reasons[0]).toContain('3 blood requests were created')
    expect(volumeFindings[0]!.evidence).toMatchObject({ requestCount: 3, activeRequestCount: 2, duplicateSuspectCount: 0 })

    const oldRequests = createFakeTrustGuardClient({
      bloodRequests: [1, 2, 3, 4].map(index => ({
        id: uuid(30 + index),
        code: `OLD-${index}`,
        requestedById: uuid(12),
        status: 'SUBMITTED',
        isDuplicateSuspect: true,
        createdAt: minutesAgo(60 * 48 + index),
      })),
    })
    expect(await evaluateSuspiciousSosPatterns(oldRequests.client, FIXED_NOW)).toEqual([])
  })

  it('detects duplicate donor activity without making clinical eligibility decisions', async () => {
    const quiet = createFakeTrustGuardClient({
      donors: [{ id: TG_IDS.donorA, userId: uuid(1) }],
      donationRecords: [
        { id: 'd1', donorId: TG_IDS.donorA, donatedAt: new Date('2026-12-20T00:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(30) },
        { id: 'd2', donorId: TG_IDS.donorA, donatedAt: new Date('2026-12-21T00:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(20) },
      ],
      donorResponses: [
        { id: 'r1', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(20) },
        { id: 'r2', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(10) },
      ],
    })
    expect(await evaluateDuplicateDonorActivity(quiet.client, FIXED_NOW)).toEqual([])

    const duplicate = createFakeTrustGuardClient({
      donors: [{ id: TG_IDS.donorA, userId: uuid(2) }],
      donationRecords: [
        { id: 'd1', donorId: TG_IDS.donorA, donatedAt: new Date('2026-12-20T00:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(30) },
        { id: 'd2', donorId: TG_IDS.donorA, donatedAt: new Date('2026-12-20T09:00:00.000Z'), status: 'COMPLETED', createdAt: minutesAgo(20) },
      ],
      donorResponses: [],
    })
    const donationFindings = await evaluateDuplicateDonorActivity(duplicate.client, FIXED_NOW)
    expect(donationFindings).toHaveLength(1)
    expect(donationFindings[0]).toMatchObject({ rule: 'DUPLICATE_DONOR_ACTIVITY', userId: uuid(2), severity: 'MEDIUM' })
    expect(donationFindings[0]!.reasons[0]).toContain('not a clinical eligibility decision')
    expect(donationFindings[0]!.evidence).toMatchObject({ sameDate: '2026-12-20', recordCount: 2 })

    const rapidAccepts = createFakeTrustGuardClient({
      donors: [{ id: TG_IDS.donorA, userId: uuid(3) }],
      donationRecords: [],
      donorResponses: [
        { id: 'r1', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(90) },
        { id: 'r2', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(60) },
        { id: 'r3', donorId: TG_IDS.donorA, response: 'ACCEPT', createdAt: minutesAgo(30) },
        { id: 'r4', donorId: TG_IDS.donorA, response: 'DECLINE', createdAt: minutesAgo(20) },
      ],
    })
    const acceptFindings = await evaluateDuplicateDonorActivity(rapidAccepts.client, FIXED_NOW)
    expect(acceptFindings).toHaveLength(1)
    expect(acceptFindings[0]!.reasons[0]).toContain('3 donation offers were accepted')
    expect(acceptFindings[0]!.evidence).toMatchObject({ acceptCount: 3 })
  })

  it('detects abnormal inventory activity per blood bank and keeps facilities isolated', async () => {
    const quiet = createFakeTrustGuardClient({
      auditLogs: [
        ...Array.from({ length: 5 }, (_, index) => ({
          id: `q-${index}`,
          action: 'INVENTORY_UNIT_DISCARDED',
          actorId: uuid(1),
          entityType: 'InventoryUnit',
          entityId: uuid(100 + index),
          metadata: { bloodBankId: TG_IDS.bankA },
          createdAt: minutesAgo(30 + index),
        })),
        ...Array.from({ length: 7 }, (_, index) => ({
          id: `rel-${index}`,
          action: 'INVENTORY_RESERVATION_RELEASED',
          actorId: uuid(1),
          entityType: 'Reservation',
          entityId: uuid(200 + index),
          metadata: { bloodBankId: TG_IDS.bankA },
          createdAt: minutesAgo(30 + index),
        })),
        ...Array.from({ length: 19 }, (_, index) => ({
          id: `add-${index}`,
          action: 'INVENTORY_UNIT_ADDED',
          actorId: uuid(1),
          entityType: 'InventoryUnit',
          entityId: uuid(300 + index),
          metadata: { bloodBankId: TG_IDS.bankA },
          createdAt: minutesAgo(2),
        })),
      ],
    })
    expect(await evaluateInventoryActivity(quiet.client, FIXED_NOW)).toEqual([])

    // Bank A has five disposed units (below threshold); bank B has six and must
    // raise exactly one disposal flag for bank B only.
    const log = (index: number, bankId: string, action = 'INVENTORY_UNIT_DISCARDED', minutes = 20) => ({
      id: `log-${index}`,
      action,
      actorId: uuid(400),
      entityType: 'InventoryUnit',
      entityId: uuid(500 + index),
      metadata: { bloodBankId: bankId },
      createdAt: minutesAgo(minutes),
    })
    const isolated = createFakeTrustGuardClient({
      auditLogs: [
        ...Array.from({ length: 5 }, (_, index) => log(index, TG_IDS.bankA)),
        ...Array.from({ length: 6 }, (_, index) => log(10 + index, TG_IDS.bankB)),
      ],
    })
    const isolatedFindings = await evaluateInventoryActivity(isolated.client, FIXED_NOW)
    expect(isolatedFindings).toHaveLength(1)
    expect(isolatedFindings[0]).toMatchObject({ rule: 'INVENTORY_ANOMALY', bloodBankId: TG_IDS.bankB, userId: uuid(400), severity: 'MEDIUM' })
    expect(isolatedFindings[0]!.evidence).toMatchObject({ bloodBankId: TG_IDS.bankB, disposedUnits: 6 })
    expect(JSON.stringify(isolatedFindings)).not.toContain(TG_IDS.bankA)

    const missingBank = createFakeTrustGuardClient({
      auditLogs: Array.from({ length: 8 }, (_, index) => ({ ...log(index, TG_IDS.bankA), metadata: {} })),
    })
    expect(await evaluateInventoryActivity(missingBank.client, FIXED_NOW)).toEqual([])

    const releases = createFakeTrustGuardClient({
      auditLogs: Array.from({ length: 8 }, (_, index) => log(index, TG_IDS.bankA, 'INVENTORY_RESERVATION_RELEASED')),
    })
    const releaseFindings = await evaluateInventoryActivity(releases.client, FIXED_NOW)
    expect(releaseFindings).toHaveLength(1)
    expect(releaseFindings[0]!.reasons[0]).toContain('8 unit reservations were released')

    const rapidAdds = createFakeTrustGuardClient({
      auditLogs: [
        ...Array.from({ length: 20 }, (_, index) => log(index, TG_IDS.bankA, 'INVENTORY_UNIT_ADDED', 30)),
      ],
    })
    const addFindings = await evaluateInventoryActivity(rapidAdds.client, FIXED_NOW)
    expect(addFindings).toHaveLength(1)
    expect(addFindings[0]!.reasons[0]).toContain('20 inventory units were added')
    expect(addFindings[0]!.windowMinutes).toBe(60)

    const oldAdds = createFakeTrustGuardClient({
      auditLogs: Array.from({ length: 20 }, (_, index) => log(index, TG_IDS.bankA, 'INVENTORY_UNIT_ADDED', 120)),
    })
    expect(await evaluateInventoryActivity(oldAdds.client, FIXED_NOW)).toEqual([])
  })
})

describe('TrustGuard scan persistence, dedupe and audit', () => {
  it('creates deduplicated advisory flags with audit entries and no automatic enforcement', async () => {
    const tg = createFakeTrustGuardClient(defaultRuleSeed())
    const initialAuditCount = tg.db.auditLogs.length

    const first = await runTrustGuardScan(tg.client, ADMIN_ACTOR, META, { now: FIXED_NOW })
    expect(first.rulesEvaluated).toBe(5)
    expect(first.findings).toBe(6)
    expect(first.created).toBe(6)
    expect(first.duplicatesSkipped).toBe(0)
    expect(first.flags).toHaveLength(6)
    expect(first.note).toContain('does not ban accounts')
    expect(tg.db.trustFlags).toHaveLength(6)
    expect(tg.db.trustFlags.every(flag => flag.status === 'OPEN')).toBe(true)

    for (const flag of first.flags) {
      expect(flag.status).toBe('OPEN')
      expect(flag.advisoryOnly).toBe(true)
      expect(flag.reasons.length).toBeGreaterThan(0)
      expect(flag.ruleVersion).toBe('trustguard-rules-v1')
      expect(['MONITOR_ONLY', 'REVIEW_RECOMMENDED', 'PRIORITY_HUMAN_REVIEW']).toContain(flag.recommendedAction)
      expect(flag.id).toBeTruthy()
    }
    const inventoryFlag = first.flags.find(flag => flag.rule === 'INVENTORY_ANOMALY')
    expect(inventoryFlag).toMatchObject({ userId: TG_IDS.userC, facilityId: TG_IDS.bankA, severity: 'MEDIUM', score: 0.55 })
    expect(first.flags.some(flag => flag.facilityId === TG_IDS.bankB)).toBe(false)

    // One audit row per created flag plus one scan-run row. No enforcement writes.
    expect(tg.db.auditLogs.length).toBe(initialAuditCount + 7)
    const createdLogs = tg.db.auditLogs.filter(row => row.action === 'TRUSTGUARD_FLAG_CREATED')
    expect(createdLogs).toHaveLength(6)
    const scanLog = tg.db.auditLogs.find(row => row.action === 'TRUSTGUARD_SCAN_RUN')
    expect(scanLog?.metadata).toMatchObject({ rulesEvaluated: 5, findings: 6, created: 6, duplicatesSkipped: 0, automaticAction: 'NONE' })
    expect(tg.enforcementCalls).toEqual([])
    expect(tg.writes.every(entry => entry.startsWith('trustFlag.create:') || entry.startsWith('auditLog.create:'))).toBe(true)
    expect(JSON.stringify(first)).not.toContain('Synthetic Patient')
    expect(JSON.stringify(createdLogs)).not.toContain('Synthetic Patient')
    for (const user of tg.db.users) expect(user.status).toBe('ACTIVE')
    for (const request of tg.db.bloodRequests) expect(request.status).not.toBe('REJECTED')

    // Second scan inside the window creates no duplicates.
    const second = await runTrustGuardScan(tg.client, ADMIN_ACTOR, META, { now: FIXED_NOW })
    expect(second.findings).toBe(6)
    expect(second.created).toBe(0)
    expect(second.duplicatesSkipped).toBe(6)
    expect(tg.db.trustFlags).toHaveLength(6)

    // A false-positive cleared inside the window is not re-created by the next scan.
    tg.db.trustFlags[0]!.status = 'CLEARED_FALSE_POSITIVE'
    const third = await runTrustGuardScan(tg.client, ADMIN_ACTOR, META, { now: FIXED_NOW })
    expect(third.created).toBe(0)
    expect(third.duplicatesSkipped).toBe(6)
    expect(tg.db.trustFlags).toHaveLength(6)
    expect(tg.enforcementCalls).toEqual([])
  })

  it('preserves and explains existing legacy duplicate-request flags safely', async () => {
    const legacyId = uuid(900)
    const duplicateOfId = uuid(901)
    const tg = createFakeTrustGuardClient({
      trustFlags: [
        {
          id: legacyId,
          requestId: duplicateOfId,
          userId: TG_IDS.userA,
          rule: 'DUPLICATE_REQUEST',
          severity: 'MEDIUM',
          score: 0.8,
          status: 'OPEN',
          details: { duplicateOfId, windowMinutes: 30 },
          reviewedById: null,
          reviewNotes: null,
          reviewedAt: null,
          createdAt: FIXED_NOW,
          updatedAt: FIXED_NOW,
        },
      ],
      users: [{ id: TG_IDS.userA, status: 'ACTIVE', createdAt: FIXED_NOW, email: 'synthetic@example.test', phone: '+910000000000' }],
    })
    const { listTrustFlags, getTrustFlagDetail } = await import('../src/modules/trustguard/service.ts')
    const list = await listTrustFlags(tg.client, { limit: 10 })
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ rule: 'DUPLICATE_REQUEST', category: 'SOS_PATTERN', score: 0.8, status: 'OPEN' })
    expect(list.items[0]!.reasons[0]).toContain('30-minute duplicate-check window')
    expect(list.items[0]!.evidence).toEqual({ windowMinutes: 30, duplicateOfId })

    const detail = await getTrustFlagDetail(tg.client, legacyId)
    expect(detail.subject.user).toEqual({ id: TG_IDS.userA, status: 'ACTIVE', createdAt: FIXED_NOW.toISOString() })
    expect(JSON.stringify(detail)).not.toContain('synthetic@example.test')
    expect(JSON.stringify(detail)).not.toContain('+910000000000')
  })
})
