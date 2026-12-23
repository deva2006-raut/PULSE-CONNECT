import type { AvailabilityStatus, ConsentType, Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { writeAuditLog } from '../../services/auditLog.ts'
import { safeAudit } from '../users/service.ts'

export interface DonorActor {
  userId: string
  roles: string[]
  permissions: string[]
}

export const DONOR_CONSENT_TYPES: readonly ConsentType[] = [
  'DATA_PROCESSING',
  'LOCATION_SHARING',
  'NOTIFICATIONS',
  'EMERGENCY_CONTACT',
]

const CONSENT_VERSION = '2026-1'

const donorInclude = {
  user: { select: { fullName: true } },
  consents: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.DonorInclude

type DonorRow = Prisma.DonorGetPayload<{ include: typeof donorInclude }>

export interface DonorConsentDto {
  type: ConsentType
  granted: boolean
  version: string | null
  grantedAt: string | null
  revokedAt: string | null
}

export interface DonorProfileDto {
  id: string
  fullName: string
  bloodGroup: string
  availability: AvailabilityStatus
  verificationStatus: string
  searchRadiusKm: number
  state: string | null
  district: string | null
  tehsil: string | null
  approxArea: string | null
  lastDonationDate: string | null
  notifyEmail: boolean
  notifyPush: boolean
  notifySms: boolean
  matchingReady: boolean
  consents: DonorConsentDto[]
  createdAt: string
  updatedAt: string
}

function effectiveConsents(rows: DonorRow['consents']): DonorConsentDto[] {
  return DONOR_CONSENT_TYPES.map(type => {
    const latest = rows.find(row => row.type === type)
    if (!latest) {
      return { type, granted: false, version: null, grantedAt: null, revokedAt: null }
    }
    return {
      type,
      granted: latest.granted && latest.revokedAt === null,
      version: latest.version,
      grantedAt: latest.granted ? latest.grantedAt.toISOString() : null,
      revokedAt: latest.revokedAt ? latest.revokedAt.toISOString() : null,
    }
  })
}

function hasActiveConsent(rows: DonorRow['consents'], type: ConsentType): boolean {
  const latest = rows.find(row => row.type === type)
  return Boolean(latest && latest.granted && latest.revokedAt === null)
}

export function toDonorDto(row: DonorRow): DonorProfileDto {
  const consents = effectiveConsents(row.consents)
  const dataProcessing = consents.some(item => item.type === 'DATA_PROCESSING' && item.granted)
  const locationSharing = consents.some(item => item.type === 'LOCATION_SHARING' && item.granted)
  return {
    id: row.id,
    fullName: row.user.fullName,
    bloodGroup: row.bloodGroup,
    availability: row.availability,
    verificationStatus: row.verificationStatus,
    searchRadiusKm: row.searchRadiusKm,
    state: row.state,
    district: row.district,
    tehsil: row.tehsil,
    approxArea: row.approxArea,
    lastDonationDate: row.lastDonationDate ? row.lastDonationDate.toISOString().slice(0, 10) : null,
    notifyEmail: row.notifyEmail,
    notifyPush: row.notifyPush,
    notifySms: row.notifySms,
    matchingReady: row.availability === 'AVAILABLE' && row.verificationStatus === 'VERIFIED' && dataProcessing && locationSharing,
    consents,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function loadDonor(client: PrismaClient, userId: string): Promise<DonorRow> {
  const donor = await client.donor.findUnique({ where: { userId }, include: donorInclude })
  if (!donor) throw notFound('Donor profile not found.')
  return donor
}

async function loadDonorDto(client: PrismaClient, userId: string): Promise<DonorProfileDto> {
  return toDonorDto(await loadDonor(client, userId))
}

export async function getDonorProfile(client: PrismaClient, actor: DonorActor): Promise<{ donor: DonorProfileDto }> {
  return { donor: await loadDonorDto(client, actor.userId) }
}

export async function updateDonorAvailability(
  client: PrismaClient,
  actor: DonorActor,
  availability: AvailabilityStatus,
  meta: RequestMeta,
): Promise<{ donor: DonorProfileDto }> {
  const donor = await loadDonor(client, actor.userId)
  if (availability === 'AVAILABLE') {
    const hasData = hasActiveConsent(donor.consents, 'DATA_PROCESSING')
    const hasLocation = hasActiveConsent(donor.consents, 'LOCATION_SHARING')
    if (!hasData || !hasLocation) {
      throw new AppError(
        409,
        'CONSENT_REQUIRED',
        'Grant data processing and location sharing consent before becoming available.',
      )
    }
  }
  await client.donor.update({ where: { id: donor.id }, data: { availability } })
  await safeAudit(client, {
    actorId: actor.userId,
    action: 'DONOR_AVAILABILITY_UPDATED',
    entityType: 'Donor',
    entityId: donor.id,
    metadata: { from: donor.availability, to: availability },
    ...meta,
  })
  return { donor: await loadDonorDto(client, actor.userId) }
}

export async function listDonorConsents(client: PrismaClient, actor: DonorActor): Promise<{ items: DonorConsentDto[] }> {
  const donor = await loadDonor(client, actor.userId)
  return { items: effectiveConsents(donor.consents) }
}

export async function setDonorConsent(
  client: PrismaClient,
  actor: DonorActor,
  input: { type: ConsentType; granted: boolean; version?: string },
  meta: RequestMeta,
): Promise<{ consent: DonorConsentDto; donor: DonorProfileDto }> {
  const donor = await loadDonor(client, actor.userId)
  const version = input.version ?? CONSENT_VERSION
  const now = new Date()

  await client.$transaction(async tx => {
    if (input.granted) {
      await tx.consentRecord.create({
        data: {
          donorId: donor.id,
          type: input.type,
          version,
          granted: true,
          grantedAt: now,
          ipHash: meta.ipHash,
        },
      })
    } else {
      const active = await tx.consentRecord.findFirst({
        where: { donorId: donor.id, type: input.type, granted: true, revokedAt: null },
        orderBy: { grantedAt: 'desc' },
      })
      if (active) {
        await tx.consentRecord.update({
          where: { id: active.id },
          data: { granted: false, revokedAt: now },
        })
      } else {
        await tx.consentRecord.create({
          data: {
            donorId: donor.id,
            type: input.type,
            version,
            granted: false,
            grantedAt: now,
            revokedAt: now,
            ipHash: meta.ipHash,
          },
        })
      }
      // Revoking a matching consent makes the donor unavailable immediately.
      if ((input.type === 'DATA_PROCESSING' || input.type === 'LOCATION_SHARING') && donor.availability === 'AVAILABLE') {
        await tx.donor.update({ where: { id: donor.id }, data: { availability: 'UNAVAILABLE' } })
      }
    }
    await writeAuditLog(
      {
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: 'DONOR_CONSENT_UPDATED',
        entityType: 'Donor',
        entityId: donor.id,
        metadata: { type: input.type, granted: input.granted, version },
        ipHash: meta.ipHash,
        userAgent: meta.userAgent,
        traceId: meta.traceId,
      },
      tx,
    )
  })

  const [consent, updatedDonor] = await Promise.all([
    loadDonor(client, actor.userId).then(row => effectiveConsents(row.consents).find(item => item.type === input.type)!),
    loadDonorDto(client, actor.userId),
  ])
  return { consent, donor: updatedDonor }
}

export interface DonationDto {
  id: string
  status: string
  bloodGroup: string
  units: number
  scheduledAt: string | null
  donatedAt: string | null
  deferralReason: string | null
  certificateCode: string | null
  createdAt: string
  bloodBank: { id: string; name: string } | null
  hospital: { id: string; name: string } | null
  component: { code: string; name: string } | null
}

const donationInclude = {
  bloodBank: { select: { id: true, name: true } },
  hospital: { select: { id: true, name: true } },
  component: { select: { code: true, name: true } },
} satisfies Prisma.DonationRecordInclude

type DonationRow = Prisma.DonationRecordGetPayload<{ include: typeof donationInclude }>

function toDonationDto(row: DonationRow): DonationDto {
  return {
    id: row.id,
    status: row.status,
    bloodGroup: row.bloodGroup,
    units: row.units,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    donatedAt: row.donatedAt ? row.donatedAt.toISOString() : null,
    deferralReason: row.deferralReason,
    certificateCode: row.certificateCode,
    createdAt: row.createdAt.toISOString(),
    bloodBank: row.bloodBank,
    hospital: row.hospital,
    component: row.component,
  }
}

export async function listDonorDonations(
  client: PrismaClient,
  actor: DonorActor,
  limit: number,
): Promise<{ items: DonationDto[] }> {
  const donor = await loadDonor(client, actor.userId)
  const rows = await client.donationRecord.findMany({
    where: { donorId: donor.id },
    include: donationInclude,
    orderBy: [{ donatedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: limit,
  })
  return { items: rows.map(toDonationDto) }
}

export interface DonorCardDto {
  cardId: string
  fullName: string
  bloodGroup: string
  availability: AvailabilityStatus
  verificationStatus: string
  state: string | null
  district: string | null
  approxArea: string | null
  memberSince: string
  lastDonationDate: string | null
  completedDonations: number
  totalUnits: number
  matchingReady: boolean
  note: string
}

export async function getDonorCard(
  client: PrismaClient,
  actor: DonorActor,
): Promise<{ card: DonorCardDto; donor: DonorProfileDto }> {
  const donor = await loadDonor(client, actor.userId)
  const profile = toDonorDto(donor)
  const completed = await client.donationRecord.findMany({
    where: { donorId: donor.id, status: 'COMPLETED' },
    select: { units: true, donatedAt: true },
    orderBy: { donatedAt: 'desc' },
  })
  const latestDonatedAt = completed.find(item => item.donatedAt)?.donatedAt ?? null
  return {
    card: {
      cardId: `PC-D-${donor.id.replaceAll('-', '').slice(0, 8).toUpperCase()}`,
      fullName: donor.user.fullName,
      bloodGroup: donor.bloodGroup,
      availability: donor.availability,
      verificationStatus: donor.verificationStatus,
      state: donor.state,
      district: donor.district,
      approxArea: donor.approxArea,
      memberSince: donor.createdAt.toISOString().slice(0, 10),
      lastDonationDate: latestDonatedAt ? latestDonatedAt.toISOString().slice(0, 10) : profile.lastDonationDate,
      completedDonations: completed.length,
      totalUnits: completed.reduce((sum, item) => sum + item.units, 0),
      matchingReady: profile.matchingReady,
      note: 'Coordination card only. It is not a government ID and does not certify donation eligibility.',
    },
    donor: profile,
  }
}

