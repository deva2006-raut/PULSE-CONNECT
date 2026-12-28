import type { BloodGroup, ComponentCode, PrismaClient } from '../../generated/prisma/client.ts'
import { resolveAuthorizedFacility, toFiniteNumber, type EcosystemActor } from './access.ts'
import {
  ADVISORY_ENFORCEMENT,
  RESOURCE_ROUTER_LIMITATIONS,
  RESOURCE_ROUTER_VERSION,
  SAFETY_RESERVE_UNITS,
  STALE_INVENTORY_HOURS,
} from './constants.ts'

export interface CandidateBankInput {
  id: string
  name: string
  city: string
  district: string
  state: string
  verificationStatus: string
  latitude: number | null
  longitude: number | null
  availableUnits: number
  screenedUnits: number
  nearExpiryUnits: number
  latestUnitUpdatedAt: Date | null
}

export interface ResourceRecommendation {
  bloodBankId: string
  name: string
  city: string
  district: string
  state: string
  verificationStatus: string
  availableUnits: number
  screenedUnits: number
  surplusAboveReserve: number
  nearExpiryUnits: number
  distanceKm: number | null
  distanceStatus: 'COMPUTED' | 'UNAVAILABLE_MISSING_COORDINATES'
  dataFreshness: 'FRESH' | 'STALE' | 'MISSING'
  score: number
  rank: number
  tier: 'PRIMARY' | 'ALTERNATIVE' | 'LIMITED'
  reasons: string[]
  dataGaps: string[]
  constraints: string[]
  advisoryOnly: true
  automaticAction: 'NONE'
  requiresHumanApproval: true
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/** Haversine distance in km; returns null if any coordinate is missing or out of bounds. */
export function haversineDistanceKm(
  a: { lat: number | null; lng: number | null },
  b: { lat: number | null; lng: number | null },
): number | null {
  if (a.lat === null || a.lng === null || b.lat === null || b.lng === null) return null
  if (Math.abs(a.lat) > 90 || Math.abs(b.lat) > 90 || Math.abs(a.lng) > 180 || Math.abs(b.lng) > 180) return null
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const R = 6371
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
  return round1(R * c)
}

/**
 * Pure advisory Resource Router ranking engine.
 * Never fabricates distance when coordinates are absent.
 * Never executes transfers, reservations or ambulance dispatch.
 */
export function rankResourceCandidates(input: {
  target: { latitude: number | null; longitude: number | null; district: string; state: string; excludeBankId?: string | null }
  candidates: CandidateBankInput[]
  requiredUnits: number
  now: Date
  maxResults: number
}): {
  recommendations: ResourceRecommendation[]
  alternatives: ResourceRecommendation[]
  gapDetected: boolean
  summaryMissingData: string[]
} {
  const { target, candidates, requiredUnits, now, maxResults } = input
  const staleCutoffMs = STALE_INVENTORY_HOURS * 60 * 60 * 1000
  const globalGaps = new Set<string>()

  if (target.latitude === null || target.longitude === null) {
    globalGaps.add('Target facility coordinates are missing; distance cannot be calculated reliably.')
  }

  const scored: ResourceRecommendation[] = []

  for (const bank of candidates) {
    if (target.excludeBankId && bank.id === target.excludeBankId) continue
    if (bank.verificationStatus !== 'VERIFIED') continue

    const distanceKm = haversineDistanceKm(
      { lat: target.latitude, lng: target.longitude },
      { lat: bank.latitude, lng: bank.longitude },
    )
    const distanceStatus: ResourceRecommendation['distanceStatus'] =
      distanceKm === null ? 'UNAVAILABLE_MISSING_COORDINATES' : 'COMPUTED'

    const reasons: string[] = []
    const dataGaps: string[] = []
    const constraints: string[] = []

    const surplusAboveReserve = Math.max(0, bank.availableUnits - SAFETY_RESERVE_UNITS)

    let dataFreshness: ResourceRecommendation['dataFreshness'] = 'MISSING'
    if (bank.latestUnitUpdatedAt) {
      const ageMs = now.getTime() - bank.latestUnitUpdatedAt.getTime()
      dataFreshness = ageMs > staleCutoffMs ? 'STALE' : 'FRESH'
    }

    let score = 0

    // Availability & surplus contribution (0..50)
    if (bank.availableUnits >= requiredUnits + SAFETY_RESERVE_UNITS) {
      score += 50
      reasons.push(`Has ${bank.availableUnits} available units (${surplusAboveReserve} above safety reserve of ${SAFETY_RESERVE_UNITS}).`)
    } else if (bank.availableUnits >= requiredUnits) {
      score += 36
      reasons.push(`Has ${bank.availableUnits} available units, enough to cover ${requiredUnits} requested but within safety reserve.`)
      constraints.push(`Fulfilling ${requiredUnits} units would dip below the ${SAFETY_RESERVE_UNITS}-unit safety reserve.`)
    } else if (bank.availableUnits > 0) {
      score += 18
      reasons.push(`Partial availability only: ${bank.availableUnits} of ${requiredUnits} units recorded.`)
      constraints.push('Partial supply only; consider combining with alternative facilities.')
    } else {
      dataGaps.push('No available matching units recorded in database.')
    }

    // Screening clearance (0..15)
    if (bank.screenedUnits > 0 && bank.screenedUnits >= bank.availableUnits) {
      score += 15
      reasons.push('All available units have PASSED screening status.')
    } else if (bank.screenedUnits > 0) {
      score += 8
      constraints.push(`${bank.availableUnits - bank.screenedUnits} unit(s) do not yet have PASSED screening status.`)
    } else if (bank.availableUnits > 0) {
      dataGaps.push('No screening-cleared units confirmed in database.')
    }

    // Distance contribution (0..25), ONLY when coordinates exist
    if (distanceKm !== null) {
      if (distanceKm <= 5) score += 25
      else if (distanceKm <= 15) score += 20
      else if (distanceKm <= 40) score += 14
      else if (distanceKm <= 100) score += 8
      else score += 3
      reasons.push(`Approximate straight-line distance: ${distanceKm} km (road time not modelled).`)
    } else {
      dataGaps.push('Coordinates unavailable for reliable distance calculation.')
      globalGaps.add('One or more candidate blood banks are missing verified coordinates.')
      if (bank.district.toLowerCase() === target.district.toLowerCase()) {
        score += 10
        reasons.push(`Same district (${bank.district}); distance unavailable.`)
      } else if (bank.state.toLowerCase() === target.state.toLowerCase()) {
        score += 5
        reasons.push(`Same state (${bank.state}); distance unavailable.`)
      }
    }

    // Data freshness (0..10)
    if (dataFreshness === 'FRESH') {
      score += 10
    } else if (dataFreshness === 'STALE') {
      score += 3
      dataGaps.push(`Inventory data may be stale (older than ${STALE_INVENTORY_HOURS} hours).`)
      globalGaps.add('Some candidate blood bank records may be stale.')
    } else {
      dataGaps.push('No recent inventory update timestamp available.')
    }

    if (bank.nearExpiryUnits > 0) {
      constraints.push(`${bank.nearExpiryUnits} unit(s) expire within 7 days; verify usability before requesting transfer.`)
    }

    constraints.push('Physical stock and compatibility must be confirmed by authorized staff.')

    scored.push({
      bloodBankId: bank.id,
      name: bank.name,
      city: bank.city,
      district: bank.district,
      state: bank.state,
      verificationStatus: bank.verificationStatus,
      availableUnits: bank.availableUnits,
      screenedUnits: bank.screenedUnits,
      surplusAboveReserve,
      nearExpiryUnits: bank.nearExpiryUnits,
      distanceKm,
      distanceStatus,
      dataFreshness,
      score: Math.min(100, Math.round(score)),
      rank: 0,
      tier: 'LIMITED',
      reasons,
      dataGaps,
      constraints,
      ...ADVISORY_ENFORCEMENT,
    })
  }

  scored.sort((a, b) => b.score - a.score || b.availableUnits - a.availableUnits || a.name.localeCompare(b.name))
  const bounded = scored.slice(0, maxResults).map((item, idx) => {
    const tier: ResourceRecommendation['tier'] =
      item.availableUnits >= requiredUnits && item.score >= 60
        ? idx === 0
          ? 'PRIMARY'
          : 'ALTERNATIVE'
        : item.availableUnits > 0
          ? 'ALTERNATIVE'
          : 'LIMITED'
    return { ...item, rank: idx + 1, tier }
  })

  const recommendations = bounded.filter(item => item.tier === 'PRIMARY' || item.rank === 1)
  const alternatives = bounded.filter(item => !recommendations.includes(item))
  const gapDetected = bounded.every(item => item.availableUnits < requiredUnits)

  return {
    recommendations,
    alternatives,
    gapDetected,
    summaryMissingData: [...globalGaps],
  }
}

export async function getResourceRecommendations(
  client: PrismaClient,
  actor: EcosystemActor,
  input: {
    targetHospitalId?: string
    targetBloodBankId?: string
    bloodGroup?: BloodGroup
    component?: ComponentCode
    requiredUnits: number
    maxResults: number
  },
  now: Date = new Date(),
) {
  const target = await resolveAuthorizedFacility(client, actor, {
    hospitalId: input.targetHospitalId,
    bloodBankId: input.targetBloodBankId,
  })

  const banks = await client.bloodBank.findMany({
    where: { verificationStatus: 'VERIFIED' },
    select: {
      id: true,
      name: true,
      city: true,
      district: true,
      state: true,
      verificationStatus: true,
      latitude: true,
      longitude: true,
      inventoryUnits: {
        where: {
          status: 'AVAILABLE',
          ...(input.bloodGroup ? { bloodGroup: input.bloodGroup } : {}),
          ...(input.component ? { component: { code: input.component } } : {}),
        },
        select: {
          screeningStatus: true,
          expiryDate: true,
          updatedAt: true,
        },
      },
    },
  })

  const nearExpiryThreshold = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const candidates: CandidateBankInput[] = banks.map(bank => {
    let screenedUnits = 0
    let nearExpiryUnits = 0
    let latestUnitUpdatedAt: Date | null = null
    for (const unit of bank.inventoryUnits) {
      if (unit.screeningStatus === 'PASSED') screenedUnits += 1
      if (unit.expiryDate <= nearExpiryThreshold) nearExpiryUnits += 1
      if (!latestUnitUpdatedAt || unit.updatedAt > latestUnitUpdatedAt) {
        latestUnitUpdatedAt = unit.updatedAt
      }
    }
    return {
      id: bank.id,
      name: bank.name,
      city: bank.city,
      district: bank.district,
      state: bank.state,
      verificationStatus: bank.verificationStatus,
      latitude: toFiniteNumber(bank.latitude),
      longitude: toFiniteNumber(bank.longitude),
      availableUnits: bank.inventoryUnits.length,
      screenedUnits,
      nearExpiryUnits,
      latestUnitUpdatedAt,
    }
  })

  const ranked = rankResourceCandidates({
    target: {
      latitude: target.latitude,
      longitude: target.longitude,
      district: target.district,
      state: target.state,
      excludeBankId: target.facilityKind === 'BLOOD_BANK' ? target.facilityId : null,
    },
    candidates,
    requiredUnits: input.requiredUnits,
    now,
    maxResults: input.maxResults,
  })

  return {
    engineVersion: RESOURCE_ROUTER_VERSION,
    asOf: now.toISOString(),
    targetFacility: {
      id: target.facilityId,
      kind: target.facilityKind,
      name: target.name,
      city: target.city,
      district: target.district,
      state: target.state,
      coordinatesAvailable: target.latitude !== null && target.longitude !== null,
    },
    query: {
      bloodGroup: input.bloodGroup ?? null,
      component: input.component ?? null,
      requiredUnits: input.requiredUnits,
    },
    gapDetected: ranked.gapDetected,
    recommendations: ranked.recommendations,
    alternatives: ranked.alternatives,
    missingOrStaleData: ranked.summaryMissingData,
    limitations: RESOURCE_ROUTER_LIMITATIONS,
    ...ADVISORY_ENFORCEMENT,
  }
}
