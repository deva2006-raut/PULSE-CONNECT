import type { Prisma, RequestStatus } from '../../generated/prisma/client.ts'

/** Lifecycle statuses exposed by the SOS API, mapped onto the existing database enum. */
export type LifecycleStatus =
  | 'PENDING'
  | 'VERIFIED'
  | 'MATCHING'
  | 'MATCHED'
  | 'IN_PROGRESS'
  | 'FULFILLED'
  | 'CANCELLED'
  | 'EXPIRED'

export const LIFECYCLE_ORDER: readonly LifecycleStatus[] = [
  'PENDING', 'VERIFIED', 'MATCHING', 'MATCHED', 'IN_PROGRESS', 'FULFILLED', 'CANCELLED', 'EXPIRED',
]

/**
 * Existing schema keeps RequestStatus values (SUBMITTED, VALIDATED, MATCHING,
 * DONORS_NOTIFIED, DONOR_RESPONDED, ESCALATED, HOSPITAL_CONFIRMED, FULFILLED,
 * CANCELLED, EXPIRED). The API groups them into the SOS lifecycle.
 */
export function toLifecycleStatus(dbStatus: RequestStatus): LifecycleStatus {
  switch (dbStatus) {
    case 'SUBMITTED':
      return 'PENDING'
    case 'VALIDATED':
      return 'VERIFIED'
    case 'MATCHING':
    case 'DONORS_NOTIFIED':
    case 'ESCALATED':
      return 'MATCHING'
    case 'DONOR_RESPONDED':
      return 'MATCHED'
    case 'HOSPITAL_CONFIRMED':
      return 'IN_PROGRESS'
    case 'FULFILLED':
      return 'FULFILLED'
    case 'CANCELLED':
      return 'CANCELLED'
    case 'EXPIRED':
      return 'EXPIRED'
    default:
      return 'PENDING'
  }
}

/** Approximate distance band. Exact coordinates are never shown to API clients. */
export function distanceBand(distanceKm: number | null): string | null {
  if (distanceKm === null || Number.isNaN(distanceKm)) return null
  const lower = Math.floor(Math.max(0, distanceKm) / 5) * 5
  return `${lower}-${lower + 5} km`
}

export const requestInclude = {
  hospital: { select: { id: true, name: true } },
} satisfies Prisma.BloodRequestInclude

export type RequestRow = Prisma.BloodRequestGetPayload<{ include: typeof requestInclude }>

export const matchSummaryInclude = {
  response: { select: { response: true, reason: true, createdAt: true } },
} satisfies Prisma.DonorMatchInclude

export type MatchRow = Prisma.DonorMatchGetPayload<{ include: typeof matchSummaryInclude }>

export interface MatchSummaryDto {
  id: string
  donorLabel: string
  wave: number
  rank: number | null
  status: string
  distanceBand: string | null
  compatibilityNote: string | null
  notifiedAt: string | null
  respondedAt: string | null
  expiresAt: string | null
  response: { type: string; reason: string | null; createdAt: string } | null
}

export interface TimelineEntryDto {
  id: string
  type: string
  message: string
  actorRole: string | null
  createdAt: string
  metadata: Prisma.JsonValue | null
}

export interface RequestDto {
  id: string
  code: string
  type: string
  priority: string
  status: LifecycleStatus
  dbStatus: string
  escalated: boolean
  bloodGroup: string
  component: string
  unitsRequired: number
  unitsFulfilled: number
  patientName: string
  patientAge: number | null
  patientGender: string | null
  hospital: { id: string | null; name: string }
  state: string
  district: string
  city: string | null
  area: string | null
  searchRadiusKm: number
  neededBy: string | null
  isDuplicateSuspect: boolean
  duplicateOfId: string | null
  hasContactPhone: boolean
  cancelledReason: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  matches?: MatchSummaryDto[]
  timeline?: TimelineEntryDto[]
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null)

const toNumber = (value: Prisma.Decimal | null): number | null => (value === null ? null : Number(value))

export function toMatchSummary(match: MatchRow): MatchSummaryDto {
  // Donor identity, contact details and exact coordinates are intentionally omitted.
  return {
    id: match.id,
    donorLabel: `Donor #${match.rank ?? match.wave}`,
    wave: match.wave,
    rank: match.rank,
    status: match.status,
    distanceBand: distanceBand(toNumber(match.distanceKm)),
    compatibilityNote: match.compatibilityNote,
    notifiedAt: iso(match.notifiedAt),
    respondedAt: iso(match.respondedAt),
    expiresAt: iso(match.expiresAt),
    response: match.response
      ? {
          type: match.response.response,
          reason: match.response.reason,
          createdAt: match.response.createdAt.toISOString(),
        }
      : null,
  }
}

export function toTimelineEntry(entry: {
  id: string
  type: string
  message: string
  actorRole: string | null
  createdAt: Date
  metadata: Prisma.JsonValue | null
}): TimelineEntryDto {
  return {
    id: entry.id,
    type: entry.type,
    message: entry.message,
    actorRole: entry.actorRole,
    createdAt: entry.createdAt.toISOString(),
    metadata: entry.metadata ?? null,
  }
}

export function toRequestDto(
  row: RequestRow,
  extras: { matches?: MatchSummaryDto[]; timeline?: TimelineEntryDto[] } = {},
): RequestDto {
  const dto: RequestDto = {
    id: row.id,
    code: row.code,
    type: row.type,
    priority: row.priority,
    status: toLifecycleStatus(row.status),
    dbStatus: row.status,
    escalated: row.status === 'ESCALATED',
    bloodGroup: row.bloodGroup,
    component: row.component,
    unitsRequired: row.unitsRequired,
    unitsFulfilled: row.unitsFulfilled,
    patientName: row.patientName,
    patientAge: row.patientAge,
    patientGender: row.patientGender,
    hospital: {
      id: row.hospital?.id ?? row.hospitalId ?? null,
      name: row.hospital?.name ?? row.hospitalNameSnapshot ?? 'Hospital not listed',
    },
    state: row.state,
    district: row.district,
    city: row.city,
    area: row.area,
    searchRadiusKm: row.searchRadiusKm,
    neededBy: iso(row.neededBy),
    isDuplicateSuspect: row.isDuplicateSuspect,
    duplicateOfId: row.duplicateOfId,
    hasContactPhone: row.contactPhoneEncrypted !== null,
    cancelledReason: row.cancelledReason,
    closedAt: iso(row.closedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
  if (extras.matches) dto.matches = extras.matches
  if (extras.timeline) dto.timeline = extras.timeline
  return dto
}

export interface DonorMatchDto {
  id: string
  status: string
  wave: number
  compatibilityNote: string | null
  distanceBand: string | null
  expiresAt: string | null
  notifiedAt: string | null
  respondedAt: string | null
  response: { type: string; reason: string | null; createdAt: string } | null
  request: {
    id: string
    code: string
    status: LifecycleStatus
    priority: string
    bloodGroup: string
    component: string
    unitsRequired: number
    hospitalName: string
    state: string
    district: string
    city: string | null
    area: string | null
    neededBy: string | null
    createdAt: string
  }
}

export interface HospitalPublicDto {
  id: string
  name: string
  type: string
  state: string
  district: string
  city: string
}
