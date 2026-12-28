import type { PrismaClient } from '../../generated/prisma/client.ts'
import { getAnalyticsOverview } from '../analytics/service.ts'
import { classifyRealtimeFreshness } from '../assistant/operationalStatus.ts'
import { getRealtimeHub } from '../realtime/publisher.ts'
import { getTrustGuardSummary } from '../trustguard/service.ts'
import {
  getActiveBloodBankIdsForActor,
  getActiveHospitalIdsForActor,
  isAdminActor,
  type EcosystemActor,
} from './access.ts'
import { ADVISORY_ENFORCEMENT } from './constants.ts'

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const v of values) counts[v] = (counts[v] ?? 0) + 1
  return counts
}

/**
 * Permission-protected Healthcare Command Center aggregate summary.
 * Enforces tenant/facility isolation and never exposes patient or donor PII.
 */
export async function getCommandCenterSummary(
  client: PrismaClient,
  actor: EcosystemActor,
  input: { horizonDays: number },
  now: Date = new Date(),
) {
  const admin = isAdminActor(actor)
  const [hospitalIds, bankIds] = admin
    ? [[], []]
    : await Promise.all([
        getActiveHospitalIdsForActor(client, actor.userId),
        getActiveBloodBankIdsForActor(client, actor.userId),
      ])

  const hospitalWhere = admin ? {} : { id: { in: hospitalIds } }
  const bankWhere = admin ? {} : { id: { in: bankIds } }
  const requestWhere = admin
    ? {}
    : hospitalIds.length > 0
      ? { hospitalId: { in: hospitalIds } }
      : { requestedById: actor.userId }
  const transferWhere = admin
    ? {}
    : {
        OR: [
          ...(bankIds.length > 0 ? [{ fromBloodBankId: { in: bankIds } }, { toBloodBankId: { in: bankIds } }] : []),
          ...(hospitalIds.length > 0 ? [{ toHospitalId: { in: hospitalIds } }] : []),
        ],
      }

  const hasFacilityScope = admin || hospitalIds.length > 0 || bankIds.length > 0
  const nearExpiryThreshold = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const [hospitals, banks, requests, transfers, campaigns, unitRows] = await Promise.all([
    client.hospital.findMany({
      where: hospitalWhere,
      select: { id: true, verificationStatus: true },
    }),
    client.bloodBank.findMany({
      where: bankWhere,
      select: { id: true, verificationStatus: true },
    }),
    client.bloodRequest.findMany({
      where: requestWhere,
      select: { status: true, priority: true, type: true },
    }),
    hasFacilityScope
      ? client.transfer.findMany({
          where: transferWhere,
          select: { status: true },
        })
      : Promise.resolve([]),
    client.donationCampaign.findMany({
      where: admin
        ? {}
        : {
            OR: [
              ...(hospitalIds.length > 0 ? [{ organizerHospitalId: { in: hospitalIds } }] : []),
              ...(bankIds.length > 0 ? [{ organizerBloodBankId: { in: bankIds } }] : []),
              { status: { in: ['PLANNED', 'ACTIVE'] } },
            ],
          },
      select: {
        status: true,
        registrations: { select: { status: true } },
      },
    }),
    hasFacilityScope
      ? client.inventoryUnit.findMany({
          where: admin ? {} : { bloodBankId: { in: bankIds } },
          select: { status: true, expiryDate: true },
        })
      : Promise.resolve([]),
  ])

  let availableUnits = 0
  let reservedUnits = 0
  let quarantinedUnits = 0
  let nearExpiryUnits = 0
  for (const unit of unitRows) {
    if (unit.status === 'AVAILABLE') {
      availableUnits += 1
      if (unit.expiryDate <= nearExpiryThreshold) nearExpiryUnits += 1
    } else if (unit.status === 'RESERVED') {
      reservedUnits += 1
    } else if (unit.status === 'QUARANTINED') {
      quarantinedUnits += 1
    }
  }

  let totalRegisteredVolunteers = 0
  let totalConfirmedDonations = 0
  for (const c of campaigns) {
    for (const r of c.registrations) {
      if (r.status === 'REGISTERED') totalRegisteredVolunteers += 1
      if (r.status === 'ATTENDED') totalConfirmedDonations += 1
    }
  }

  // Integrate Predictive Intelligence overview safely
  let predictive: Record<string, unknown> | null = null
  if (actor.permissions.includes('analytics.read')) {
    try {
      const overview = await getAnalyticsOverview(client, actor, { horizonDays: input.horizonDays }, now)
      predictive = {
        available: true,
        validationStatus: overview.validationStatus,
        dataOrigin: overview.dataOrigin,
        modelVersion: overview.modelVersion,
        horizonDays: overview.horizonDays,
      }
    } catch {
      predictive = { available: false, reason: 'Predictive overview could not be computed for this scope.' }
    }
  }

  // Integrate TrustGuard summary only for callers with flags.review
  let trustGuard: Record<string, unknown>
  if (actor.permissions.includes('flags.review')) {
    try {
      const tg = await getTrustGuardSummary(client)
      trustGuard = { available: true, restricted: false, summary: tg }
    } catch {
      trustGuard = { available: false, restricted: false, reason: 'TrustGuard summary unavailable.' }
    }
  } else {
    trustGuard = {
      available: false,
      restricted: true,
      reason: 'TrustGuard advisory summary requires flags.review permission.',
    }
  }

  const hub = getRealtimeHub()
  const realtime = classifyRealtimeFreshness(hub ? hub.status() : null, now)

  const openSosStatuses = ['SUBMITTED', 'VALIDATED', 'MATCHING', 'DONORS_NOTIFIED', 'DONOR_RESPONDED', 'ESCALATED']
  const openSosCount = requests.filter(r => openSosStatuses.includes(r.status)).length

  return {
    asOf: now.toISOString(),
    scope: admin ? 'PLATFORM' : 'AUTHORIZED_FACILITIES',
    privacyNotice: 'Aggregate operational counts only. No patient or donor personal information is included.',
    hospitals: {
      total: hospitals.length,
      byVerificationStatus: countBy(hospitals.map(h => h.verificationStatus)),
    },
    bloodBanks: {
      total: banks.length,
      byVerificationStatus: countBy(banks.map(b => b.verificationStatus)),
      inventory: {
        availableUnits,
        reservedUnits,
        quarantinedUnits,
        nearExpiryUnits,
        lowStockIndicator: availableUnits < 5,
      },
    },
    sos: {
      total: requests.length,
      openCount: openSosCount,
      byStatus: countBy(requests.map(r => r.status)),
      byPriority: countBy(requests.map(r => r.priority)),
    },
    networkActivity: {
      transfersTotal: transfers.length,
      transfersByStatus: countBy(transfers.map(t => t.status)),
    },
    campaigns: {
      total: campaigns.length,
      byStatus: countBy(campaigns.map(c => c.status)),
      registeredVolunteers: totalRegisteredVolunteers,
      confirmedDonations: totalConfirmedDonations,
      note: 'Confirmed donations count only staff-verified ATTENDED registrations.',
    },
    predictive,
    trustGuard,
    realtime,
    ...ADVISORY_ENFORCEMENT,
  }
}
