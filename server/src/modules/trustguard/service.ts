import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { writeAuditLog, type AuditLogClient } from '../../services/auditLog.ts'
import {
  ACTIVE_FLAG_STATUSES,
  assessFindings,
  CATEGORY_LABELS,
  clampScore,
  evaluateAllRules,
  FLAG_SEVERITIES,
  FLAG_STATUSES,
  getRuleDefinition,
  listRuleDefinitions,
  RECOMMENDED_ACTIONS,
  recommendedActionForSeverity,
  REVIEW_DECISIONS,
  severityForScore,
  TRUSTGUARD_RULE_VERSION,
  type FlagSeverityValue,
  type FlagStatusValue,
  type RecommendedAction,
  type ReviewDecision,
  type RuleCategory,
  type TrustGuardEvidence,
  type TrustGuardRuleId,
} from './rules.ts'
import { ALL_RULE_IDS } from './service-constants.ts'

export { FLAG_SEVERITIES, FLAG_STATUSES, REVIEW_DECISIONS, ALL_RULE_IDS }

export interface TrustGuardActor {
  userId: string
  roles: string[]
}

export interface TrustGuardRequestMeta {
  ipHash?: string | null
  userAgent?: string | null
  traceId?: string | null
}

const FLAG_SELECT = {
  id: true,
  requestId: true,
  userId: true,
  rule: true,
  severity: true,
  score: true,
  status: true,
  details: true,
  reviewedById: true,
  reviewNotes: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
} as const

interface FlagRow {
  id: string
  requestId: string | null
  userId: string | null
  rule: string
  severity: string
  score: unknown
  status: string
  details: unknown
  reviewedById: string | null
  reviewNotes: string | null
  reviewedAt: Date | string | null
  createdAt: Date | string
  updatedAt: Date | string
}

export interface TrustGuardFlagDto {
  id: string
  rule: string
  ruleTitle: string
  category: RuleCategory
  categoryLabel: string
  severity: FlagSeverityValue
  score: number
  status: FlagStatusValue
  userId: string | null
  requestId: string | null
  facilityId: string | null
  reasons: string[]
  evidence: TrustGuardEvidence
  windowMinutes: number | null
  ruleVersion: string | null
  recommendedAction: RecommendedAction
  advisoryOnly: true
  generatedAt: string | null
  reviewedById: string | null
  reviewNotes: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (value && typeof value === 'object' && 'toNumber' in value && typeof (value as { toNumber?: unknown }).toNumber === 'function') {
    const parsed = Number((value as { toNumber: () => number }).toNumber())
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function isFlagStatus(value: unknown): value is FlagStatusValue {
  return typeof value === 'string' && (FLAG_STATUSES as readonly string[]).includes(value)
}

function isSeverity(value: unknown): value is FlagSeverityValue {
  return typeof value === 'string' && (FLAG_SEVERITIES as readonly string[]).includes(value)
}

function safeEvidence(value: unknown): TrustGuardEvidence {
  const record = asRecord(value)
  if (!record) return {}
  const out: TrustGuardEvidence = {}
  for (const [key, raw] of Object.entries(record)) {
    if (typeof raw === 'string') out[key] = raw.slice(0, 300)
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw
    else if (typeof raw === 'boolean' || raw === null) out[key] = raw
    else if (Array.isArray(raw)) {
      out[key] = raw.filter((item): item is string => typeof item === 'string').slice(0, 20).map(item => item.slice(0, 120))
    }
  }
  return out
}

function parseReasons(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const reasons = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 12)
  return reasons.length > 0 ? reasons.map(item => item.trim().slice(0, 600)) : null
}

/**
 * Converts a TrustFlag row into a safe API shape. Raw `details` is never returned
 * directly: only known explanation fields and sanitised, construction-safe evidence.
 */
export function toFlagDto(row: FlagRow): TrustGuardFlagDto {
  const details = asRecord(row.details)
  const definition = getRuleDefinition(row.rule)
  const score = clampScore(toNumber(row.score))
  const severity: FlagSeverityValue = isSeverity(row.severity) ? row.severity : severityForScore(score)
  const status: FlagStatusValue = isFlagStatus(row.status) ? row.status : 'OPEN'
  const storedCategory = details && typeof details.category === 'string' && details.category in CATEGORY_LABELS
    ? (details.category as RuleCategory)
    : definition.category
  const storedEvidence = details ? safeEvidence(details.evidence) : {}
  let evidence: TrustGuardEvidence = storedEvidence
  if (row.rule === 'DUPLICATE_REQUEST' && Object.keys(storedEvidence).length === 0 && details) {
    // Existing Milestone C flags stored duplicateOfId and windowMinutes directly.
    const legacy: TrustGuardEvidence = {}
    if (typeof details.windowMinutes === 'number' && Number.isFinite(details.windowMinutes)) legacy.windowMinutes = details.windowMinutes
    if (typeof details.duplicateOfId === 'string') legacy.duplicateOfId = details.duplicateOfId.slice(0, 64)
    evidence = legacy
  }

  let reasons = parseReasons(details?.reasons)
  if (!reasons) {
    if (row.rule === 'DUPLICATE_REQUEST') {
      const windowMinutes = evidence.windowMinutes
      reasons = [`A similar active request was found in the ${typeof windowMinutes === 'number' ? windowMinutes : 30}-minute duplicate-check window.`]
    } else {
      reasons = ['No explanation was stored with this legacy flag. Review the related record before deciding.']
    }
  }

  const recommendedAction: RecommendedAction =
    details && typeof details.recommendedAction === 'string' && (RECOMMENDED_ACTIONS as readonly string[]).includes(details.recommendedAction)
      ? (details.recommendedAction as RecommendedAction)
      : recommendedActionForSeverity(severity)
  const windowMinutes =
    details && typeof details.windowMinutes === 'number' && Number.isFinite(details.windowMinutes)
      ? details.windowMinutes
      : definition.windowMinutes > 0
        ? definition.windowMinutes
        : null

  return {
    id: row.id,
    rule: row.rule,
    ruleTitle: definition.title,
    category: storedCategory,
    categoryLabel: CATEGORY_LABELS[storedCategory],
    severity,
    score,
    status,
    userId: row.userId,
    requestId: row.requestId,
    facilityId: typeof evidence.bloodBankId === 'string' ? evidence.bloodBankId : null,
    reasons,
    evidence,
    windowMinutes,
    ruleVersion: details && typeof details.ruleVersion === 'string' ? details.ruleVersion : null,
    recommendedAction,
    advisoryOnly: true,
    generatedAt: details && typeof details.generatedAt === 'string' ? details.generatedAt : null,
    reviewedById: row.reviewedById,
    reviewNotes: row.reviewNotes,
    reviewedAt: toIso(row.reviewedAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? toIso(row.createdAt) ?? new Date(0).toISOString(),
  }
}

function actorRole(actor: TrustGuardActor): string | null {
  return actor.roles[0]?.slice(0, 40) ?? null
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

export interface TrustGuardScanResult {
  scanId: string
  startedAt: string
  completedAt: string
  rulesEvaluated: number
  findings: number
  created: number
  duplicatesSkipped: number
  flags: TrustGuardFlagDto[]
  note: string
}

function storedDedupeKey(details: unknown): string | null {
  const record = asRecord(details)
  return record && typeof record.dedupeKey === 'string' ? record.dedupeKey : null
}

export async function runTrustGuardScan(
  client: PrismaClient,
  actor: TrustGuardActor,
  meta: TrustGuardRequestMeta,
  options: { now?: Date } = {},
): Promise<TrustGuardScanResult> {
  const started = options.now ?? new Date()
  const startedAt = started.toISOString()
  const scanId = randomUUID()
  const findings = await evaluateAllRules(client, started)
  const rulesEvaluated = 5

  // Load flags in the widest scan window once so dedupe is bounded and cheap.
  const widestSince = new Date(started.getTime() - 8 * 24 * 60 * 60 * 1000)
  const rulesInFindings = [...new Set(findings.map(finding => finding.rule))]
  const existingFlags = rulesInFindings.length
    ? await client.trustFlag.findMany({
        where: { rule: { in: rulesInFindings }, createdAt: { gte: widestSince } },
        select: { rule: true, userId: true, requestId: true, details: true, createdAt: true },
        take: 5000,
      })
    : []

  const existingKeys = new Set<string>()
  const legacyMatching = new Set<string>()
  for (const row of existingFlags) {
    const key = storedDedupeKey(row.details)
    if (key) {
      existingKeys.add(`${row.rule}|${key}`)
    } else {
      legacyMatching.add(`${row.rule}|${row.userId ?? ''}|${row.requestId ?? ''}`)
    }
  }
  const seenKeys = new Set<string>()
  const createdFlags: TrustGuardFlagDto[] = []
  let duplicatesSkipped = 0

  for (const finding of findings) {
    const compositeKey = `${finding.rule}|${finding.dedupeKey}`
    if (seenKeys.has(compositeKey)) {
      duplicatesSkipped += 1
      continue
    }
    seenKeys.add(compositeKey)

    const cutoff = new Date(started.getTime() - finding.windowMinutes * 60 * 1000)
    const existingRecent = existingFlags.some(row => {
      if (row.rule !== finding.rule) return false
      const rowTime = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt)
      if (Number.isNaN(rowTime.getTime()) || rowTime < cutoff) return false
      const key = storedDedupeKey(row.details)
      if (key) return key === finding.dedupeKey
      return row.userId === finding.userId && row.requestId === finding.requestId
    })
    if (existingKeys.has(compositeKey) || existingRecent || legacyMatching.has(`${finding.rule}|${finding.userId ?? ''}|${finding.requestId ?? ''}`)) {
      duplicatesSkipped += 1
      continue
    }

    const recommendedAction = recommendedActionForSeverity(finding.severity)
    const details = {
      ruleId: finding.rule,
      category: finding.category,
      ruleVersion: TRUSTGUARD_RULE_VERSION,
      reasons: finding.reasons,
      evidence: finding.evidence,
      windowMinutes: finding.windowMinutes,
      dedupeKey: finding.dedupeKey,
      generatedAt: startedAt,
      scanId,
      advisoryOnly: true,
      automaticAction: 'NONE',
      enforcement: 'HUMAN_APPROVAL_REQUIRED',
      recommendedAction,
      ...(finding.bloodBankId ? { bloodBankId: finding.bloodBankId } : {}),
    } satisfies Record<string, unknown>

    const created = await client.trustFlag.create({
      data: {
        userId: finding.userId,
        requestId: finding.requestId,
        rule: finding.rule,
        severity: finding.severity,
        score: finding.score,
        status: 'OPEN',
        details: details as Prisma.InputJsonValue,
      },
      select: FLAG_SELECT,
    })

    await writeAuditLog(
      {
        actorId: actor.userId,
        actorRole: actorRole(actor),
        action: 'TRUSTGUARD_FLAG_CREATED',
        entityType: 'TrustFlag',
        entityId: created.id,
        ...meta,
        metadata: {
          scanId,
          rule: finding.rule,
          category: finding.category,
          severity: finding.severity,
          score: finding.score,
          userId: finding.userId,
          requestId: finding.requestId,
          bloodBankId: finding.bloodBankId,
          reasonCount: finding.reasons.length,
          advisoryOnly: true,
          automaticAction: 'NONE',
        },
      },
      client,
    )

    existingKeys.add(compositeKey)
    const dto = toFlagDto(created)
    createdFlags.push(dto)
  }

  const completed = new Date()
  const durationMs = Math.max(0, completed.getTime() - started.getTime())

  await writeAuditLog(
    {
      actorId: actor.userId,
      actorRole: actorRole(actor),
      action: 'TRUSTGUARD_SCAN_RUN',
      entityType: 'TrustGuard',
      entityId: null,
      ...meta,
      metadata: {
        scanId,
        ruleVersion: TRUSTGUARD_RULE_VERSION,
        rulesEvaluated,
        findings: findings.length,
        created: createdFlags.length,
        duplicatesSkipped,
        durationMs,
        advisoryOnly: true,
        automaticAction: 'NONE',
      },
    },
    client,
  )

  return {
    scanId,
    startedAt,
    completedAt: completed.toISOString(),
    rulesEvaluated,
    findings: findings.length,
    created: createdFlags.length,
    duplicatesSkipped,
    flags: createdFlags,
    note: 'Scan creates advisory flags only. It does not ban accounts, reject SOS requests or change inventory. A human reviewer must decide every flag.',
  }
}

// ---------------------------------------------------------------------------
// Queue, detail and risk view
// ---------------------------------------------------------------------------

export interface TrustGuardFlagListQuery {
  status?: FlagStatusValue
  severity?: FlagSeverityValue
  rule?: TrustGuardRuleId
  userId?: string
  requestId?: string
  limit: number
  cursor?: string
}

export interface TrustGuardFlagListResult {
  items: TrustGuardFlagDto[]
  nextCursor: string | null
}

export async function listTrustFlags(client: PrismaClient, query: TrustGuardFlagListQuery): Promise<TrustGuardFlagListResult> {
  const where: Prisma.TrustFlagWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.severity ? { severity: query.severity } : {}),
    ...(query.rule ? { rule: query.rule } : {}),
    ...(query.userId ? { userId: query.userId } : {}),
    ...(query.requestId ? { requestId: query.requestId } : {}),
  }
  const rows = await client.trustFlag.findMany({
    where,
    select: FLAG_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  return {
    items: page.map(toFlagDto),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  }
}

export interface TrustGuardHistoryEntry {
  id: string
  action: string
  actorId: string | null
  actorRole: string | null
  createdAt: string
  decision: ReviewDecision | null
  previousStatus: FlagStatusValue | null
  newStatus: FlagStatusValue | null
  falsePositive: boolean
  reviewNotes: string | null
}

export async function getTrustFlagDetail(
  client: PrismaClient,
  flagId: string,
): Promise<{
  flag: TrustGuardFlagDto
  subject: {
    user: { id: string; status: string; createdAt: string | null } | null
    request: { id: string; code: string; type: string; status: string; priority: string; createdAt: string | null } | null
  }
  history: TrustGuardHistoryEntry[]
}> {
  const row = await client.trustFlag.findUnique({ where: { id: flagId }, select: FLAG_SELECT })
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Trust flag not found.')

  // Safe subject summaries only: no email, phone, patient name, patient age or contact data.
  const [user, request] = await Promise.all([
    row.userId
      ? client.user.findUnique({ where: { id: row.userId }, select: { id: true, status: true, createdAt: true } })
      : Promise.resolve(null),
    row.requestId
      ? client.bloodRequest.findUnique({
          where: { id: row.requestId },
          select: { id: true, code: true, type: true, status: true, priority: true, createdAt: true },
        })
      : Promise.resolve(null),
  ])

  const audits = await client.auditLog.findMany({
    where: { entityType: 'TrustFlag', entityId: row.id },
    orderBy: { createdAt: 'asc' },
    take: 100,
    select: { id: true, action: true, actorId: true, actorRole: true, createdAt: true, metadata: true },
  })

  const history: TrustGuardHistoryEntry[] = audits.map(entry => {
    const metadata = asRecord(entry.metadata)
    const decision =
      metadata && typeof metadata.decision === 'string' && (REVIEW_DECISIONS as readonly string[]).includes(metadata.decision)
        ? (metadata.decision as ReviewDecision)
        : null
    return {
      id: entry.id,
      action: entry.action,
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      createdAt: toIso(entry.createdAt) ?? new Date(0).toISOString(),
      decision,
      previousStatus: metadata && isFlagStatus(metadata.previousStatus) ? metadata.previousStatus : null,
      newStatus: metadata && isFlagStatus(metadata.newStatus) ? metadata.newStatus : null,
      falsePositive: Boolean(metadata?.falsePositive),
      reviewNotes: metadata && typeof metadata.reviewNotes === 'string' ? metadata.reviewNotes : null,
    }
  })

  return {
    flag: toFlagDto(row),
    subject: {
      user: user ? { id: user.id, status: user.status, createdAt: toIso(user.createdAt) } : null,
      request: request
        ? {
            id: request.id,
            code: request.code,
            type: request.type,
            status: request.status,
            priority: request.priority,
            createdAt: toIso(request.createdAt),
          }
        : null,
    },
    history,
  }
}

export async function assessUserRisk(
  client: PrismaClient,
  userId: string,
  options: { now?: Date } = {},
): Promise<{
  userId: string
  evaluatedAt: string
  riskScore: number
  severity: FlagSeverityValue
  recommendedAction: RecommendedAction
  signalCount: number
  rules: TrustGuardRuleId[]
  reasons: ReturnType<typeof assessFindings>['reasons']
  advisoryOnly: true
  automaticAction: 'NONE'
  enforcement: 'HUMAN_APPROVAL_REQUIRED'
  explanation: string
  findings: Array<{
    rule: TrustGuardRuleId
    title: string
    category: RuleCategory
    severity: FlagSeverityValue
    score: number
    reasons: string[]
    evidence: TrustGuardEvidence
    windowMinutes: number
    facilityId: string | null
  }>
}> {
  const now = options.now ?? new Date()
  const allFindings = await evaluateAllRules(client, now)
  const relevant = allFindings.filter(finding => finding.userId === userId)
  const assessment = assessFindings(relevant, userId)
  return {
    userId,
    evaluatedAt: now.toISOString(),
    ...assessment,
    findings: relevant.map(finding => ({
      rule: finding.rule,
      title: finding.title,
      category: finding.category,
      severity: finding.severity,
      score: finding.score,
      reasons: finding.reasons,
      evidence: finding.evidence,
      windowMinutes: finding.windowMinutes,
      facilityId: finding.bloodBankId,
    })),
  }
}

// ---------------------------------------------------------------------------
// Human review workflow
// ---------------------------------------------------------------------------

export const DECISION_TRANSITIONS: Record<ReviewDecision, { from: readonly FlagStatusValue[]; to: FlagStatusValue }> = {
  START_REVIEW: { from: ['OPEN'], to: 'UNDER_REVIEW' },
  ESCALATE: { from: ['OPEN', 'UNDER_REVIEW'], to: 'ESCALATED' },
  CONFIRM: { from: ['OPEN', 'UNDER_REVIEW', 'ESCALATED'], to: 'CONFIRMED' },
  CLEAR_FALSE_POSITIVE: { from: ['OPEN', 'UNDER_REVIEW', 'ESCALATED', 'CONFIRMED'], to: 'CLEARED_FALSE_POSITIVE' },
  REOPEN: { from: ['CLEARED_FALSE_POSITIVE', 'CONFIRMED'], to: 'UNDER_REVIEW' },
}

export const REVIEW_DECISION_GUIDE: readonly {
  decision: ReviewDecision
  label: string
  description: string
  from: readonly FlagStatusValue[]
  to: FlagStatusValue
}[] = [
  {
    decision: 'START_REVIEW',
    label: 'Start review',
    description: 'A human reviewer takes ownership of an open flag.',
    ...DECISION_TRANSITIONS.START_REVIEW,
  },
  {
    decision: 'ESCALATE',
    label: 'Escalate',
    description: 'Escalate to a senior reviewer. Still no automatic enforcement.',
    ...DECISION_TRANSITIONS.ESCALATE,
  },
  {
    decision: 'CONFIRM',
    label: 'Confirm concern',
    description: 'A human confirms the signal needs follow-up in the existing manual workflows.',
    ...DECISION_TRANSITIONS.CONFIRM,
  },
  {
    decision: 'CLEAR_FALSE_POSITIVE',
    label: 'Clear as false positive',
    description: 'A human records why the signal is a false positive. A reason is required.',
    ...DECISION_TRANSITIONS.CLEAR_FALSE_POSITIVE,
  },
  {
    decision: 'REOPEN',
    label: 'Reopen',
    description: 'Reopen a cleared or confirmed flag for another human review.',
    ...DECISION_TRANSITIONS.REOPEN,
  },
]

export interface TrustGuardReviewInput {
  decision: ReviewDecision
  notes: string
}

/**
 * Applies one human review decision. Only TrustFlag review fields and the audit
 * log are written. This function never updates a user, request, inventory unit or
 * session and never performs enforcement.
 */
export async function reviewTrustFlag(
  client: PrismaClient,
  actor: TrustGuardActor,
  flagId: string,
  input: TrustGuardReviewInput,
  meta: TrustGuardRequestMeta,
  options: { now?: Date } = {},
): Promise<{ flag: TrustGuardFlagDto; audit: { id: string; action: string; createdAt: string } }> {
  const notes = typeof input.notes === 'string' ? input.notes.trim() : ''
  if (notes.length < 3 || notes.length > 600) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Review notes must be at least 3 characters and at most 600 characters.')
  }
  const transition = DECISION_TRANSITIONS[input.decision]
  if (!transition) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Review decision is not valid.')
  }

  const row = await client.trustFlag.findUnique({ where: { id: flagId }, select: FLAG_SELECT })
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Trust flag not found.')
  const currentStatus: FlagStatusValue = isFlagStatus(row.status) ? row.status : 'OPEN'
  if (!transition.from.includes(currentStatus)) {
    throw new AppError(
      409,
      'CONFLICT',
      `Decision ${input.decision} is not allowed while the flag is ${currentStatus}.`,
    )
  }

  const now = options.now ?? new Date()
  const result = await client.$transaction(async tx => {
    const updated = await tx.trustFlag.update({
      where: { id: row.id },
      data: {
        status: transition.to,
        reviewedById: actor.userId,
        reviewedAt: now,
        reviewNotes: notes,
      },
      select: FLAG_SELECT,
    })
    const audit = await writeAuditLog(
      {
        actorId: actor.userId,
        actorRole: actorRole(actor),
        action: 'TRUSTGUARD_FLAG_REVIEWED',
        entityType: 'TrustFlag',
        entityId: row.id,
        ...meta,
        metadata: {
          decision: input.decision,
          previousStatus: currentStatus,
          newStatus: transition.to,
          rule: row.rule,
          severity: row.severity,
          falsePositive: input.decision === 'CLEAR_FALSE_POSITIVE',
          reviewNotes: notes,
          advisoryOnly: true,
          automaticAction: 'NONE',
        },
      },
      tx as unknown as AuditLogClient,
    )
    return { updated, audit }
  })

  return {
    flag: toFlagDto(result.updated),
    audit: {
      id: result.audit.id,
      action: result.audit.action,
      createdAt: toIso(result.audit.createdAt) ?? now.toISOString(),
    },
  }
}

// ---------------------------------------------------------------------------
// Dashboard overview and AI-safe aggregate summary
// ---------------------------------------------------------------------------

export interface TrustGuardSummary {
  generatedAt: string
  totalFlags: number
  activeFlags: number
  byStatus: Record<FlagStatusValue, number>
  bySeverity: Record<FlagSeverityValue, number>
  activeByRule: Record<string, number>
  advisoryOnly: true
  automaticAction: 'NONE'
  enforcement: 'HUMAN_APPROVAL_REQUIRED'
  note: string
  dataScope: string
}

/** Aggregate counts only. Safe for the read-only PULSE AI tool: no account, patient or donor details. */
export async function getTrustGuardSummary(client: PrismaClient, now: Date = new Date()): Promise<TrustGuardSummary> {
  const statusCounts = await Promise.all(FLAG_STATUSES.map(status => client.trustFlag.count({ where: { status } })))
  const severityCounts = await Promise.all(FLAG_SEVERITIES.map(severity => client.trustFlag.count({ where: { severity } })))
  const activeRuleCounts = await Promise.all(
    ALL_RULE_IDS.map(rule => client.trustFlag.count({ where: { rule, status: { in: [...ACTIVE_FLAG_STATUSES] } } })),
  )

  const byStatus = {} as Record<FlagStatusValue, number>
  FLAG_STATUSES.forEach((status, index) => {
    byStatus[status] = statusCounts[index] ?? 0
  })
  const bySeverity = {} as Record<FlagSeverityValue, number>
  FLAG_SEVERITIES.forEach((severity, index) => {
    bySeverity[severity] = severityCounts[index] ?? 0
  })
  const activeByRule: Record<string, number> = {}
  ALL_RULE_IDS.forEach((rule, index) => {
    activeByRule[rule] = activeRuleCounts[index] ?? 0
  })
  const totalFlags = Object.values(byStatus).reduce((sum, count) => sum + count, 0)
  const activeFlags = ACTIVE_FLAG_STATUSES.reduce((sum, status) => sum + byStatus[status], 0)

  return {
    generatedAt: now.toISOString(),
    totalFlags,
    activeFlags,
    byStatus,
    bySeverity,
    activeByRule,
    advisoryOnly: true,
    automaticAction: 'NONE',
    enforcement: 'HUMAN_APPROVAL_REQUIRED',
    note:
      'TrustGuard is advisory only. A human reviewer with flags.review must decide every flag. PULSE AI can read aggregate counts but cannot change flags, ban accounts, reject SOS requests or make clinical eligibility decisions.',
    dataScope: 'Aggregate flag counts only. No account, patient, donor or review-note details are included.',
  }
}

export async function getTrustGuardOverview(
  client: PrismaClient,
  now: Date = new Date(),
): Promise<TrustGuardSummary & {
  ruleCatalogue: ReturnType<typeof listRuleDefinitions>
  reviewDecisions: typeof REVIEW_DECISION_GUIDE
  lastScan: {
    at: string | null
    actorId: string | null
    scanId: string | null
    rulesEvaluated: number
    findings: number
    created: number
    duplicatesSkipped: number
  } | null
}> {
  const summary = await getTrustGuardSummary(client, now)
  const lastScanRow = await client.auditLog.findFirst({
    where: { action: 'TRUSTGUARD_SCAN_RUN' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, actorId: true, metadata: true },
  })
  let lastScan: Awaited<ReturnType<typeof getTrustGuardOverview>>['lastScan'] = null
  if (lastScanRow) {
    const metadata = asRecord(lastScanRow.metadata)
    lastScan = {
      at: toIso(lastScanRow.createdAt),
      actorId: lastScanRow.actorId,
      scanId: metadata && typeof metadata.scanId === 'string' ? metadata.scanId : null,
      rulesEvaluated: metadata && typeof metadata.rulesEvaluated === 'number' ? metadata.rulesEvaluated : 0,
      findings: metadata && typeof metadata.findings === 'number' ? metadata.findings : 0,
      created: metadata && typeof metadata.created === 'number' ? metadata.created : 0,
      duplicatesSkipped: metadata && typeof metadata.duplicatesSkipped === 'number' ? metadata.duplicatesSkipped : 0,
    }
  }
  return {
    ...summary,
    ruleCatalogue: listRuleDefinitions(),
    reviewDecisions: REVIEW_DECISION_GUIDE,
    lastScan,
  }
}
