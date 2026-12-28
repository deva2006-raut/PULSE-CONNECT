import type { Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { safeAudit } from '../users/service.ts'
import {
  getActiveBloodBankIdsForActor,
  getActiveHospitalIdsForActor,
  isAdminActor,
  type EcosystemActor,
} from './access.ts'
import { CAMPAIGN_CONSENT_VERSION, CAMPAIGN_STATUS_TRANSITIONS } from './constants.ts'

async function canManageCampaign(
  client: PrismaClient,
  actor: EcosystemActor,
  campaign: { organizerHospitalId: string | null; organizerBloodBankId: string | null; createdById: string },
): Promise<boolean> {
  if (isAdminActor(actor)) return true
  if (!actor.permissions.includes('donations.manage')) return false
  if (campaign.organizerHospitalId) {
    const hospitalIds = await getActiveHospitalIdsForActor(client, actor.userId)
    if (hospitalIds.includes(campaign.organizerHospitalId)) return true
  }
  if (campaign.organizerBloodBankId) {
    const bankIds = await getActiveBloodBankIdsForActor(client, actor.userId)
    if (bankIds.includes(campaign.organizerBloodBankId)) return true
  }
  return false
}

export async function listCampaigns(
  client: PrismaClient,
  query: { state?: string; district?: string; status?: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED'; limit: number },
) {
  const where: Prisma.DonationCampaignWhereInput = {
    ...(query.state ? { state: { equals: query.state, mode: 'insensitive' } } : {}),
    ...(query.district ? { district: { equals: query.district, mode: 'insensitive' } } : {}),
    ...(query.status ? { status: query.status } : {}),
  }

  const rows = await client.donationCampaign.findMany({
    where,
    orderBy: [{ startsAt: 'asc' }, { createdAt: 'desc' }],
    take: query.limit,
    select: {
      id: true,
      title: true,
      description: true,
      state: true,
      district: true,
      city: true,
      venue: true,
      startsAt: true,
      endsAt: true,
      targetUnits: true,
      status: true,
      organizerHospitalId: true,
      organizerBloodBankId: true,
      createdAt: true,
      organizerHospital: { select: { id: true, name: true } },
      organizerBloodBank: { select: { id: true, name: true } },
      registrations: {
        select: { status: true },
      },
    },
  })

  return {
    items: rows.map(row => {
      const registeredCount = row.registrations.filter(r => r.status === 'REGISTERED').length
      const attendedCount = row.registrations.filter(r => r.status === 'ATTENDED').length
      const cancelledCount = row.registrations.filter(r => r.status === 'CANCELLED').length
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        state: row.state,
        district: row.district,
        city: row.city,
        venue: row.venue,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        targetUnits: row.targetUnits,
        status: row.status,
        organizer: row.organizerBloodBank
          ? { kind: 'BLOOD_BANK' as const, id: row.organizerBloodBank.id, name: row.organizerBloodBank.name }
          : row.organizerHospital
            ? { kind: 'HOSPITAL' as const, id: row.organizerHospital.id, name: row.organizerHospital.name }
            : null,
        progress: {
          registeredCount,
          attendedCount,
          cancelledCount,
          // Confirmed donations come only from attended/verified records; never fabricated.
          confirmedDonations: attendedCount,
          targetUnits: row.targetUnits,
        },
        createdAt: row.createdAt.toISOString(),
      }
    }),
    count: rows.length,
    notice: 'Confirmed counts reflect only staff-verified ATTENDED registrations. Target units are planning goals, not completed donations.',
  }
}

export async function createCampaign(
  client: PrismaClient,
  actor: EcosystemActor,
  input: {
    title: string
    description?: string
    organizerHospitalId?: string
    organizerBloodBankId?: string
    state: string
    district: string
    city: string
    venue: string
    startsAt: string
    endsAt: string
    targetUnits: number
  },
  meta: RequestMeta,
) {
  const startsAt = new Date(input.startsAt)
  const endsAt = new Date(input.endsAt)
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Campaign end time must be after start time.')
  }

  if (input.organizerHospitalId && input.organizerBloodBankId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Specify either organizerHospitalId or organizerBloodBankId, not both.')
  }

  const admin = isAdminActor(actor)
  let organizerHospitalId = input.organizerHospitalId ?? null
  let organizerBloodBankId = input.organizerBloodBankId ?? null

  if (organizerHospitalId) {
    const exists = await client.hospital.findUnique({ where: { id: organizerHospitalId }, select: { id: true } })
    if (!exists) throw new AppError(404, 'NOT_FOUND', 'Organizer hospital not found.')
  }
  if (organizerBloodBankId) {
    const exists = await client.bloodBank.findUnique({ where: { id: organizerBloodBankId }, select: { id: true } })
    if (!exists) throw new AppError(404, 'NOT_FOUND', 'Organizer blood bank not found.')
  }

  if (!admin) {
    const [hospitalIds, bankIds] = await Promise.all([
      getActiveHospitalIdsForActor(client, actor.userId),
      getActiveBloodBankIdsForActor(client, actor.userId),
    ])
    if (organizerHospitalId && !hospitalIds.includes(organizerHospitalId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only create campaigns for your linked hospital.')
    }
    if (organizerBloodBankId && !bankIds.includes(organizerBloodBankId)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only create campaigns for your linked blood bank.')
    }
    if (!organizerHospitalId && !organizerBloodBankId) {
      if (bankIds.length > 0) organizerBloodBankId = bankIds[0]!
      else if (hospitalIds.length > 0) organizerHospitalId = hospitalIds[0]!
      else throw new AppError(403, 'FORBIDDEN', 'An active hospital or blood bank link is required to create a campaign.')
    }
  }

  const created = await client.donationCampaign.create({
    data: {
      title: input.title,
      description: input.description ?? null,
      organizerHospitalId,
      organizerBloodBankId,
      createdById: actor.userId,
      state: input.state,
      district: input.district,
      city: input.city,
      venue: input.venue,
      startsAt,
      endsAt,
      targetUnits: input.targetUnits,
      status: 'PLANNED',
    },
    select: {
      id: true,
      title: true,
      description: true,
      state: true,
      district: true,
      city: true,
      venue: true,
      startsAt: true,
      endsAt: true,
      targetUnits: true,
      status: true,
      organizerHospitalId: true,
      organizerBloodBankId: true,
      createdAt: true,
    },
  })

  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actor.roles[0] ?? null,
    action: 'campaign.created',
    entityType: 'DonationCampaign',
    entityId: created.id,
    ...meta,
    metadata: {
      organizerHospitalId,
      organizerBloodBankId,
      targetUnits: input.targetUnits,
      status: 'PLANNED',
    },
  })

  return {
    campaign: {
      ...created,
      startsAt: created.startsAt.toISOString(),
      endsAt: created.endsAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
      progress: {
        registeredCount: 0,
        attendedCount: 0,
        cancelledCount: 0,
        confirmedDonations: 0,
        targetUnits: created.targetUnits,
      },
    },
  }
}

export async function getCampaignDetail(
  client: PrismaClient,
  actor: EcosystemActor,
  id: string,
) {
  const row = await client.donationCampaign.findUnique({
    where: { id },
    include: {
      organizerHospital: { select: { id: true, name: true } },
      organizerBloodBank: { select: { id: true, name: true } },
      registrations: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          donorId: true,
          status: true,
          consentGranted: true,
          consentVersion: true,
          consentGrantedAt: true,
          cancelledAt: true,
          notes: true,
          createdAt: true,
          donor: {
            select: {
              id: true,
              bloodGroup: true,
              userId: true,
            },
          },
        },
      },
    },
  })
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Campaign not found.')

  const isManager = await canManageCampaign(client, actor, row)
  const myRegistrationRow = row.registrations.find(r => r.donor.userId === actor.userId) ?? null
  const registeredCount = row.registrations.filter(r => r.status === 'REGISTERED').length
  const attendedCount = row.registrations.filter(r => r.status === 'ATTENDED').length
  const cancelledCount = row.registrations.filter(r => r.status === 'CANCELLED').length

  const auditHistory = isManager
    ? await client.auditLog.findMany({
        where: { entityType: 'DonationCampaign', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: { id: true, action: true, actorRole: true, metadata: true, createdAt: true },
      })
    : []

  return {
    campaign: {
      id: row.id,
      title: row.title,
      description: row.description,
      state: row.state,
      district: row.district,
      city: row.city,
      venue: row.venue,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      targetUnits: row.targetUnits,
      status: row.status,
      organizer: row.organizerBloodBank
        ? { kind: 'BLOOD_BANK' as const, id: row.organizerBloodBank.id, name: row.organizerBloodBank.name }
        : row.organizerHospital
          ? { kind: 'HOSPITAL' as const, id: row.organizerHospital.id, name: row.organizerHospital.name }
          : null,
      progress: {
        registeredCount,
        attendedCount,
        cancelledCount,
        confirmedDonations: attendedCount,
        targetUnits: row.targetUnits,
      },
      createdAt: row.createdAt.toISOString(),
    },
    canManage: isManager,
    myRegistration: myRegistrationRow
      ? {
          id: myRegistrationRow.id,
          status: myRegistrationRow.status,
          consentGranted: myRegistrationRow.consentGranted,
          consentVersion: myRegistrationRow.consentVersion,
          consentGrantedAt: myRegistrationRow.consentGrantedAt?.toISOString() ?? null,
          cancelledAt: myRegistrationRow.cancelledAt?.toISOString() ?? null,
          createdAt: myRegistrationRow.createdAt.toISOString(),
        }
      : null,
    // Manager view exposes anonymous volunteer labels & blood groups only (no full name/phone/address).
    registrations: isManager
      ? row.registrations.map((reg, index) => ({
          id: reg.id,
          volunteerLabel: `Volunteer #${row.registrations.length - index}`,
          bloodGroup: reg.donor.bloodGroup,
          status: reg.status,
          consentGranted: reg.consentGranted,
          consentVersion: reg.consentVersion,
          createdAt: reg.createdAt.toISOString(),
        }))
      : [],
    auditHistory: auditHistory.map(entry => ({
      id: entry.id,
      action: entry.action,
      actorRole: entry.actorRole,
      metadata: entry.metadata,
      createdAt: entry.createdAt.toISOString(),
    })),
  }
}

export async function updateCampaignStatus(
  client: PrismaClient,
  actor: EcosystemActor,
  id: string,
  input: { status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED'; reason?: string },
  meta: RequestMeta,
) {
  const row = await client.donationCampaign.findUnique({ where: { id } })
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Campaign not found.')
  if (!(await canManageCampaign(client, actor, row))) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to manage this campaign.')
  }

  const allowed = CAMPAIGN_STATUS_TRANSITIONS[row.status] ?? []
  if (!allowed.includes(input.status)) {
    throw new AppError(409, 'CONFLICT', `Cannot change campaign status from ${row.status} to ${input.status}.`)
  }

  const updated = await client.donationCampaign.update({
    where: { id },
    data: { status: input.status },
    select: { id: true, status: true, updatedAt: true },
  })

  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actor.roles[0] ?? null,
    action: 'campaign.status_updated',
    entityType: 'DonationCampaign',
    entityId: id,
    ...meta,
    metadata: { from: row.status, to: input.status, reason: input.reason ?? null },
  })

  return {
    campaign: { id: updated.id, status: updated.status, updatedAt: updated.updatedAt.toISOString() },
  }
}

export async function registerForCampaign(
  client: PrismaClient,
  actor: EcosystemActor,
  campaignId: string,
  input: { consentGranted: true; consentVersion?: string; notes?: string },
  meta: RequestMeta,
  now: Date = new Date(),
) {
  const campaign = await client.donationCampaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new AppError(404, 'NOT_FOUND', 'Campaign not found.')
  if (campaign.status !== 'PLANNED' && campaign.status !== 'ACTIVE') {
    throw new AppError(409, 'CONFLICT', 'Volunteer registration is closed for this campaign.')
  }

  const donor = await client.donor.findUnique({
    where: { userId: actor.userId },
    select: { id: true },
  })
  if (!donor) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Create your donor profile before registering for a campaign.')
  }

  const existing = await client.campaignRegistration.findUnique({
    where: { campaignId_donorId: { campaignId, donorId: donor.id } },
  })

  const consentVersion = input.consentVersion || CAMPAIGN_CONSENT_VERSION
  const registration = existing
    ? await client.campaignRegistration.update({
        where: { id: existing.id },
        data: {
          status: 'REGISTERED',
          consentGranted: true,
          consentVersion,
          consentGrantedAt: now,
          cancelledAt: null,
          notes: input.notes ?? null,
        },
        select: { id: true, status: true, consentGranted: true, consentVersion: true, consentGrantedAt: true, createdAt: true },
      })
    : await client.campaignRegistration.create({
        data: {
          campaignId,
          donorId: donor.id,
          status: 'REGISTERED',
          consentGranted: true,
          consentVersion,
          consentGrantedAt: now,
          notes: input.notes ?? null,
        },
        select: { id: true, status: true, consentGranted: true, consentVersion: true, consentGrantedAt: true, createdAt: true },
      })

  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actor.roles[0] ?? null,
    action: 'campaign.registration.created',
    entityType: 'DonationCampaign',
    entityId: campaignId,
    ...meta,
    metadata: { registrationId: registration.id, consentVersion, consentGranted: true },
  })

  return {
    registration: {
      id: registration.id,
      status: registration.status,
      consentGranted: registration.consentGranted,
      consentVersion: registration.consentVersion,
      consentGrantedAt: registration.consentGrantedAt?.toISOString() ?? null,
      createdAt: registration.createdAt.toISOString(),
    },
  }
}

export async function withdrawCampaignRegistration(
  client: PrismaClient,
  actor: EcosystemActor,
  campaignId: string,
  meta: RequestMeta,
  now: Date = new Date(),
) {
  const donor = await client.donor.findUnique({
    where: { userId: actor.userId },
    select: { id: true },
  })
  if (!donor) throw new AppError(404, 'NOT_FOUND', 'No campaign registration found for your account.')

  const existing = await client.campaignRegistration.findUnique({
    where: { campaignId_donorId: { campaignId, donorId: donor.id } },
  })
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'You are not registered for this campaign.')

  const updated = await client.campaignRegistration.update({
    where: { id: existing.id },
    data: { status: 'CANCELLED', cancelledAt: now },
    select: { id: true, status: true, cancelledAt: true },
  })

  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actor.roles[0] ?? null,
    action: 'campaign.registration.withdrawn',
    entityType: 'DonationCampaign',
    entityId: campaignId,
    ...meta,
    metadata: { registrationId: updated.id },
  })

  return {
    registration: {
      id: updated.id,
      status: updated.status,
      cancelledAt: updated.cancelledAt?.toISOString() ?? null,
    },
  }
}

export async function updateRegistrationStatus(
  client: PrismaClient,
  actor: EcosystemActor,
  campaignId: string,
  registrationId: string,
  input: { status: 'ATTENDED' | 'CANCELLED' | 'NO_SHOW'; notes?: string },
  meta: RequestMeta,
  now: Date = new Date(),
) {
  const campaign = await client.donationCampaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new AppError(404, 'NOT_FOUND', 'Campaign not found.')
  if (!(await canManageCampaign(client, actor, campaign))) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to confirm attendance for this campaign.')
  }
  if (campaign.status === 'CANCELLED' && input.status === 'ATTENDED') {
    throw new AppError(409, 'CONFLICT', 'Cannot confirm attendance on a cancelled campaign.')
  }

  const registration = await client.campaignRegistration.findFirst({
    where: { id: registrationId, campaignId },
  })
  if (!registration) throw new AppError(404, 'NOT_FOUND', 'Registration not found.')

  const updated = await client.campaignRegistration.update({
    where: { id: registrationId },
    data: {
      status: input.status,
      ...(input.status === 'CANCELLED' ? { cancelledAt: now } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    },
    select: { id: true, status: true, updatedAt: true },
  })

  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actor.roles[0] ?? null,
    action: 'campaign.registration.status_updated',
    entityType: 'DonationCampaign',
    entityId: campaignId,
    ...meta,
    metadata: { registrationId, from: registration.status, to: input.status },
  })

  return {
    registration: {
      id: updated.id,
      status: updated.status,
      updatedAt: updated.updatedAt.toISOString(),
    },
  }
}
