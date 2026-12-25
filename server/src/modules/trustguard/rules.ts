import type { PrismaClient } from '../../generated/prisma/client.ts'

// ---------------------------------------------------------------------------
// TrustGuard detection rules and explainable risk scoring.
//
// Every rule reads existing operational tables read-only. No rule changes a
// user, request, inventory unit or session. Findings are advisory signals for
// human review only: they never prove fraud and never make a clinical decision.
// ---------------------------------------------------------------------------

export const TRUSTGUARD_RULE_VERSION = 'trustguard-rules-v1'

export const FLAG_STATUSES = ['OPEN', 'UNDER_REVIEW', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED', 'ESCALATED'] as const
export type FlagStatusValue = (typeof FLAG_STATUSES)[number]

export const FLAG_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const
export type FlagSeverityValue = (typeof FLAG_SEVERITIES)[number]

export const ACTIVE_FLAG_STATUSES: readonly FlagStatusValue[] = ['OPEN', 'UNDER_REVIEW', 'ESCALATED']

export const REVIEW_DECISIONS = ['START_REVIEW', 'ESCALATE', 'CONFIRM', 'CLEAR_FALSE_POSITIVE', 'REOPEN'] as const
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number]

export const RECOMMENDED_ACTIONS = ['MONITOR_ONLY', 'REVIEW_RECOMMENDED', 'PRIORITY_HUMAN_REVIEW'] as const
export type RecommendedAction = (typeof RECOMMENDED_ACTIONS)[number]

export const DETECTION_RULE_IDS = [
  'ACCOUNT_ANOMALY',
  'DUPLICATE_DONOR_ACTIVITY',
  'SUSPICIOUS_SOS_PATTERN',
  'INVENTORY_ANOMALY',
  'LOGIN_SESSION_ANOMALY',
] as const
export type DetectionRuleId = (typeof DETECTION_RULE_IDS)[number]

export type TrustGuardRuleId = DetectionRuleId | 'DUPLICATE_REQUEST'

export type RuleCategory =
  | 'ACCOUNT_ACTIVITY'
  | 'DONOR_ACTIVITY'
  | 'SOS_PATTERN'
  | 'INVENTORY_ACTIVITY'
  | 'LOGIN_SESSION'

export const CATEGORY_LABELS: Record<RuleCategory, string> = {
  ACCOUNT_ACTIVITY: 'Suspicious account activity',
  DONOR_ACTIVITY: 'Duplicate donor activity',
  SOS_PATTERN: 'Suspicious SOS request pattern',
  INVENTORY_ACTIVITY: 'Abnormal blood-bank inventory activity',
  LOGIN_SESSION: 'Unusual login and session activity',
}

/** Explainable thresholds. All are advisory review triggers, not fraud verdicts. */
export const TRUSTGUARD_THRESHOLDS = {
  accountFailedLogins: 5,
  accountFailedLoginsHigh: 10,
  sessionCount: 6,
  sessionDistinctIps: 3,
  sosRequests: 3,
  sosDuplicateSuspects: 2,
  donorDuplicateRecords: 2,
  donorRapidAccepts: 3,
  inventoryDisposedUnits: 6,
  inventoryReservationReleases: 8,
  inventoryRapidUnitAdds: 20,
  riskMedium: 0.35,
  riskHigh: 0.6,
  riskCritical: 0.85,
} as const

export interface TrustGuardRuleDefinition {
  id: TrustGuardRuleId
  category: RuleCategory
  categoryLabel: string
  title: string
  description: string
  windowMinutes: number
  threshold: string
  scanEnabled: boolean
  advisoryOnly: true
}

export const TRUSTGUARD_RULES: readonly TrustGuardRuleDefinition[] = [
  {
    id: 'ACCOUNT_ANOMALY',
    category: 'ACCOUNT_ACTIVITY',
    categoryLabel: CATEGORY_LABELS.ACCOUNT_ACTIVITY,
    title: 'Suspicious account activity',
    description:
      'Repeated failed sign-in attempts or an account lockout on one account. A possible credential attack signal; never an automatic ban.',
    windowMinutes: 24 * 60,
    threshold: '5 failed login attempts or an active lockout',
    scanEnabled: true,
    advisoryOnly: true,
  },
  {
    id: 'DUPLICATE_DONOR_ACTIVITY',
    category: 'DONOR_ACTIVITY',
    categoryLabel: CATEGORY_LABELS.DONOR_ACTIVITY,
    title: 'Duplicate donor activity',
    description:
      'Repeated donation records on the same date for one donor profile, or many quick donation-offer acceptances. Administrative duplicate signal only; never a clinical eligibility decision.',
    windowMinutes: 7 * 24 * 60,
    threshold: '2 donation records on the same date, or 3 accepted offers in 24 hours',
    scanEnabled: true,
    advisoryOnly: true,
  },
  {
    id: 'SUSPICIOUS_SOS_PATTERN',
    category: 'SOS_PATTERN',
    categoryLabel: CATEGORY_LABELS.SOS_PATTERN,
    title: 'Suspicious SOS request pattern',
    description:
      'High request creation volume or repeated duplicate-suspect requests from one account in 24 hours. Never rejects or cancels a request; a human reviewer decides.',
    windowMinutes: 24 * 60,
    threshold: '3 requests in 24 hours, or 2 duplicate-suspect requests in 24 hours',
    scanEnabled: true,
    advisoryOnly: true,
  },
  {
    id: 'INVENTORY_ANOMALY',
    category: 'INVENTORY_ACTIVITY',
    categoryLabel: CATEGORY_LABELS.INVENTORY_ACTIVITY,
    title: 'Abnormal blood-bank inventory activity',
    description:
      'A burst of unit discard/quarantine actions, reservation releases, or rapid unit entry for one blood bank. Advisory only; stock and clinical decisions stay with authorised staff.',
    windowMinutes: 24 * 60,
    threshold: '6 disposed units in 24 hours, 8 reservation releases in 24 hours, or 20 units added in 1 hour',
    scanEnabled: true,
    advisoryOnly: true,
  },
  {
    id: 'LOGIN_SESSION_ANOMALY',
    category: 'LOGIN_SESSION',
    categoryLabel: CATEGORY_LABELS.LOGIN_SESSION,
    title: 'Unusual login and session activity',
    description:
      'Many sessions created in 24 hours from one account, or sessions opened from several distinct hashed network addresses. Advisory only; raw IP addresses and device strings are never stored in a flag.',
    windowMinutes: 24 * 60,
    threshold: '6 sessions in 24 hours, or 3 distinct hashed network addresses in 24 hours',
    scanEnabled: true,
    advisoryOnly: true,
  },
  {
    id: 'DUPLICATE_REQUEST',
    category: 'SOS_PATTERN',
    categoryLabel: CATEGORY_LABELS.SOS_PATTERN,
    title: 'Duplicate SOS request (existing rule)',
    description:
      'Existing rule from SOS creation: a similar active request was found in the duplicate-check window. Kept for continuity of existing flags.',
    windowMinutes: 30,
    threshold: 'Similar active request in the existing duplicate-check window',
    scanEnabled: false,
    advisoryOnly: true,
  },
] as const

const RULE_BY_ID = new Map<TrustGuardRuleId, TrustGuardRuleDefinition>(TRUSTGUARD_RULES.map(rule => [rule.id, rule]))

export function getRuleDefinition(rule: string): TrustGuardRuleDefinition {
  const known = RULE_BY_ID.get(rule as TrustGuardRuleId)
  if (known) return known
  return {
    id: 'DUPLICATE_REQUEST',
    category: 'SOS_PATTERN',
    categoryLabel: CATEGORY_LABELS.SOS_PATTERN,
    title: 'TrustGuard flag',
    description: 'An advisory flag with no stored rule description.',
    windowMinutes: 0,
    threshold: 'Stored rule metadata is not available.',
    scanEnabled: false,
    advisoryOnly: true,
  }
}

export interface TrustGuardRuleMetaInput {
  rule: string
  title?: string
  category?: RuleCategory
  categoryLabel?: string
  description?: string
  windowMinutes?: number
  threshold?: string
  scanEnabled?: boolean
  advisoryOnly: true
}

/** All rules, including the legacy duplicate-request rule, for admin catalogues. */
export function listRuleDefinitions(): TrustGuardRuleMetaInput[] {
  return TRUSTGUARD_RULES.map(rule => ({
    rule: rule.id,
    title: rule.title,
    category: rule.category,
    categoryLabel: rule.categoryLabel,
    description: rule.description,
    windowMinutes: rule.windowMinutes,
    threshold: rule.threshold,
    scanEnabled: rule.scanEnabled,
    advisoryOnly: true,
  }))
}

// ---------------------------------------------------------------------------
// Score helpers
// ---------------------------------------------------------------------------

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000
}

export function severityForScore(score: number): FlagSeverityValue {
  const safe = clampScore(score)
  if (safe >= TRUSTGUARD_THRESHOLDS.riskCritical) return 'CRITICAL'
  if (safe >= TRUSTGUARD_THRESHOLDS.riskHigh) return 'HIGH'
  if (safe >= TRUSTGUARD_THRESHOLDS.riskMedium) return 'MEDIUM'
  return 'LOW'
}

export function recommendedActionForSeverity(severity: FlagSeverityValue): RecommendedAction {
  if (severity === 'HIGH' || severity === 'CRITICAL') return 'PRIORITY_HUMAN_REVIEW'
  if (severity === 'MEDIUM') return 'REVIEW_RECOMMENDED'
  return 'MONITOR_ONLY'
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export type EvidenceValue = string | number | boolean | null | string[]
export type TrustGuardEvidence = Record<string, EvidenceValue>

export interface TrustGuardFinding {
  rule: DetectionRuleId
  category: RuleCategory
  title: string
  userId: string | null
  requestId: string | null
  bloodBankId: string | null
  dedupeKey: string
  score: number
  severity: FlagSeverityValue
  reasons: string[]
  evidence: TrustGuardEvidence
  windowMinutes: number
}

interface FindingDraft extends Omit<TrustGuardFinding, 'rule' | 'category' | 'title' | 'severity' | 'windowMinutes' | 'score'> {
  score: number
  windowMinutes?: number
}

function makeFinding(rule: DetectionRuleId, draft: FindingDraft): TrustGuardFinding {
  const definition = getRuleDefinition(rule)
  const score = clampScore(draft.score)
  return {
    ...draft,
    rule,
    category: definition.category,
    title: definition.title,
    severity: severityForScore(score),
    score,
    windowMinutes: draft.windowMinutes ?? definition.windowMinutes,
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function isRecent(date: unknown, cutoff: Date, now: Date): date is Date {
  return date instanceof Date && date.getTime() >= cutoff.getTime() && date.getTime() <= now.getTime() + 60_000
}

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

// ---------------------------------------------------------------------------
// Rule 1: suspicious account activity
// ---------------------------------------------------------------------------

export async function evaluateAccountActivity(client: PrismaClient, now: Date): Promise<TrustGuardFinding[]> {
  const failedThreshold = TRUSTGUARD_THRESHOLDS.accountFailedLogins
  const rows = await client.user.findMany({
    where: {
      deletedAt: null,
      OR: [{ failedLoginCount: { gte: failedThreshold } }, { lockedUntil: { gt: now } }],
    },
    select: { id: true, failedLoginCount: true, lockedUntil: true, status: true, createdAt: true },
    take: 200,
    orderBy: { id: 'asc' },
  })

  const findings: TrustGuardFinding[] = []
  for (const row of rows) {
    // Defensive re-check so a wider read can never flag a normal account.
    const failed = row.failedLoginCount ?? 0
    const locked = row.lockedUntil instanceof Date && row.lockedUntil.getTime() > now.getTime()
    if (failed < failedThreshold && !locked) continue

    const reasons: string[] = []
    let score = 0
    if (failed >= failedThreshold) {
      score += failed >= TRUSTGUARD_THRESHOLDS.accountFailedLoginsHigh ? 0.75 : 0.5 + Math.min(0.2, (failed - failedThreshold) * 0.03)
      reasons.push(
        failed >= TRUSTGUARD_THRESHOLDS.accountFailedLoginsHigh
          ? `${failed} failed login attempts are recorded on this account (high-volume threshold ${TRUSTGUARD_THRESHOLDS.accountFailedLoginsHigh}).`
          : `${failed} failed login attempts are recorded on this account (threshold ${failedThreshold}).`,
      )
    }
    if (locked) {
      score += failed >= failedThreshold ? 0.15 : 0.35
      reasons.push(`The account is locked until ${row.lockedUntil!.toISOString()}.`)
    }

    findings.push(
      makeFinding('ACCOUNT_ANOMALY', {
        userId: row.id,
        requestId: null,
        bloodBankId: null,
        dedupeKey: `ACCOUNT_ANOMALY:user:${row.id}`,
        score: Math.min(0.95, score),
        reasons,
        evidence: {
          failedLoginCount: failed,
          locked: locked,
          lockedUntil: locked ? row.lockedUntil!.toISOString() : null,
          thresholdFailedLogins: failedThreshold,
          accountStatus: row.status,
        },
      }),
    )
  }
  return findings
}

// ---------------------------------------------------------------------------
// Rule 2: unusual login and session activity
// ---------------------------------------------------------------------------

export async function evaluateLoginSessionActivity(client: PrismaClient, now: Date): Promise<TrustGuardFinding[]> {
  const since = new Date(now.getTime() - DAY_MS)
  const tokens = await client.refreshToken.findMany({
    where: { createdAt: { gte: since } },
    select: { id: true, userId: true, ipHash: true, createdAt: true },
    take: 2000,
    orderBy: { createdAt: 'desc' },
  })

  const byUser = new Map<string, { count: number; ips: Set<string> }>()
  for (const token of tokens) {
    if (!isRecent(token.createdAt, since, now)) continue
    const entry = byUser.get(token.userId) ?? { count: 0, ips: new Set<string>() }
    entry.count += 1
    if (typeof token.ipHash === 'string' && token.ipHash.trim().length > 0) entry.ips.add(token.ipHash)
    byUser.set(token.userId, entry)
  }

  const findings: TrustGuardFinding[] = []
  for (const [userId, entry] of byUser) {
    const distinctIps = entry.ips.size
    const count = entry.count
    const ipTriggered = distinctIps >= TRUSTGUARD_THRESHOLDS.sessionDistinctIps
    const volumeTriggered = count >= TRUSTGUARD_THRESHOLDS.sessionCount
    if (!ipTriggered && !volumeTriggered) continue

    const ipScore = ipTriggered ? 0.45 + Math.min(0.2, (distinctIps - TRUSTGUARD_THRESHOLDS.sessionDistinctIps) * 0.05) : 0
    const volumeScore = volumeTriggered ? 0.4 + Math.min(0.2, (count - TRUSTGUARD_THRESHOLDS.sessionCount) * 0.02) : 0
    const score = Math.max(ipScore, volumeScore) + (ipScore > 0 && volumeScore > 0 ? 0.1 : 0)
    const reasons: string[] = []
    if (ipTriggered) {
      reasons.push(`${distinctIps} distinct hashed network addresses opened sessions for this account in the last 24 hours (threshold ${TRUSTGUARD_THRESHOLDS.sessionDistinctIps}).`)
    }
    if (volumeTriggered) {
      reasons.push(`${count} sessions were created for this account in the last 24 hours (threshold ${TRUSTGUARD_THRESHOLDS.sessionCount}).`)
    }

    findings.push(
      makeFinding('LOGIN_SESSION_ANOMALY', {
        userId,
        requestId: null,
        bloodBankId: null,
        dedupeKey: `LOGIN_SESSION_ANOMALY:user:${userId}`,
        score: Math.min(0.95, score),
        reasons,
        evidence: {
          windowHours: 24,
          sessionsCreated: count,
          distinctHashedAddresses: distinctIps,
          thresholdSessions: TRUSTGUARD_THRESHOLDS.sessionCount,
          thresholdDistinctIps: TRUSTGUARD_THRESHOLDS.sessionDistinctIps,
        },
      }),
    )
  }
  return findings
}

// ---------------------------------------------------------------------------
// Rule 3: suspicious SOS request patterns
// ---------------------------------------------------------------------------

export async function evaluateSuspiciousSosPatterns(client: PrismaClient, now: Date): Promise<TrustGuardFinding[]> {
  const since = new Date(now.getTime() - DAY_MS)
  const rows = await client.bloodRequest.findMany({
    where: { createdAt: { gte: since } },
    select: { id: true, code: true, requestedById: true, status: true, isDuplicateSuspect: true, createdAt: true },
    take: 2000,
    orderBy: { createdAt: 'desc' },
  })

  const byUser = new Map<string, typeof rows>()
  for (const row of rows) {
    if (!isRecent(row.createdAt, since, now)) continue
    const list = byUser.get(row.requestedById) ?? []
    list.push(row)
    byUser.set(row.requestedById, list)
  }

  const findings: TrustGuardFinding[] = []
  for (const [userId, list] of byUser) {
    const requestCount = list.length
    const duplicateSuspectCount = list.filter(row => row.isDuplicateSuspect === true).length
    const activeRequestCount = list.filter(row => row.status !== 'CANCELLED' && row.status !== 'EXPIRED').length
    const volumeTriggered = requestCount >= TRUSTGUARD_THRESHOLDS.sosRequests
    const duplicateTriggered = duplicateSuspectCount >= TRUSTGUARD_THRESHOLDS.sosDuplicateSuspects
    if (!volumeTriggered && !duplicateTriggered) continue

    let score = 0.2
    const reasons: string[] = []
    if (volumeTriggered) {
      score += 0.3 + Math.min(0.2, (requestCount - TRUSTGUARD_THRESHOLDS.sosRequests) * 0.03)
      reasons.push(`${requestCount} blood requests were created by this account in the last 24 hours (threshold ${TRUSTGUARD_THRESHOLDS.sosRequests}).`)
    }
    if (duplicateTriggered) {
      score += 0.2 + Math.min(0.15, (duplicateSuspectCount - TRUSTGUARD_THRESHOLDS.sosDuplicateSuspects) * 0.04)
      reasons.push(`${duplicateSuspectCount} of these requests were marked as possible duplicates (threshold ${TRUSTGUARD_THRESHOLDS.sosDuplicateSuspects}).`)
    }
    if (activeRequestCount >= TRUSTGUARD_THRESHOLDS.sosRequests) {
      score += 0.05
      reasons.push(`${activeRequestCount} of these requests are still active and need human review.`)
    }

    findings.push(
      makeFinding('SUSPICIOUS_SOS_PATTERN', {
        userId,
        requestId: null,
        bloodBankId: null,
        dedupeKey: `SUSPICIOUS_SOS_PATTERN:user:${userId}`,
        score: Math.min(0.95, score),
        reasons,
        evidence: {
          windowHours: 24,
          requestCount,
          activeRequestCount,
          duplicateSuspectCount,
          thresholdRequests: TRUSTGUARD_THRESHOLDS.sosRequests,
          thresholdDuplicateSuspects: TRUSTGUARD_THRESHOLDS.sosDuplicateSuspects,
          requestCodes: list.slice(0, 5).map(row => row.code),
        },
      }),
    )
  }
  return findings
}

// ---------------------------------------------------------------------------
// Rule 4: duplicate donor activity signals
// ---------------------------------------------------------------------------

export async function evaluateDuplicateDonorActivity(client: PrismaClient, now: Date): Promise<TrustGuardFinding[]> {
  const sinceWeek = new Date(now.getTime() - 7 * DAY_MS)
  const sinceDay = new Date(now.getTime() - DAY_MS)

  const donations = await client.donationRecord.findMany({
    where: { createdAt: { gte: sinceWeek } },
    select: { id: true, donorId: true, donatedAt: true, status: true, createdAt: true },
    take: 2000,
    orderBy: { createdAt: 'desc' },
  })

  const donationGroups = new Map<string, { donorId: string; date: string; count: number }>()
  for (const record of donations) {
    if (!isRecent(record.createdAt, sinceWeek, now)) continue
    if (!(record.donatedAt instanceof Date)) continue
    const date = utcDay(record.donatedAt)
    const key = `${record.donorId}:${date}`
    const entry = donationGroups.get(key) ?? { donorId: record.donorId, date, count: 0 }
    entry.count += 1
    donationGroups.set(key, entry)
  }

  const accepts = await client.donorResponse.findMany({
    where: { createdAt: { gte: sinceDay }, response: 'ACCEPT' },
    select: { id: true, donorId: true, response: true, createdAt: true },
    take: 2000,
    orderBy: { createdAt: 'desc' },
  })

  const acceptsByDonor = new Map<string, number>()
  for (const response of accepts) {
    if (response.response !== 'ACCEPT') continue
    if (!isRecent(response.createdAt, sinceDay, now)) continue
    acceptsByDonor.set(response.donorId, (acceptsByDonor.get(response.donorId) ?? 0) + 1)
  }

  const donorIds = new Set<string>()
  const rawFindings: Array<{ donorId: string; score: number; reasons: string[]; evidence: TrustGuardEvidence; dedupeKey: string }> = []

  for (const entry of donationGroups.values()) {
    if (entry.count < TRUSTGUARD_THRESHOLDS.donorDuplicateRecords) continue
    donorIds.add(entry.donorId)
    rawFindings.push({
      donorId: entry.donorId,
      score: 0.5 + Math.min(0.3, (entry.count - TRUSTGUARD_THRESHOLDS.donorDuplicateRecords) * 0.1),
      reasons: [
        `${entry.count} donation records for one donor profile share the same donation date (threshold ${TRUSTGUARD_THRESHOLDS.donorDuplicateRecords}). This is a duplicate-record signal, not a clinical eligibility decision.`,
      ],
      evidence: {
        windowDays: 7,
        sameDate: entry.date,
        recordCount: entry.count,
        thresholdRecords: TRUSTGUARD_THRESHOLDS.donorDuplicateRecords,
      },
      dedupeKey: `DUPLICATE_DONOR_ACTIVITY:donor:${entry.donorId}:donation:${entry.date}`,
    })
  }

  for (const [donorId, count] of acceptsByDonor) {
    if (count < TRUSTGUARD_THRESHOLDS.donorRapidAccepts) continue
    donorIds.add(donorId)
    rawFindings.push({
      donorId,
      score: 0.45 + Math.min(0.25, (count - TRUSTGUARD_THRESHOLDS.donorRapidAccepts) * 0.05),
      reasons: [
        `${count} donation offers were accepted by one donor profile in the last 24 hours (threshold ${TRUSTGUARD_THRESHOLDS.donorRapidAccepts}).`,
      ],
      evidence: {
        windowHours: 24,
        acceptCount: count,
        thresholdAccepts: TRUSTGUARD_THRESHOLDS.donorRapidAccepts,
      },
      dedupeKey: `DUPLICATE_DONOR_ACTIVITY:donor:${donorId}:accepts`,
    })
  }

  if (rawFindings.length === 0) return []

  const donorRows = await client.donor.findMany({
    where: { id: { in: [...donorIds] } },
    select: { id: true, userId: true },
  })
  const userByDonor = new Map(donorRows.map(row => [row.id, row.userId]))

  const findings: TrustGuardFinding[] = []
  for (const raw of rawFindings) {
    const userId = userByDonor.get(raw.donorId)
    if (!userId) continue
    findings.push(
      makeFinding('DUPLICATE_DONOR_ACTIVITY', {
        userId,
        requestId: null,
        bloodBankId: null,
        dedupeKey: raw.dedupeKey,
        score: raw.score,
        reasons: raw.reasons,
        evidence: raw.evidence,
      }),
    )
  }
  return findings
}

// ---------------------------------------------------------------------------
// Rule 5: abnormal blood-bank inventory activity
// ---------------------------------------------------------------------------

const INVENTORY_ACTIONS = [
  'INVENTORY_UNIT_ADDED',
  'INVENTORY_UNIT_QUARANTINED',
  'INVENTORY_UNIT_DISCARDED',
  'INVENTORY_RESERVATION_RELEASED',
] as const

type InventoryAction = (typeof INVENTORY_ACTIONS)[number]

interface InventoryLog {
  id: string
  action: InventoryAction
  actorId: string | null
  bloodBankId: string
  entityId: string | null
  createdAt: Date
}

export async function evaluateInventoryActivity(client: PrismaClient, now: Date): Promise<TrustGuardFinding[]> {
  const sinceDay = new Date(now.getTime() - DAY_MS)
  const sinceHour = new Date(now.getTime() - HOUR_MS)
  const logs = await client.auditLog.findMany({
    where: { createdAt: { gte: sinceDay }, action: { in: [...INVENTORY_ACTIONS] } },
    select: { id: true, action: true, actorId: true, entityId: true, metadata: true, createdAt: true },
    take: 2000,
    orderBy: { createdAt: 'desc' },
  })

  const byBank = new Map<string, InventoryLog[]>()
  for (const log of logs) {
    if (!isRecent(log.createdAt, sinceDay, now)) continue
    if (!(INVENTORY_ACTIONS as readonly string[]).includes(log.action)) continue
    const metadata = asRecord(log.metadata)
    const bloodBankId = metadata && typeof metadata.bloodBankId === 'string' ? metadata.bloodBankId : null
    if (!bloodBankId) continue
    const entry: InventoryLog = {
      id: log.id,
      action: log.action as InventoryAction,
      actorId: log.actorId ?? null,
      bloodBankId,
      entityId: log.entityId ?? null,
      createdAt: log.createdAt,
    }
    const list = byBank.get(bloodBankId) ?? []
    list.push(entry)
    byBank.set(bloodBankId, list)
  }

  const findings: TrustGuardFinding[] = []
  for (const [bloodBankId, bankLogs] of byBank) {
    // Disposal signal: distinct units that had a quarantine or discard action.
    const disposalLogs = bankLogs.filter(log => log.action === 'INVENTORY_UNIT_QUARANTINED' || log.action === 'INVENTORY_UNIT_DISCARDED')
    const disposedUnits = new Set(disposalLogs.map(log => log.entityId ?? log.id))
    if (disposedUnits.size >= TRUSTGUARD_THRESHOLDS.inventoryDisposedUnits) {
      const actorCounts = new Map<string, number>()
      for (const log of disposalLogs) {
        if (!log.actorId) continue
        actorCounts.set(log.actorId, (actorCounts.get(log.actorId) ?? 0) + 1)
      }
      let dominantActor: string | null = null
      let dominantCount = 0
      for (const [actorId, count] of actorCounts) {
        if (count > dominantCount) {
          dominantActor = actorId
          dominantCount = count
        }
      }
      const concentrated = Boolean(dominantActor) && dominantCount / disposalLogs.length >= 0.8
      const reasons = [
        `${disposedUnits.size} distinct inventory units had a discard or quarantine action for this blood bank in the last 24 hours (threshold ${TRUSTGUARD_THRESHOLDS.inventoryDisposedUnits}).`,
      ]
      if (concentrated) reasons.push(`${dominantCount} of these ${disposalLogs.length} actions were performed by one account.`)
      findings.push(
        makeFinding('INVENTORY_ANOMALY', {
          userId: concentrated ? dominantActor : null,
          requestId: null,
          bloodBankId,
          dedupeKey: `INVENTORY_ANOMALY:bank:${bloodBankId}:disposal`,
          score: Math.min(0.9, 0.55 + (disposedUnits.size - TRUSTGUARD_THRESHOLDS.inventoryDisposedUnits) * 0.05),
          reasons,
          evidence: {
            windowHours: 24,
            bloodBankId,
            disposedUnits: disposedUnits.size,
            quarantineActions: disposalLogs.filter(log => log.action === 'INVENTORY_UNIT_QUARANTINED').length,
            discardActions: disposalLogs.filter(log => log.action === 'INVENTORY_UNIT_DISCARDED').length,
            singleAccountConcentration: concentrated,
            thresholdDisposedUnits: TRUSTGUARD_THRESHOLDS.inventoryDisposedUnits,
          },
        }),
      )
    }

    // Reservation-release signal.
    const releaseCount = bankLogs.filter(log => log.action === 'INVENTORY_RESERVATION_RELEASED').length
    if (releaseCount >= TRUSTGUARD_THRESHOLDS.inventoryReservationReleases) {
      findings.push(
        makeFinding('INVENTORY_ANOMALY', {
          userId: null,
          requestId: null,
          bloodBankId,
          dedupeKey: `INVENTORY_ANOMALY:bank:${bloodBankId}:releases`,
          score: Math.min(0.85, 0.45 + (releaseCount - TRUSTGUARD_THRESHOLDS.inventoryReservationReleases) * 0.03),
          reasons: [
            `${releaseCount} unit reservations were released for this blood bank in the last 24 hours (threshold ${TRUSTGUARD_THRESHOLDS.inventoryReservationReleases}).`,
          ],
          evidence: {
            windowHours: 24,
            bloodBankId,
            releasedReservations: releaseCount,
            thresholdReservationReleases: TRUSTGUARD_THRESHOLDS.inventoryReservationReleases,
          },
        }),
      )
    }

    // Rapid unit-entry signal in the last hour.
    const addedLastHour = bankLogs.filter(
      log => log.action === 'INVENTORY_UNIT_ADDED' && log.createdAt.getTime() >= sinceHour.getTime(),
    ).length
    if (addedLastHour >= TRUSTGUARD_THRESHOLDS.inventoryRapidUnitAdds) {
      findings.push(
        makeFinding('INVENTORY_ANOMALY', {
          userId: null,
          requestId: null,
          bloodBankId,
          dedupeKey: `INVENTORY_ANOMALY:bank:${bloodBankId}:rapid_adds`,
          score: Math.min(0.8, 0.45 + (addedLastHour - TRUSTGUARD_THRESHOLDS.inventoryRapidUnitAdds) * 0.02),
          reasons: [
            `${addedLastHour} inventory units were added for this blood bank in the last hour (threshold ${TRUSTGUARD_THRESHOLDS.inventoryRapidUnitAdds}).`,
          ],
          evidence: {
            windowMinutes: 60,
            bloodBankId,
            addedUnitsLastHour: addedLastHour,
            thresholdRapidAdds: TRUSTGUARD_THRESHOLDS.inventoryRapidUnitAdds,
          },
          windowMinutes: 60,
        }),
      )
    }
  }
  return findings
}

// ---------------------------------------------------------------------------
// Evaluation and risk aggregation
// ---------------------------------------------------------------------------

export async function evaluateAllRules(
  client: PrismaClient,
  now: Date,
  rules: readonly DetectionRuleId[] = DETECTION_RULE_IDS,
): Promise<TrustGuardFinding[]> {
  const findings: TrustGuardFinding[] = []
  for (const rule of rules) {
    if (rule === 'ACCOUNT_ANOMALY') findings.push(...(await evaluateAccountActivity(client, now)))
    else if (rule === 'LOGIN_SESSION_ANOMALY') findings.push(...(await evaluateLoginSessionActivity(client, now)))
    else if (rule === 'SUSPICIOUS_SOS_PATTERN') findings.push(...(await evaluateSuspiciousSosPatterns(client, now)))
    else if (rule === 'DUPLICATE_DONOR_ACTIVITY') findings.push(...(await evaluateDuplicateDonorActivity(client, now)))
    else if (rule === 'INVENTORY_ANOMALY') findings.push(...(await evaluateInventoryActivity(client, now)))
  }
  return findings
}

export interface RiskReason {
  rule: TrustGuardRuleId
  category: RuleCategory
  title: string
  severity: FlagSeverityValue
  score: number
  reason: string
}

export interface RiskAssessment {
  riskScore: number
  severity: FlagSeverityValue
  recommendedAction: RecommendedAction
  signalCount: number
  rules: TrustGuardRuleId[]
  reasons: RiskReason[]
  advisoryOnly: true
  automaticAction: 'NONE'
  enforcement: 'HUMAN_APPROVAL_REQUIRED'
  explanation: string
}

/**
 * Aggregates the highest contribution per rule for one subject. The result is
 * capped at 1.0 and is advisory: it never triggers an automatic action.
 */
export function assessFindings(findings: readonly TrustGuardFinding[], userId?: string): RiskAssessment {
  const relevant = userId ? findings.filter(finding => finding.userId === userId) : findings
  const highestByRule = new Map<TrustGuardRuleId, TrustGuardFinding>()
  for (const finding of relevant) {
    const existing = highestByRule.get(finding.rule)
    if (!existing || finding.score > existing.score) highestByRule.set(finding.rule, finding)
  }

  let total = 0
  const reasons: RiskReason[] = []
  const rules: TrustGuardRuleId[] = []
  for (const finding of highestByRule.values()) {
    total += finding.score
    rules.push(finding.rule)
    const definition = getRuleDefinition(finding.rule)
    for (const reason of finding.reasons) {
      reasons.push({
        rule: finding.rule,
        category: definition.category,
        title: definition.title,
        severity: finding.severity,
        score: finding.score,
        reason,
      })
    }
  }

  const riskScore = clampScore(total)
  const severity = severityForScore(riskScore)
  return {
    riskScore,
    severity,
    recommendedAction: recommendedActionForSeverity(severity),
    signalCount: highestByRule.size,
    rules,
    reasons,
    advisoryOnly: true,
    automaticAction: 'NONE',
    enforcement: 'HUMAN_APPROVAL_REQUIRED',
    explanation:
      'Risk score is the capped sum of the highest score per rule for this subject. Each reason lists its rule, window and observed counts. Scores are advisory and never ban users, reject SOS requests or decide clinical eligibility.',
  }
}
