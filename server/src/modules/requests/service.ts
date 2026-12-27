import { randomBytes } from 'node:crypto'
import type { BloodGroup, ComponentCode, Prisma, PrismaClient, RequestPriority, RequestStatus } from '../../generated/prisma/client.ts'
import { encryptField } from '../../lib/encryption.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import { writeAuditLog } from '../../services/auditLog.ts'
import { safeAudit, type RequestMeta } from '../users/service.ts'
import { publishRealtime } from '../realtime/publisher.ts'
import {
  candidateNote,
  checkCompatibility,
  COMPATIBILITY_RULES_SOURCE,
  COMPATIBILITY_RULES_VERSION,
} from './compatibility.ts'
import {
  distanceBand,
  matchSummaryInclude,
  requestInclude,
  toLifecycleStatus,
  toMatchSummary,
  toRequestDto,
  toTimelineEntry,
  type DonorMatchDto,
  type HospitalPublicDto,
  type LifecycleStatus,
  type MatchSummaryDto,
  type RequestDto,
  type RequestRow,
  type TimelineEntryDto,
} from './dto.ts'

export interface Actor {
  userId: string
  roles: string[]
  permissions: string[]
}

export const WAVE_1_SIZE = 3
export const WAVE_2_SIZE = 3
export const MATCH_TTL_MINUTES = 30
export const DUPLICATE_WINDOW_MINUTES = 30
const DISCLAIMER = 'Final ABO/Rh compatibility, cross-match and donor eligibility decisions remain with qualified hospital and blood-bank staff.'

const CLOSED_STATUSES: RequestStatus[] = ['FULFILLED', 'CANCELLED', 'EXPIRED']
const ACTIVE_MATCH_REQUEST_STATUSES: RequestStatus[] = ['MATCHING', 'DONORS_NOTIFIED', 'ESCALATED']
const DUPLICATE_STATUSES: RequestStatus[] = [
  'SUBMITTED', 'VALIDATED', 'MATCHING', 'DONORS_NOTIFIED', 'ESCALATED', 'DONOR_RESPONDED', 'HOSPITAL_CONFIRMED',
]
const OPEN_MATCH_STATUSES = ['NOTIFIED', 'CANDIDATE', 'BACKUP_QUEUED'] as const

function isAdmin(actor: Actor): boolean {
  return actor.permissions.includes('requests.read.any')
}

function actorRole(actor: Actor): string | null {
  return actor.roles[0] ?? null
}

/** Recipients for SOS lifecycle events: requester, linked hospital staff, admins. */
function sosEventScopes(requestedById: string, hospitalId: string | null) {
  return [
    { kind: 'user' as const, id: requestedById },
    ...(hospitalId ? [{ kind: 'hospital' as const, id: hospitalId }] : []),
    { kind: 'admin' as const },
  ]
}

async function getStaffHospitalIds(client: PrismaClient, userId: string): Promise<string[]> {
  const links = await client.hospitalStaff.findMany({
    where: { userId, isActive: true },
    select: { hospitalId: true },
  })
  return links.map(link => link.hospitalId)
}

/** Haversine distance in km over approximate coordinates. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const earthKm = 6371
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * earthKm * Math.asin(Math.sqrt(a))
}

function generateRequestCode(now: Date): string {
  const yy = String(now.getUTCFullYear()).slice(-2)
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(now.getUTCDate()).padStart(2, '0')
  return `SOS-${yy}${mm}${dd}-${randomBytes(3).toString('hex').toUpperCase()}`
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}

async function audit(client: PrismaClient, input: Parameters<typeof writeAuditLog>[0]): Promise<void> {
  await safeAudit(client, input)
}

function notificationText(
  request: { id: string; code: string; bloodGroup: string; component: string; priority: string; state: string; district: string },
  matchId: string,
): { title: string; body: string; data: Prisma.InputJsonValue; dedupeKey: string } {
  return {
    title: `Blood request ${request.code}: ${request.bloodGroup.replaceAll('_', ' ')} ${request.component.replaceAll('_', ' ')}`,
    body: `You are invited to respond to a ${request.priority.toLowerCase()} request in ${request.district}, ${request.state}. Open PULSE CONNECT to accept or decline. This alert is a coordination request only; final eligibility is confirmed by blood-bank staff.`,
    data: {
      requestId: request.id,
      requestCode: request.code,
      matchId,
      bloodGroup: request.bloodGroup,
      component: request.component,
      priority: request.priority,
    },
    dedupeKey: `${request.id}:${matchId}:notify`,
  }
}

async function queueMatchNotification(
  tx: Prisma.TransactionClient,
  donorUserId: string,
  request: { id: string; code: string; bloodGroup: string; component: string; priority: string; state: string; district: string },
  matchId: string,
): Promise<void> {
  const content = notificationText(request, matchId)
  await tx.notification.upsert({
    where: { dedupeKey: content.dedupeKey },
    update: {},
    create: {
      userId: donorUserId,
      channel: 'IN_APP',
      type: 'SOS_MATCH',
      title: content.title,
      body: content.body,
      data: content.data,
      status: 'QUEUED',
      relatedRequestId: request.id,
      dedupeKey: content.dedupeKey,
    },
  })
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CreateSosInput {
  type: 'SOS' | 'STANDARD'
  priority: RequestPriority
  bloodGroup: BloodGroup
  component: ComponentCode
  unitsRequired: number
  patientName: string
  patientAge?: number
  patientGender?: 'MALE' | 'FEMALE' | 'OTHER' | 'UNDISCLOSED'
  hospitalId?: string
  hospitalName?: string
  state: string
  district: string
  city?: string
  area?: string
  latitude?: number
  longitude?: number
  searchRadiusKm: number
  neededBy?: string
  contactPhone?: string
}

export async function createSos(
  client: PrismaClient,
  actor: Actor,
  input: CreateSosInput,
  idempotencyKey: string,
  meta: RequestMeta,
): Promise<{ request: RequestDto; idempotent: boolean }> {
  const existingByKey = await client.bloodRequest.findUnique({
    where: { idempotencyKey },
    include: requestInclude,
  })
  if (existingByKey) {
    if (existingByKey.requestedById !== actor.userId) {
      throw new AppError(409, 'CONFLICT', 'Idempotency-Key was already used by another request.')
    }
    return { request: toRequestDto(existingByKey), idempotent: true }
  }

  const now = new Date()
  let neededBy: Date | null = null
  if (input.neededBy) {
    neededBy = new Date(input.neededBy)
    if (neededBy.getTime() <= now.getTime()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
        { path: 'neededBy', message: 'neededBy must be in the future.' },
      ])
    }
  }

  let hospitalId: string | null = null
  let hospitalSnapshot: string
  if (input.hospitalId) {
    const hospital = await client.hospital.findUnique({
      where: { id: input.hospitalId },
      select: { id: true, name: true },
    })
    if (!hospital) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
        { path: 'hospitalId', message: 'Hospital not found.' },
      ])
    }
    hospitalId = hospital.id
    hospitalSnapshot = hospital.name
  } else {
    hospitalSnapshot = (input.hospitalName ?? '').trim()
  }

  const patientProfile = await client.patient.findUnique({
    where: { userId: actor.userId },
    select: { id: true },
  })

  const duplicateWindowStart = new Date(now.getTime() - DUPLICATE_WINDOW_MINUTES * 60 * 1000)
  const duplicate = await client.bloodRequest.findFirst({
    where: {
      requestedById: actor.userId,
      bloodGroup: input.bloodGroup,
      status: { in: DUPLICATE_STATUSES },
      createdAt: { gte: duplicateWindowStart },
      ...(hospitalId ? { hospitalId } : { hospitalId: null, hospitalNameSnapshot: hospitalSnapshot }),
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, code: true },
  })
  const duplicateSuspect = Boolean(duplicate)

  const contactPhoneEncrypted = input.contactPhone ? encryptField(input.contactPhone) : null
  const timelineCreate: Prisma.RequestTimelineEntryCreateWithoutRequestInput[] = [
    {
      type: 'SUBMITTED',
      message: `${input.type} request created.`,
      actorId: actor.userId,
      actorRole: actorRole(actor),
    },
    {
      type: 'DUPLICATE_CHECKED',
      message: duplicateSuspect
        ? `A similar active request (${duplicate?.code}) was found in the last ${DUPLICATE_WINDOW_MINUTES} minutes. Flagged for review.`
        : 'No similar active request found in the duplicate window.',
      actorId: actor.userId,
      actorRole: actorRole(actor),
      metadata: { duplicateSuspect, duplicateOfId: duplicate?.id ?? null },
    },
  ]

  const role = actorRole(actor)
  let createdId: string | null = null
  for (let attempt = 0; attempt < 5 && !createdId; attempt += 1) {
    try {
      const created = await client.$transaction(async tx => {
        const row = await tx.bloodRequest.create({
          data: {
            code: generateRequestCode(now),
            type: input.type,
            priority: input.priority,
            status: 'SUBMITTED',
            bloodGroup: input.bloodGroup,
            component: input.component,
            unitsRequired: input.unitsRequired,
            patientName: input.patientName.trim(),
            patientAge: input.patientAge ?? null,
            patientGender: input.patientGender ?? null,
            hospitalId,
            hospitalNameSnapshot: hospitalId ? null : hospitalSnapshot,
            requestedById: actor.userId,
            patientId: patientProfile?.id ?? null,
            contactPhoneEncrypted,
            state: input.state.trim(),
            district: input.district.trim(),
            city: input.city?.trim() ?? null,
            area: input.area?.trim() ?? null,
            latitude: input.latitude ?? null,
            longitude: input.longitude ?? null,
            searchRadiusKm: input.searchRadiusKm,
            neededBy,
            idempotencyKey,
            isDuplicateSuspect: duplicateSuspect,
            duplicateOfId: duplicate?.id ?? null,
            timeline: { create: timelineCreate },
            ...(duplicateSuspect && duplicate
              ? {
                  trustFlags: {
                    create: {
                      userId: actor.userId,
                      rule: 'DUPLICATE_REQUEST',
                      severity: 'MEDIUM',
                      score: 0.8,
                      status: 'OPEN',
                      details: { duplicateOfId: duplicate.id, windowMinutes: DUPLICATE_WINDOW_MINUTES },
                    },
                  },
                }
              : {}),
          },
          select: { id: true },
        })
        return row
      })
      createdId = created.id
    } catch (error) {
      if (isUniqueViolation(error) && attempt < 4) continue
      if (isUniqueViolation(error)) {
        throw new AppError(409, 'CONFLICT', 'Request could not be created. Try again.')
      }
      throw error
    }
  }
  if (!createdId) throw new AppError(500, 'INTERNAL_ERROR', 'Request could not be created.')

  const row = await client.bloodRequest.findUniqueOrThrow({ where: { id: createdId }, include: requestInclude })
  await audit(client, {
    actorId: actor.userId,
    actorRole: role,
    action: 'SOS_CREATED',
    entityType: 'BloodRequest',
    entityId: row.id,
    metadata: {
      code: row.code,
      type: row.type,
      priority: row.priority,
      bloodGroup: row.bloodGroup,
      component: row.component,
      unitsRequired: row.unitsRequired,
      duplicateSuspect,
    },
    ...meta,
  })
  publishRealtime({
    type: 'sos.created',
    data: {
      requestId: row.id,
      code: row.code,
      status: 'SUBMITTED',
      priority: row.priority,
      bloodGroup: row.bloodGroup,
      component: row.component,
      unitsRequired: row.unitsRequired,
    },
    scopes: sosEventScopes(row.requestedById, row.hospitalId),
    dedupeKey: `sos:${row.id}:created`,
  })
  return { request: toRequestDto(row), idempotent: false }
}

// ---------------------------------------------------------------------------
// Read / access control
// ---------------------------------------------------------------------------

async function detailInclude() {
  return {
    hospital: { select: { id: true, name: true } },
    matches: { orderBy: [{ rank: 'asc' as const }, { id: 'asc' as const }], include: matchSummaryInclude },
    timeline: { orderBy: { createdAt: 'asc' as const } },
  }
}

type RequestDetailRow = Prisma.BloodRequestGetPayload<{
  include: {
    hospital: { select: { id: true; name: true } }
    matches: { include: typeof matchSummaryInclude }
    timeline: true
  }
}>

async function loadAccessibleRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  options: { detail: true },
): Promise<RequestDetailRow>
async function loadAccessibleRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  options: { detail?: false },
): Promise<RequestRow>
async function loadAccessibleRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  options: { detail?: boolean },
): Promise<RequestRow | RequestDetailRow> {
  if (options.detail) {
    const row = await client.bloodRequest.findUnique({
      where: { id: requestId },
      include: await detailInclude(),
    })
    if (!row) throw notFound('Request not found')
    await assertRequestAccess(client, actor, row)
    return row
  }
  const row = await client.bloodRequest.findUnique({ where: { id: requestId }, include: requestInclude })
  if (!row) throw notFound('Request not found')
  await assertRequestAccess(client, actor, row)
  return row
}

async function assertRequestAccess(
  client: PrismaClient,
  actor: Actor,
  request: { requestedById: string; hospitalId: string | null },
): Promise<void> {
  if (isAdmin(actor)) return
  if (request.requestedById === actor.userId) return
  if (request.hospitalId) {
    const staffIds = await getStaffHospitalIds(client, actor.userId)
    if (staffIds.includes(request.hospitalId)) return
  }
  // Do not reveal that the request exists to unauthorized accounts.
  throw notFound('Request not found')
}

function detailFromRow(row: RequestDetailRow): RequestDto {
  return toRequestDto(row, {
    matches: row.matches.map(toMatchSummary),
    timeline: row.timeline.map(toTimelineEntry),
  })
}

export async function listRequests(
  client: PrismaClient,
  actor: Actor,
  options: { limit: number; cursor?: string },
): Promise<{ items: RequestDto[]; nextCursor: string | null }> {
  if (!isAdmin(actor) && !actor.permissions.includes('requests.create')) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.')
  }
  const where: Prisma.BloodRequestWhereInput = {}
  if (!isAdmin(actor)) {
    const staffIds = await getStaffHospitalIds(client, actor.userId)
    where.OR = [
      { requestedById: actor.userId },
      ...(staffIds.length ? [{ hospitalId: { in: staffIds } }] : []),
    ]
  }
  const rows = await client.bloodRequest.findMany({
    where,
    include: requestInclude,
    orderBy: { id: 'desc' },
    take: options.limit + 1,
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > options.limit
  const page = hasMore ? rows.slice(0, options.limit) : rows
  return {
    items: page.map(row => toRequestDto(row)),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  }
}

export async function getRequestDetail(client: PrismaClient, actor: Actor, requestId: string): Promise<RequestDto> {
  const row = await loadAccessibleRequest(client, actor, requestId, { detail: true })
  return detailFromRow(row)
}

export async function getRequestTimeline(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
): Promise<TimelineEntryDto[]> {
  const row = await loadAccessibleRequest(client, actor, requestId, { detail: true })
  return row.timeline.map(toTimelineEntry)
}

export async function getRequestMatches(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
): Promise<MatchSummaryDto[]> {
  const row = await loadAccessibleRequest(client, actor, requestId, { detail: true })
  return row.matches.map(toMatchSummary)
}

// ---------------------------------------------------------------------------
// Hospital-scope checks
// ---------------------------------------------------------------------------

async function assertCanCoordinate(
  client: PrismaClient,
  actor: Actor,
  request: { hospitalId: string | null },
): Promise<void> {
  if (isAdmin(actor)) return
  if (request.hospitalId) {
    const staffIds = await getStaffHospitalIds(client, actor.userId)
    if (staffIds.includes(request.hospitalId)) return
  }
  throw new AppError(403, 'FORBIDDEN', 'You are not authorized to coordinate this hospital request.')
}

// ---------------------------------------------------------------------------
// Verification and matching
// ---------------------------------------------------------------------------

export async function verifyRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await client.bloodRequest.findUnique({
    where: { id: requestId },
    select: { id: true, code: true, status: true, hospitalId: true, requestedById: true },
  })
  if (!request) throw notFound('Request not found')
  await assertCanCoordinate(client, actor, request)
  if (request.status !== 'SUBMITTED') {
    throw new AppError(409, 'CONFLICT', 'Request cannot be verified in its current state.')
  }

  await client.$transaction(async tx => {
    await tx.bloodRequest.update({ where: { id: request.id }, data: { status: 'VALIDATED' } })
    await tx.requestTimelineEntry.createMany({
      data: [
        {
          requestId: request.id,
          type: 'VALIDATED',
          message: 'Request details verified by authorized hospital staff.',
          actorId: actor.userId,
          actorRole: actorRole(actor),
        },
        {
          requestId: request.id,
          type: 'HOSPITAL_VERIFIED',
          message: 'Hospital verification recorded. Matching can start when staff are ready.',
          actorId: actor.userId,
          actorRole: actorRole(actor),
        },
      ],
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_VERIFIED',
    entityType: 'BloodRequest',
    entityId: request.id,
    ...meta,
  })
  publishRealtime({
    type: 'sos.status_changed',
    data: { requestId: request.id, code: request.code, status: 'VALIDATED' },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${request.id}:validated`,
  })
  return getRequestDetail(client, actor, request.id)
}

interface Candidate {
  donorId: string
  donorUserId: string
  bloodGroup: BloodGroup
  compatibility: ReturnType<typeof checkCompatibility>
  score: number
  distanceKm: number | null
}

async function findEligibleCandidates(
  client: PrismaClient,
  request: {
    id: string
    bloodGroup: BloodGroup
    component: ComponentCode
    state: string
    district: string
    latitude: Prisma.Decimal | null
    longitude: Prisma.Decimal | null
    searchRadiusKm: number
  },
): Promise<Candidate[]> {
  // Operational filters only: availability, verification, consent, known blood group,
  // coarse location and active account. Clinical eligibility (weight, age, health,
  // donation interval) is NOT decided here and stays with blood-bank professionals.
  const donors = await client.donor.findMany({
    where: {
      availability: 'AVAILABLE',
      verificationStatus: 'VERIFIED',
      bloodGroup: { not: 'UNKNOWN' },
      state: { equals: request.state, mode: 'insensitive' },
      district: { equals: request.district, mode: 'insensitive' },
      user: { status: 'ACTIVE', deletedAt: null, roles: { some: { role: { code: 'DONOR' } } } },
      AND: [
        { consents: { some: { type: 'DATA_PROCESSING', granted: true, revokedAt: null } } },
        { consents: { some: { type: 'LOCATION_SHARING', granted: true, revokedAt: null } } },
      ],
    },
    select: {
      id: true,
      userId: true,
      bloodGroup: true,
      approxLatitude: true,
      approxLongitude: true,
      createdAt: true,
    },
    take: 500,
  })

  const requestLat = request.latitude === null ? null : Number(request.latitude)
  const requestLng = request.longitude === null ? null : Number(request.longitude)
  const candidates: Candidate[] = []

  for (const donor of donors) {
    const compatibility = checkCompatibility(request.bloodGroup, donor.bloodGroup, request.component)
    if (!compatibility.compatible) continue

    let distanceKm: number | null = null
    if (
      requestLat !== null &&
      requestLng !== null &&
      donor.approxLatitude !== null &&
      donor.approxLongitude !== null
    ) {
      distanceKm = haversineKm(requestLat, requestLng, Number(donor.approxLatitude), Number(donor.approxLongitude))
      if (distanceKm > request.searchRadiusKm) continue
    }

    // Exact group scores higher; known approximate distance scores higher than unknown.
    const base = compatibility.exact ? 50 : 40
    const locationScore = 20
    const distanceScore = Math.max(0, 20 - (distanceKm ?? 15) * 0.8)
    const score = Number((base + locationScore + distanceScore).toFixed(3))
    candidates.push({
      donorId: donor.id,
      donorUserId: donor.userId,
      bloodGroup: donor.bloodGroup,
      compatibility,
      score,
      distanceKm: distanceKm === null ? null : Number(distanceKm.toFixed(2)),
    })
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm
    }
    if (a.distanceKm === null && b.distanceKm !== null) return 1
    if (a.distanceKm !== null && b.distanceKm === null) return -1
    return a.donorId.localeCompare(b.donorId)
  })
  return candidates
}

export async function startMatching(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await client.bloodRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      code: true,
      status: true,
      hospitalId: true,
      requestedById: true,
      bloodGroup: true,
      component: true,
      priority: true,
      state: true,
      district: true,
      latitude: true,
      longitude: true,
      searchRadiusKm: true,
    },
  })
  if (!request) throw notFound('Request not found')
  await assertCanCoordinate(client, actor, request)
  if (request.status !== 'VALIDATED') {
    throw new AppError(409, 'CONFLICT', 'Request must be VERIFIED before matching starts.')
  }

  const candidates = await findEligibleCandidates(client, request)
  const wave1 = candidates.slice(0, WAVE_1_SIZE)
  const backup = candidates.slice(WAVE_1_SIZE, WAVE_1_SIZE + WAVE_2_SIZE)
  const now = new Date()
  const expiresAt = new Date(now.getTime() + MATCH_TTL_MINUTES * 60 * 1000)

  await client.$transaction(async tx => {
    let rank = 0
    const createMatch = async (candidate: Candidate, wave: 1 | 2) => {
      rank += 1
      const match = await tx.donorMatch.create({
        data: {
          requestId: request.id,
          donorId: candidate.donorId,
          wave,
          rank,
          score: candidate.score,
          distanceKm: candidate.distanceKm,
          compatibilityNote: candidateNote(request.bloodGroup, candidate.bloodGroup, request.component),
          status: wave === 1 ? 'NOTIFIED' : 'BACKUP_QUEUED',
          notifiedAt: wave === 1 ? now : null,
          expiresAt: wave === 1 ? expiresAt : null,
        },
        select: { id: true },
      })
      if (wave === 1) await queueMatchNotification(tx, candidate.donorUserId, request, match.id)
    }
    for (const candidate of wave1) await createMatch(candidate, 1)
    for (const candidate of backup) await createMatch(candidate, 2)

    await tx.bloodRequest.update({
      where: { id: request.id },
      data: { status: wave1.length > 0 ? 'DONORS_NOTIFIED' : 'MATCHING' },
    })
    await tx.requestTimelineEntry.createMany({
      data: [
        {
          requestId: request.id,
          type: 'MATCHING_STARTED',
          message:
            candidates.length > 0
              ? `Matching started. ${candidates.length} eligible donor candidate(s) found using compatibility rules ${COMPATIBILITY_RULES_VERSION}.`
              : 'Matching started. No eligible donor candidates found; hospital staff must coordinate alternatives.',
          actorId: actor.userId,
          actorRole: actorRole(actor),
          metadata: {
            rulesVersion: COMPATIBILITY_RULES_VERSION,
            rulesSource: COMPATIBILITY_RULES_SOURCE,
            eligibleCandidates: candidates.length,
            wave1: wave1.length,
            backup: backup.length,
            disclaimer: DISCLAIMER,
          },
        },
        ...(wave1.length > 0
          ? [
              {
                requestId: request.id,
                type: 'DONORS_NOTIFIED' as const,
                message: `${wave1.length} donor candidate(s) queued in wave 1. ${backup.length} backup candidate(s) held for escalation.`,
                actorId: actor.userId,
                actorRole: actorRole(actor),
                metadata: { wave1: wave1.length, backup: backup.length },
              },
            ]
          : []),
      ],
    })
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_MATCHING_STARTED',
    entityType: 'BloodRequest',
    entityId: request.id,
    metadata: {
      eligibleCandidates: candidates.length,
      wave1: wave1.length,
      backup: backup.length,
      rulesVersion: COMPATIBILITY_RULES_VERSION,
    },
    ...meta,
  })
  publishRealtime({
    type: 'sos.status_changed',
    data: {
      requestId: request.id,
      code: request.code,
      status: candidates.length > 0 ? 'DONORS_NOTIFIED' : 'MATCHING',
    },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${request.id}:matching-started`,
  })
  return getRequestDetail(client, actor, request.id)
}

async function activateBackupMatches(
  tx: Prisma.TransactionClient,
  requestId: string,
): Promise<number> {
  const backup = await tx.donorMatch.findMany({
    where: { requestId, status: 'BACKUP_QUEUED' },
    orderBy: [{ rank: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      donor: { select: { userId: true } },
      request: { select: { id: true, code: true, bloodGroup: true, component: true, priority: true, state: true, district: true } },
    },
  })
  if (backup.length === 0) return 0
  const now = new Date()
  const expiresAt = new Date(now.getTime() + MATCH_TTL_MINUTES * 60 * 1000)
  for (const match of backup) {
    await tx.donorMatch.update({
      where: { id: match.id },
      data: { status: 'NOTIFIED', notifiedAt: now, expiresAt },
    })
    await queueMatchNotification(tx, match.donor.userId, match.request, match.id)
  }
  return backup.length
}

/** When every notified donor declined, activate backups or flag the request for staff. */
async function escalateIfExhausted(
  client: PrismaClient,
  requestId: string,
  actor: Actor,
  meta: RequestMeta,
  automatic: boolean,
): Promise<{ escalated: boolean; backupCandidates: number }> {
  const request = await client.bloodRequest.findUnique({
    where: { id: requestId },
    select: { id: true, code: true, status: true, hospitalId: true, requestedById: true },
  })
  if (!request || !ACTIVE_MATCH_REQUEST_STATUSES.includes(request.status)) {
    return { escalated: false, backupCandidates: 0 }
  }
  const remainingOpen = await client.donorMatch.count({
    where: { requestId, status: { in: ['NOTIFIED', 'CANDIDATE'] } },
  })
  if (remainingOpen > 0) return { escalated: false, backupCandidates: 0 }

  let backupCandidates = 0
  await client.$transaction(async tx => {
    backupCandidates = await activateBackupMatches(tx, requestId)
    await tx.bloodRequest.update({ where: { id: requestId }, data: { status: 'ESCALATED' } })
    if (backupCandidates > 0) {
      await tx.requestTimelineEntry.createMany({
        data: [
          {
            requestId,
            type: 'BACKUP_ACTIVATED',
            message: `${backupCandidates} backup donor candidate(s) notified after the first wave was exhausted.`,
            actorId: automatic ? null : actor.userId,
            actorRole: automatic ? 'SYSTEM' : actorRole(actor),
            metadata: { backupCandidates },
          },
          {
            requestId,
            type: 'ESCALATED',
            message: 'Backup wave activated. Hospital staff should continue coordinating alternatives.',
            actorId: automatic ? null : actor.userId,
            actorRole: automatic ? 'SYSTEM' : actorRole(actor),
            metadata: { automatic, backupCandidates },
          },
        ],
      })
    } else if (request.status !== 'ESCALATED') {
      await tx.requestTimelineEntry.create({
        data: {
          requestId,
          type: 'ESCALATED',
          message: 'All notified donors declined and no backup candidates remain. Hospital staff must coordinate alternatives.',
          actorId: automatic ? null : actor.userId,
          actorRole: automatic ? 'SYSTEM' : actorRole(actor),
          metadata: { automatic, reason: 'no_backup_candidates' },
        },
      })
    }
  })

  if (backupCandidates > 0 || request.status !== 'ESCALATED') {
    await audit(client, {
      actorId: automatic ? null : actor.userId,
      actorRole: automatic ? 'SYSTEM' : actorRole(actor),
      action: 'SOS_ESCALATED',
      entityType: 'BloodRequest',
      entityId: requestId,
      metadata: { automatic, backupCandidates, ...(backupCandidates === 0 ? { reason: 'no_backup_candidates' } : {}) },
      ...meta,
    })
  }
  publishRealtime({
    type: 'sos.escalated',
    data: { requestId, code: request.code, status: 'ESCALATED', automatic },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${requestId}:escalated:${automatic ? 'auto' : 'manual'}:${backupCandidates}`,
  })
  return { escalated: true, backupCandidates }
}

export async function escalateRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await client.bloodRequest.findUnique({
    where: { id: requestId },
    select: { id: true, code: true, status: true, hospitalId: true, requestedById: true },
  })
  if (!request) throw notFound('Request not found')
  await assertCanCoordinate(client, actor, request)
  if (request.status === 'DONOR_RESPONDED') {
    throw new AppError(409, 'CONFLICT', 'Request already has an accepted donor.')
  }
  if (!ACTIVE_MATCH_REQUEST_STATUSES.includes(request.status)) {
    throw new AppError(409, 'CONFLICT', 'Request cannot be escalated in its current state.')
  }
  const backupCount = await client.donorMatch.count({ where: { requestId, status: 'BACKUP_QUEUED' } })
  if (backupCount === 0) {
    throw new AppError(409, 'CONFLICT', 'No backup donor candidates are available.')
  }

  await client.$transaction(async tx => {
    const activated = await activateBackupMatches(tx, requestId)
    await tx.bloodRequest.update({ where: { id: requestId }, data: { status: 'ESCALATED' } })
    await tx.requestTimelineEntry.createMany({
      data: [
        {
          requestId,
          type: 'BACKUP_ACTIVATED',
          message: `${activated} backup donor candidate(s) activated by hospital staff.`,
          actorId: actor.userId,
          actorRole: actorRole(actor),
          metadata: { backupCandidates: activated, manual: true },
        },
        {
          requestId,
          type: 'ESCALATED',
          message: 'Request escalated to the backup wave by hospital staff.',
          actorId: actor.userId,
          actorRole: actorRole(actor),
          metadata: { manual: true, backupCandidates: activated },
        },
      ],
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_ESCALATED',
    entityType: 'BloodRequest',
    entityId: requestId,
    metadata: { manual: true, backupCandidates: backupCount },
    ...meta,
  })
  publishRealtime({
    type: 'sos.escalated',
    data: { requestId, code: request.code, status: 'ESCALATED', automatic: false },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${requestId}:escalated:manual:${Date.now()}`,
  })
  return getRequestDetail(client, actor, requestId)
}

// ---------------------------------------------------------------------------
// Donor responses
// ---------------------------------------------------------------------------

export interface MatchActionResponse {
  idempotent: boolean
  match: { id: string; status: string; respondedAt: string | null; expiresAt: string | null }
  request: { id: string; code: string; status: LifecycleStatus; dbStatus: string; escalated: boolean }
}

export async function respondToMatch(
  client: PrismaClient,
  actor: Actor,
  matchId: string,
  response: 'ACCEPT' | 'DECLINE',
  reason: string | undefined,
  meta: RequestMeta,
): Promise<MatchActionResponse> {
  const match = await client.donorMatch.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      status: true,
      wave: true,
      donorId: true,
      expiresAt: true,
      respondedAt: true,
      donor: { select: { userId: true } },
      request: {
        select: {
          id: true,
          code: true,
          requestedById: true,
          status: true,
          hospitalId: true,
          priority: true,
          bloodGroup: true,
          component: true,
          state: true,
          district: true,
        },
      },
    },
  })
  // Only the matched donor can see or respond to the match.
  if (!match || match.donor.userId !== actor.userId) throw notFound('Match not found')

  const existing = await client.donorResponse.findUnique({
    where: { matchId },
    select: { response: true },
  })
  if (existing) {
    if (existing.response === response) {
      return {
        idempotent: true,
        match: {
          id: match.id,
          status: match.status,
          respondedAt: match.respondedAt?.toISOString() ?? null,
          expiresAt: match.expiresAt?.toISOString() ?? null,
        },
        request: {
          id: match.request.id,
          code: match.request.code,
          status: toLifecycleStatus(match.request.status),
          dbStatus: match.request.status,
          escalated: match.request.status === 'ESCALATED',
        },
      }
    }
    throw new AppError(409, 'CONFLICT', 'A response was already recorded for this match.')
  }

  if (match.status !== 'NOTIFIED') {
    throw new AppError(409, 'CONFLICT', 'This match is not open for a response.')
  }

  const now = new Date()
  if (match.expiresAt && match.expiresAt <= now) {
    await client.donorMatch.update({ where: { id: match.id }, data: { status: 'EXPIRED' } })
    await audit(client, {
      actorId: actor.userId,
      actorRole: 'DONOR',
      action: 'MATCH_EXPIRED',
      entityType: 'DonorMatch',
      entityId: match.id,
      metadata: { requestId: match.request.id },
      ...meta,
    })
    await escalateIfExhausted(client, match.request.id, actor, meta, true)
    throw new AppError(409, 'CONFLICT', 'This match has expired.')
  }

  if (!ACTIVE_MATCH_REQUEST_STATUSES.includes(match.request.status)) {
    throw new AppError(409, 'CONFLICT', 'This request is no longer open for donor responses.')
  }

  if (response === 'ACCEPT') {
    await client.$transaction(async tx => {
      await tx.donorResponse.create({
        data: { matchId: match.id, donorId: match.donorId, response: 'ACCEPT', channel: 'IN_APP' },
      })
      await tx.donorMatch.update({ where: { id: match.id }, data: { status: 'ACCEPTED', respondedAt: now } })
      await tx.donorMatch.updateMany({
        where: {
          requestId: match.request.id,
          id: { not: match.id },
          status: { in: ['NOTIFIED', 'BACKUP_QUEUED', 'CANDIDATE'] },
        },
        data: { status: 'CANCELLED' },
      })
      await tx.bloodRequest.update({ where: { id: match.request.id }, data: { status: 'DONOR_RESPONDED' } })
      await tx.requestTimelineEntry.create({
        data: {
          requestId: match.request.id,
          type: 'DONOR_ACCEPTED',
          message: 'A matched donor accepted the request. Hospital staff must confirm eligibility and next steps.',
          actorId: actor.userId,
          actorRole: 'DONOR',
          metadata: { matchId: match.id, wave: match.wave },
        },
      })
      const dedupeKey = `${match.request.id}:accepted:${match.id}`
      await tx.notification.upsert({
        where: { dedupeKey },
        update: {},
        create: {
          userId: match.request.requestedById,
          channel: 'IN_APP',
          type: 'DONOR_ACCEPTED',
          title: `A donor accepted request ${match.request.code}`,
          body: 'A matched donor accepted your request. Hospital staff will confirm the next steps. Final compatibility and eligibility are confirmed by blood-bank staff.',
          data: { requestId: match.request.id, requestCode: match.request.code, matchId: match.id },
          status: 'QUEUED',
          relatedRequestId: match.request.id,
          dedupeKey,
        },
      })
    })
    await audit(client, {
      actorId: actor.userId,
      actorRole: 'DONOR',
      action: 'DONOR_RESPONSE_ACCEPTED',
      entityType: 'DonorMatch',
      entityId: match.id,
      metadata: { requestId: match.request.id, wave: match.wave },
      ...meta,
    })
  } else {
    await client.$transaction(async tx => {
      await tx.donorResponse.create({
        data: {
          matchId: match.id,
          donorId: match.donorId,
          response: 'DECLINE',
          reason: reason ?? null,
          channel: 'IN_APP',
        },
      })
      await tx.donorMatch.update({ where: { id: match.id }, data: { status: 'DECLINED', respondedAt: now } })
      await tx.requestTimelineEntry.create({
        data: {
          requestId: match.request.id,
          type: 'DONOR_DECLINED',
          message: 'A notified donor declined the request.',
          actorId: actor.userId,
          actorRole: 'DONOR',
          metadata: { matchId: match.id, wave: match.wave },
        },
      })
    })
    await audit(client, {
      actorId: actor.userId,
      actorRole: 'DONOR',
      action: 'DONOR_RESPONSE_DECLINED',
      entityType: 'DonorMatch',
      entityId: match.id,
      metadata: { requestId: match.request.id, wave: match.wave },
      ...meta,
    })
    await escalateIfExhausted(client, match.request.id, actor, meta, true)
  }

  const refreshed = await client.donorMatch.findUniqueOrThrow({
    where: { id: match.id },
    select: {
      id: true,
      status: true,
      respondedAt: true,
      expiresAt: true,
      request: { select: { id: true, code: true, status: true, requestedById: true, hospitalId: true } },
    },
  })
  publishRealtime({
    type: 'sos.donor_responded',
    data: {
      requestId: refreshed.request.id,
      code: refreshed.request.code,
      status: refreshed.request.status,
      response: response === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED',
    },
    scopes: sosEventScopes(refreshed.request.requestedById, refreshed.request.hospitalId),
    dedupeKey: `sos:${refreshed.request.id}:donor-response:${match.id}:${response}`,
  })
  return {
    idempotent: false,
    match: {
      id: refreshed.id,
      status: refreshed.status,
      respondedAt: refreshed.respondedAt?.toISOString() ?? null,
      expiresAt: refreshed.expiresAt?.toISOString() ?? null,
    },
    request: {
      id: refreshed.request.id,
      code: refreshed.request.code,
      status: toLifecycleStatus(refreshed.request.status),
      dbStatus: refreshed.request.status,
      escalated: refreshed.request.status === 'ESCALATED',
    },
  }
}

export async function listDonorMatches(
  client: PrismaClient,
  actor: Actor,
): Promise<{ items: DonorMatchDto[] }> {
  const donor = await client.donor.findUnique({ where: { userId: actor.userId }, select: { id: true } })
  if (!donor) throw notFound('Donor profile not found')
  const rows = await client.donorMatch.findMany({
    where: { donorId: donor.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      response: { select: { response: true, reason: true, createdAt: true } },
      request: {
        select: {
          id: true,
          code: true,
          status: true,
          priority: true,
          bloodGroup: true,
          component: true,
          unitsRequired: true,
          state: true,
          district: true,
          city: true,
          area: true,
          hospitalNameSnapshot: true,
          neededBy: true,
          createdAt: true,
          hospital: { select: { name: true } },
        },
      },
    },
  })
  return {
    items: rows.map(row => ({
      id: row.id,
      status: row.status,
      wave: row.wave,
      compatibilityNote: row.compatibilityNote,
      distanceBand: distanceBand(row.distanceKm === null ? null : Number(row.distanceKm)),
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      notifiedAt: row.notifiedAt ? row.notifiedAt.toISOString() : null,
      respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
      response: row.response
        ? {
            type: row.response.response,
            reason: row.response.reason,
            createdAt: row.response.createdAt.toISOString(),
          }
        : null,
      // Donor view intentionally hides patient name, contact details and requester info.
      request: {
        id: row.request.id,
        code: row.request.code,
        status: toLifecycleStatus(row.request.status),
        priority: row.request.priority,
        bloodGroup: row.request.bloodGroup,
        component: row.request.component,
        unitsRequired: row.request.unitsRequired,
        hospitalName: row.request.hospital?.name ?? row.request.hospitalNameSnapshot ?? 'Hospital not listed',
        state: row.request.state,
        district: row.request.district,
        city: row.request.city,
        area: row.request.area,
        neededBy: row.request.neededBy ? row.request.neededBy.toISOString() : null,
        createdAt: row.request.createdAt.toISOString(),
      },
    })),
  }
}

// ---------------------------------------------------------------------------
// Confirm, fulfil, cancel, expire
// ---------------------------------------------------------------------------

async function loadCoordinatedRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
): Promise<{
  id: string
  code: string
  status: RequestStatus
  hospitalId: string | null
  unitsRequired: number
  requestedById: string
}> {
  const request = await client.bloodRequest.findUnique({
    where: { id: requestId },
    select: { id: true, code: true, status: true, hospitalId: true, unitsRequired: true, requestedById: true },
  })
  if (!request) throw notFound('Request not found')
  await assertCanCoordinate(client, actor, request)
  return request
}

export async function confirmRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await loadCoordinatedRequest(client, actor, requestId)
  if (request.status !== 'DONOR_RESPONDED') {
    throw new AppError(409, 'CONFLICT', 'Request must be MATCHED with an accepted donor before it can move to IN_PROGRESS.')
  }
  await client.$transaction(async tx => {
    await tx.bloodRequest.update({ where: { id: request.id }, data: { status: 'HOSPITAL_CONFIRMED' } })
    await tx.requestTimelineEntry.create({
      data: {
        requestId: request.id,
        type: 'HOSPITAL_CONFIRMED',
        message: 'Hospital staff confirmed emergency coordination is in progress. Blood-bank staff must still confirm donor eligibility and compatibility.',
        actorId: actor.userId,
        actorRole: actorRole(actor),
      },
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_IN_PROGRESS',
    entityType: 'BloodRequest',
    entityId: request.id,
    ...meta,
  })
  publishRealtime({
    type: 'sos.hospital_acknowledged',
    data: { requestId: request.id, code: request.code, status: 'HOSPITAL_CONFIRMED' },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${request.id}:hospital-confirmed`,
  })
  return getRequestDetail(client, actor, request.id)
}

export async function fulfillRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  unitsFulfilled: number,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await loadCoordinatedRequest(client, actor, requestId)
  if (request.status !== 'HOSPITAL_CONFIRMED') {
    throw new AppError(409, 'CONFLICT', 'Request must be IN_PROGRESS before it can be marked FULFILLED.')
  }
  if (unitsFulfilled > request.unitsRequired) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
      { path: 'unitsFulfilled', message: `unitsFulfilled cannot exceed unitsRequired (${request.unitsRequired}).` },
    ])
  }
  await client.$transaction(async tx => {
    await tx.bloodRequest.update({
      where: { id: request.id },
      data: { status: 'FULFILLED', unitsFulfilled, closedAt: new Date() },
    })
    await tx.requestTimelineEntry.create({
      data: {
        requestId: request.id,
        type: 'FULFILLED',
        message: `Hospital staff recorded fulfillment: ${unitsFulfilled} of ${request.unitsRequired} requested unit(s).`,
        actorId: actor.userId,
        actorRole: actorRole(actor),
        metadata: { unitsFulfilled, unitsRequired: request.unitsRequired },
      },
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_FULFILLED',
    entityType: 'BloodRequest',
    entityId: request.id,
    metadata: { unitsFulfilled, unitsRequired: request.unitsRequired },
    ...meta,
  })
  publishRealtime({
    type: 'sos.fulfilled',
    data: {
      requestId: request.id,
      code: request.code,
      status: 'FULFILLED',
      unitsFulfilled,
      unitsRequired: request.unitsRequired,
    },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${request.id}:fulfilled`,
  })
  return getRequestDetail(client, actor, request.id)
}

export async function cancelRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  reason: string | undefined,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await client.bloodRequest.findUnique({
    where: { id: requestId },
    select: { id: true, code: true, status: true, hospitalId: true, requestedById: true },
  })
  if (!request) throw notFound('Request not found')

  const isRequester = request.requestedById === actor.userId && actor.permissions.includes('requests.cancel.own')
  let allowed = isAdmin(actor) || isRequester
  if (!allowed && request.hospitalId && actor.permissions.includes('requests.coordinate')) {
    const staffIds = await getStaffHospitalIds(client, actor.userId)
    allowed = staffIds.includes(request.hospitalId)
  }
  if (!allowed) throw notFound('Request not found')
  if (CLOSED_STATUSES.includes(request.status)) {
    throw new AppError(409, 'CONFLICT', 'Request is already closed.')
  }

  const cancelledReason = reason?.trim() || null
  await client.$transaction(async tx => {
    await tx.bloodRequest.update({
      where: { id: request.id },
      data: { status: 'CANCELLED', cancelledReason, closedAt: new Date() },
    })
    await tx.donorMatch.updateMany({
      where: { requestId: request.id, status: { in: [...OPEN_MATCH_STATUSES] } },
      data: { status: 'CANCELLED' },
    })
    await tx.requestTimelineEntry.create({
      data: {
        requestId: request.id,
        type: 'CANCELLED',
        message: 'Request cancelled.',
        actorId: actor.userId,
        actorRole: actorRole(actor),
        metadata: { reason: cancelledReason },
      },
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_CANCELLED',
    entityType: 'BloodRequest',
    entityId: request.id,
    ...meta,
  })
  publishRealtime({
    type: 'sos.cancelled',
    data: { requestId: request.id, code: request.code, status: 'CANCELLED' },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${request.id}:cancelled`,
  })
  return getRequestDetail(client, actor, request.id)
}

export async function expireRequest(
  client: PrismaClient,
  actor: Actor,
  requestId: string,
  meta: RequestMeta,
): Promise<RequestDto> {
  const request = await loadCoordinatedRequest(client, actor, requestId)
  if (CLOSED_STATUSES.includes(request.status)) {
    throw new AppError(409, 'CONFLICT', 'Request is already closed.')
  }
  await client.$transaction(async tx => {
    await tx.bloodRequest.update({ where: { id: request.id }, data: { status: 'EXPIRED', closedAt: new Date() } })
    await tx.donorMatch.updateMany({
      where: { requestId: request.id, status: { in: [...OPEN_MATCH_STATUSES] } },
      data: { status: 'EXPIRED' },
    })
    await tx.requestTimelineEntry.create({
      data: {
        requestId: request.id,
        type: 'CANCELLED',
        message: 'Request expired without a recorded fulfillment.',
        actorId: actor.userId,
        actorRole: actorRole(actor),
        metadata: { reason: 'EXPIRED' },
      },
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'SOS_EXPIRED',
    entityType: 'BloodRequest',
    entityId: request.id,
    ...meta,
  })
  publishRealtime({
    type: 'sos.status_changed',
    data: { requestId: request.id, code: request.code, status: 'EXPIRED', reason: 'EXPIRED' },
    scopes: sosEventScopes(request.requestedById, request.hospitalId),
    dedupeKey: `sos:${request.id}:expired`,
  })
  return getRequestDetail(client, actor, request.id)
}

// ---------------------------------------------------------------------------
// Directory and staff linking
// ---------------------------------------------------------------------------

export async function listVerifiedHospitals(
  client: PrismaClient,
  query: { state?: string; district?: string; limit: number },
): Promise<{ items: HospitalPublicDto[] }> {
  const rows = await client.hospital.findMany({
    where: {
      verificationStatus: 'VERIFIED',
      ...(query.state ? { state: { equals: query.state, mode: 'insensitive' } } : {}),
      ...(query.district ? { district: { equals: query.district, mode: 'insensitive' } } : {}),
    },
    select: { id: true, name: true, type: true, state: true, district: true, city: true },
    orderBy: { name: 'asc' },
    take: query.limit,
  })
  return { items: rows }
}

export async function linkHospitalStaff(
  client: PrismaClient,
  actor: Actor,
  hospitalId: string,
  input: { userId: string; staffRole: string },
  meta: RequestMeta,
): Promise<{ staff: { id: string; userId: string; hospitalId: string; staffRole: string; isActive: boolean } }> {
  if (!isAdmin(actor)) {
    const staffIds = await getStaffHospitalIds(client, actor.userId)
    if (!staffIds.includes(hospitalId)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to manage staff for this hospital.')
    }
  }
  const hospital = await client.hospital.findUnique({ where: { id: hospitalId }, select: { id: true } })
  if (!hospital) throw notFound('Hospital not found')
  const user = await client.user.findUnique({
    where: { id: input.userId },
    select: { id: true, deletedAt: true },
  })
  if (!user || user.deletedAt) throw notFound('User not found')

  const staffRoleRow = await client.role.findUnique({ where: { code: 'HOSPITAL_STAFF' }, select: { id: true } })
  if (!staffRoleRow) throw new AppError(500, 'INTERNAL_ERROR', 'Role reference data is missing. Run the database seed.')

  const staff = await client.$transaction(async tx => {
    await tx.userRole.upsert({
      where: { userId_roleId: { userId: input.userId, roleId: staffRoleRow.id } },
      update: {},
      create: { userId: input.userId, roleId: staffRoleRow.id, assignedBy: actor.userId },
    })
    return tx.hospitalStaff.upsert({
      where: { userId_hospitalId: { userId: input.userId, hospitalId } },
      update: { isActive: true, staffRole: input.staffRole },
      create: { userId: input.userId, hospitalId, staffRole: input.staffRole },
      select: { id: true, userId: true, hospitalId: true, staffRole: true, isActive: true },
    })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'HOSPITAL_STAFF_LINKED',
    entityType: 'HospitalStaff',
    entityId: staff.id,
    metadata: { hospitalId, userId: input.userId, staffRole: input.staffRole },
    ...meta,
  })
  return { staff }
}

