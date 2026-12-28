import type { BloodGroup, ComponentCode, Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { safeAudit } from '../users/service.ts'
import {
  assertSimulationAccess,
  getActiveBloodBankIdsForActor,
  getActiveHospitalIdsForActor,
  isAdminActor,
  resolveAuthorizedFacility,
  type EcosystemActor,
  type ResolvedFacilityScope,
} from './access.ts'
import {
  ADVISORY_ENFORCEMENT,
  DIGITAL_TWIN_LIMITATIONS,
  DIGITAL_TWIN_VERSION,
  SAFETY_RESERVE_UNITS,
  type SimulationDataMode,
} from './constants.ts'

export interface SimulationParameters {
  horizonDays: number
  demandMultiplier: number
  dailyInflowUnits: number
  expiryShockPercent: number
  component?: ComponentCode | null
  bloodGroup?: BloodGroup | null
  syntheticBaseUnits?: number | null
  syntheticDailyDemand?: number | null
}

export interface SimulationDayPoint {
  day: number
  date: string
  projectedDemand: number
  projectedInflow: number
  projectedExpiryLoss: number
  projectedStock: number
  shortageUnits: number
  utilizationPercent: number
  label: 'SIMULATED'
}

export interface SimulationResultSummary {
  startingUnits: number
  endingUnits: number
  totalDemandUnits: number
  totalInflowUnits: number
  totalExpiryLossUnits: number
  peakShortageUnits: number
  daysUntilDepletion: number | null
  daysBelowSafetyReserve: number
  riskLevel: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL'
  utilizationPeakPercent: number
  dataLabel: 'SIMULATED'
}

export interface PureSimulationOutput {
  engineVersion: string
  dataLabel: 'SIMULATED'
  dataMode: SimulationDataMode
  daily: SimulationDayPoint[]
  summary: SimulationResultSummary
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * Pure deterministic Healthcare Digital Twin simulation engine.
 * Never mutates live database state. Always tags output as SIMULATED.
 */
export function runDeterministicSimulation(input: {
  startingUnits: number
  baselineDailyDemand: number
  params: SimulationParameters
  dataMode: SimulationDataMode
  now: Date
}): PureSimulationOutput {
  const { startingUnits, baselineDailyDemand, params, dataMode, now } = input
  const horizonDays = Math.max(1, Math.min(30, Math.round(params.horizonDays)))
  const baseStart = Math.max(0, round1(startingUnits))
  const effectiveDailyDemand = Math.max(0, baselineDailyDemand * params.demandMultiplier)
  const expiryLossTotal = round1(baseStart * (Math.max(0, Math.min(80, params.expiryShockPercent)) / 100))
  const expiryPerDay = horizonDays > 0 ? expiryLossTotal / horizonDays : 0

  let stock = baseStart
  let totalDemand = 0
  let totalInflow = 0
  let totalExpiryLoss = 0
  let peakShortage = 0
  let daysUntilDepletion: number | null = stock <= 0 ? 0 : null
  let daysBelowSafetyReserve = 0
  let utilizationPeakPercent = 0

  const daily: SimulationDayPoint[] = []

  for (let day = 1; day <= horizonDays; day += 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + day))
    const demand = round1(effectiveDailyDemand)
    const inflow = round1(params.dailyInflowUnits)
    const expiryLoss = round1(Math.min(stock + inflow, expiryPerDay))

    const available = stock + inflow - expiryLoss
    const nextRaw = available - demand
    const shortageUnits = nextRaw < 0 ? round1(Math.abs(nextRaw)) : 0
    stock = nextRaw < 0 ? 0 : round1(nextRaw)

    const capacity = Math.max(1, baseStart + inflow * day)
    const utilizationPercent = round1(Math.min(200, (demand / Math.max(1, available > 0 ? available : capacity)) * 100))

    totalDemand += demand
    totalInflow += inflow
    totalExpiryLoss += expiryLoss
    if (shortageUnits > peakShortage) peakShortage = shortageUnits
    if (daysUntilDepletion === null && stock <= 0) daysUntilDepletion = day
    if (stock <= SAFETY_RESERVE_UNITS) daysBelowSafetyReserve += 1
    if (utilizationPercent > utilizationPeakPercent) utilizationPeakPercent = utilizationPercent

    daily.push({
      day,
      date: date.toISOString().slice(0, 10),
      projectedDemand: demand,
      projectedInflow: inflow,
      projectedExpiryLoss: expiryLoss,
      projectedStock: stock,
      shortageUnits,
      utilizationPercent,
      label: 'SIMULATED',
    })
  }

  let riskLevel: SimulationResultSummary['riskLevel'] = 'LOW'
  if (peakShortage > 0 || (daysUntilDepletion !== null && daysUntilDepletion <= 2)) {
    riskLevel = 'CRITICAL'
  } else if ((daysUntilDepletion !== null && daysUntilDepletion <= 5) || daysBelowSafetyReserve >= Math.ceil(horizonDays / 2)) {
    riskLevel = 'HIGH'
  } else if (daysBelowSafetyReserve > 0 || utilizationPeakPercent >= 75) {
    riskLevel = 'MODERATE'
  }

  return {
    engineVersion: DIGITAL_TWIN_VERSION,
    dataLabel: 'SIMULATED',
    dataMode,
    daily,
    summary: {
      startingUnits: baseStart,
      endingUnits: stock,
      totalDemandUnits: round1(totalDemand),
      totalInflowUnits: round1(totalInflow),
      totalExpiryLossUnits: round1(totalExpiryLoss),
      peakShortageUnits: round1(peakShortage),
      daysUntilDepletion,
      daysBelowSafetyReserve,
      riskLevel,
      utilizationPeakPercent: round1(utilizationPeakPercent),
      dataLabel: 'SIMULATED',
    },
  }
}

export async function loadFacilityBaseline(
  client: PrismaClient,
  scope: ResolvedFacilityScope,
  filters: { component?: ComponentCode; bloodGroup?: BloodGroup },
  now: Date,
) {
  const windowDays = 14
  const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000)

  if (scope.facilityKind === 'BLOOD_BANK') {
    const units = await client.inventoryUnit.findMany({
      where: {
        bloodBankId: scope.facilityId,
        ...(filters.bloodGroup ? { bloodGroup: filters.bloodGroup } : {}),
        ...(filters.component ? { component: { code: filters.component } } : {}),
      },
      select: {
        id: true,
        bloodGroup: true,
        status: true,
        screeningStatus: true,
        expiryDate: true,
        component: { select: { code: true } },
      },
    })

    let availableUnits = 0
    let reservedUnits = 0
    let quarantinedUnits = 0
    let nearExpiryUnits = 0
    const byKey = new Map<string, { component: string; bloodGroup: string; available: number; reserved: number; nearExpiry: number }>()

    const nearExpiryThreshold = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
    for (const unit of units) {
      const code = unit.component.code
      const key = `${code}::${unit.bloodGroup}`
      const bucket = byKey.get(key) ?? { component: code, bloodGroup: unit.bloodGroup, available: 0, reserved: 0, nearExpiry: 0 }
      if (unit.status === 'AVAILABLE') {
        availableUnits += 1
        bucket.available += 1
        if (unit.expiryDate <= nearExpiryThreshold) {
          nearExpiryUnits += 1
          bucket.nearExpiry += 1
        }
      } else if (unit.status === 'RESERVED') {
        reservedUnits += 1
        bucket.reserved += 1
      } else if (unit.status === 'QUARANTINED') {
        quarantinedUnits += 1
      }
      byKey.set(key, bucket)
    }

    const reservations = await client.reservation.findMany({
      where: { bloodBankId: scope.facilityId, createdAt: { gte: since } },
      select: { id: true, status: true },
    })
    const baselineDailyDemand = round1(reservations.length / windowDays)

    return {
      source: 'LIVE_DATABASE' as const,
      dataLabel: 'LIVE_HISTORICAL' as const,
      asOf: now.toISOString(),
      windowDays,
      availableUnits,
      reservedUnits,
      quarantinedUnits,
      nearExpiryUnits,
      totalTrackedUnits: units.length,
      openRequestsCount: 0,
      historicalRequestsInWindow: reservations.length,
      baselineDailyDemand,
      breakdown: [...byKey.values()].sort((a, b) => a.component.localeCompare(b.component) || a.bloodGroup.localeCompare(b.bloodGroup)),
      hasHistoricalData: units.length > 0 || reservations.length > 0,
    }
  }

  // HOSPITAL baseline
  const [requestsInWindow, openRequests, linkedBanks] = await Promise.all([
    client.bloodRequest.findMany({
      where: {
        hospitalId: scope.facilityId,
        createdAt: { gte: since },
        ...(filters.bloodGroup ? { bloodGroup: filters.bloodGroup } : {}),
        ...(filters.component ? { component: filters.component } : {}),
      },
      select: { id: true, status: true, unitsRequired: true, unitsFulfilled: true, component: true, bloodGroup: true },
    }),
    client.bloodRequest.count({
      where: {
        hospitalId: scope.facilityId,
        status: { in: ['SUBMITTED', 'VALIDATED', 'MATCHING', 'DONORS_NOTIFIED', 'DONOR_RESPONDED', 'ESCALATED'] },
      },
    }),
    client.bloodBank.findMany({
      where: { hospitalId: scope.facilityId },
      select: { id: true },
    }),
  ])

  let availableUnits = 0
  let reservedUnits = 0
  let quarantinedUnits = 0
  let nearExpiryUnits = 0
  if (linkedBanks.length > 0) {
    const units = await client.inventoryUnit.findMany({
      where: { bloodBankId: { in: linkedBanks.map(b => b.id) } },
      select: { status: true, expiryDate: true },
    })
    const nearExpiryThreshold = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
    for (const u of units) {
      if (u.status === 'AVAILABLE') {
        availableUnits += 1
        if (u.expiryDate <= nearExpiryThreshold) nearExpiryUnits += 1
      } else if (u.status === 'RESERVED') reservedUnits += 1
      else if (u.status === 'QUARANTINED') quarantinedUnits += 1
    }
  }

  const totalUnitsRequested = requestsInWindow.reduce((sum, r) => sum + r.unitsRequired, 0)
  const baselineDailyDemand = round1(totalUnitsRequested / windowDays)

  return {
    source: 'LIVE_DATABASE' as const,
    dataLabel: 'LIVE_HISTORICAL' as const,
    asOf: now.toISOString(),
    windowDays,
    availableUnits,
    reservedUnits,
    quarantinedUnits,
    nearExpiryUnits,
    totalTrackedUnits: availableUnits + reservedUnits + quarantinedUnits,
    openRequestsCount: openRequests,
    historicalRequestsInWindow: requestsInWindow.length,
    baselineDailyDemand,
    breakdown: [],
    hasHistoricalData: requestsInWindow.length > 0 || availableUnits > 0,
  }
}

export async function getDigitalTwinOverview(
  client: PrismaClient,
  actor: EcosystemActor,
  input: { facilityKind?: 'HOSPITAL' | 'BLOOD_BANK'; hospitalId?: string; bloodBankId?: string },
  now: Date = new Date(),
) {
  const scope = await resolveAuthorizedFacility(client, actor, input)
  const [baseline, recentSimulations] = await Promise.all([
    loadFacilityBaseline(client, scope, {}, now),
    client.digitalTwinSimulation.findMany({
      where: scope.facilityKind === 'HOSPITAL' ? { hospitalId: scope.facilityId } : { bloodBankId: scope.facilityId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        name: true,
        facilityKind: true,
        dataMode: true,
        horizonDays: true,
        summary: true,
        createdAt: true,
      },
    }),
  ])

  return {
    facility: {
      id: scope.facilityId,
      kind: scope.facilityKind,
      name: scope.name,
      city: scope.city,
      district: scope.district,
      state: scope.state,
      verificationStatus: scope.verificationStatus,
    },
    baseline,
    recentSimulations: recentSimulations.map(sim => ({
      id: sim.id,
      name: sim.name,
      facilityKind: sim.facilityKind,
      dataMode: sim.dataMode,
      dataLabel: 'SIMULATED' as const,
      horizonDays: sim.horizonDays,
      summary: sim.summary,
      createdAt: sim.createdAt.toISOString(),
    })),
    engineVersion: DIGITAL_TWIN_VERSION,
    limitations: DIGITAL_TWIN_LIMITATIONS,
    ...ADVISORY_ENFORCEMENT,
  }
}

export async function runAndMaybeSaveSimulation(
  client: PrismaClient,
  actor: EcosystemActor,
  input: {
    name: string
    description?: string
    facilityKind?: 'HOSPITAL' | 'BLOOD_BANK'
    hospitalId?: string
    bloodBankId?: string
    dataMode: SimulationDataMode
    horizonDays: number
    demandMultiplier: number
    dailyInflowUnits: number
    expiryShockPercent: number
    syntheticBaseUnits?: number
    syntheticDailyDemand?: number
    component?: ComponentCode
    bloodGroup?: BloodGroup
    save: boolean
  },
  meta: RequestMeta,
  now: Date = new Date(),
) {
  const scope = await resolveAuthorizedFacility(client, actor, {
    facilityKind: input.facilityKind,
    hospitalId: input.hospitalId,
    bloodBankId: input.bloodBankId,
  })
  const baseline = await loadFacilityBaseline(
    client,
    scope,
    { component: input.component, bloodGroup: input.bloodGroup },
    now,
  )

  const effectiveStart =
    input.dataMode === 'SYNTHETIC' && input.syntheticBaseUnits !== undefined
      ? input.syntheticBaseUnits
      : baseline.availableUnits

  const effectiveDailyDemand =
    input.dataMode === 'SYNTHETIC' && input.syntheticDailyDemand !== undefined
      ? input.syntheticDailyDemand
      : baseline.baselineDailyDemand

  const effectiveMode: SimulationDataMode =
    input.dataMode === 'HISTORICAL' && !baseline.hasHistoricalData ? 'SYNTHETIC' : input.dataMode

  const params: SimulationParameters = {
    horizonDays: input.horizonDays,
    demandMultiplier: input.demandMultiplier,
    dailyInflowUnits: input.dailyInflowUnits,
    expiryShockPercent: input.expiryShockPercent,
    component: input.component ?? null,
    bloodGroup: input.bloodGroup ?? null,
    syntheticBaseUnits: input.syntheticBaseUnits ?? null,
    syntheticDailyDemand: input.syntheticDailyDemand ?? null,
  }

  const simulation = runDeterministicSimulation({
    startingUnits: effectiveStart,
    baselineDailyDemand: effectiveDailyDemand,
    params,
    dataMode: effectiveMode,
    now,
  })

  let savedId: string | null = null
  let savedAt: string | null = null

  if (input.save) {
    const created = await client.digitalTwinSimulation.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        facilityKind: scope.facilityKind,
        hospitalId: scope.hospitalId,
        bloodBankId: scope.bloodBankId,
        createdById: actor.userId,
        dataMode: effectiveMode,
        horizonDays: input.horizonDays,
        parameters: params as unknown as Prisma.InputJsonValue,
        baselineState: baseline as unknown as Prisma.InputJsonValue,
        simulatedState: { daily: simulation.daily } as unknown as Prisma.InputJsonValue,
        summary: simulation.summary as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, createdAt: true },
    })
    savedId = created.id
    savedAt = created.createdAt.toISOString()

    await safeAudit(client, {
      actorId: actor.userId,
      actorRole: actor.roles[0] ?? null,
      action: 'digital_twin.simulation.created',
      entityType: 'DigitalTwinSimulation',
      entityId: created.id,
      ...meta,
      metadata: {
        facilityKind: scope.facilityKind,
        facilityId: scope.facilityId,
        dataMode: effectiveMode,
        horizonDays: input.horizonDays,
      },
    })
  }

  return {
    id: savedId,
    name: input.name,
    description: input.description ?? null,
    facility: {
      id: scope.facilityId,
      kind: scope.facilityKind,
      name: scope.name,
    },
    baselineLabel: 'LIVE_HISTORICAL' as const,
    baseline,
    simulation,
    saved: Boolean(savedId),
    createdAt: savedAt ?? now.toISOString(),
    limitations: DIGITAL_TWIN_LIMITATIONS,
    ...ADVISORY_ENFORCEMENT,
  }
}

export async function listSimulations(
  client: PrismaClient,
  actor: EcosystemActor,
  query: { facilityKind?: 'HOSPITAL' | 'BLOOD_BANK'; hospitalId?: string; bloodBankId?: string; limit: number },
) {
  const admin = isAdminActor(actor)
  let where: Prisma.DigitalTwinSimulationWhereInput = {}

  if (!admin) {
    const [hospitalIds, bankIds] = await Promise.all([
      getActiveHospitalIdsForActor(client, actor.userId),
      getActiveBloodBankIdsForActor(client, actor.userId),
    ])
    if (query.hospitalId && !hospitalIds.includes(query.hospitalId)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to view simulations for this hospital.')
    }
    if (query.bloodBankId && !bankIds.includes(query.bloodBankId)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to view simulations for this blood bank.')
    }
    if (query.hospitalId) {
      where = { hospitalId: query.hospitalId }
    } else if (query.bloodBankId) {
      where = { bloodBankId: query.bloodBankId }
    } else {
      const orClauses: Prisma.DigitalTwinSimulationWhereInput[] = []
      if (hospitalIds.length > 0) orClauses.push({ hospitalId: { in: hospitalIds } })
      if (bankIds.length > 0) orClauses.push({ bloodBankId: { in: bankIds } })
      if (orClauses.length === 0) {
        return { items: [], count: 0, limitations: DIGITAL_TWIN_LIMITATIONS, ...ADVISORY_ENFORCEMENT }
      }
      where = { OR: orClauses }
    }
  } else {
    if (query.hospitalId) where = { hospitalId: query.hospitalId }
    else if (query.bloodBankId) where = { bloodBankId: query.bloodBankId }
    else if (query.facilityKind) where = { facilityKind: query.facilityKind }
  }

  const rows = await client.digitalTwinSimulation.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: query.limit,
    select: {
      id: true,
      name: true,
      description: true,
      facilityKind: true,
      hospitalId: true,
      bloodBankId: true,
      dataMode: true,
      horizonDays: true,
      parameters: true,
      summary: true,
      createdAt: true,
      hospital: { select: { name: true } },
      bloodBank: { select: { name: true } },
    },
  })

  return {
    items: rows.map(row => ({
      id: row.id,
      name: row.name,
      description: row.description,
      facilityKind: row.facilityKind,
      facilityId: row.hospitalId ?? row.bloodBankId,
      facilityName: row.hospital?.name ?? row.bloodBank?.name ?? 'Unknown facility',
      dataMode: row.dataMode,
      dataLabel: 'SIMULATED' as const,
      horizonDays: row.horizonDays,
      parameters: row.parameters,
      summary: row.summary,
      createdAt: row.createdAt.toISOString(),
    })),
    count: rows.length,
    limitations: DIGITAL_TWIN_LIMITATIONS,
    ...ADVISORY_ENFORCEMENT,
  }
}

export async function getSimulationDetail(
  client: PrismaClient,
  actor: EcosystemActor,
  id: string,
) {
  const row = await client.digitalTwinSimulation.findUnique({
    where: { id },
    include: {
      hospital: { select: { id: true, name: true } },
      bloodBank: { select: { id: true, name: true } },
    },
  })
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Simulation not found.')
  await assertSimulationAccess(client, actor, row)

  return {
    simulation: {
      id: row.id,
      name: row.name,
      description: row.description,
      facilityKind: row.facilityKind,
      facilityId: row.hospitalId ?? row.bloodBankId,
      facilityName: row.hospital?.name ?? row.bloodBank?.name ?? 'Unknown facility',
      dataMode: row.dataMode,
      dataLabel: 'SIMULATED' as const,
      horizonDays: row.horizonDays,
      parameters: row.parameters,
      baselineState: row.baselineState,
      simulatedState: row.simulatedState,
      summary: row.summary,
      createdAt: row.createdAt.toISOString(),
    },
    limitations: DIGITAL_TWIN_LIMITATIONS,
    ...ADVISORY_ENFORCEMENT,
  }
}

export async function compareSimulations(
  client: PrismaClient,
  actor: EcosystemActor,
  simulationIds: string[],
) {
  const uniqueIds = [...new Set(simulationIds)]
  if (uniqueIds.length < 2) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Provide at least two distinct simulation IDs to compare.')
  }
  const rows = await client.digitalTwinSimulation.findMany({
    where: { id: { in: uniqueIds } },
    include: {
      hospital: { select: { name: true } },
      bloodBank: { select: { name: true } },
    },
  })
  if (rows.length !== uniqueIds.length) {
    throw new AppError(404, 'NOT_FOUND', 'One or more requested simulations were not found in your authorized scope.')
  }
  for (const row of rows) {
    try {
      await assertSimulationAccess(client, actor, row)
    } catch {
      // Avoid leaking whether another tenant's simulation ID exists.
      throw new AppError(404, 'NOT_FOUND', 'One or more requested simulations were not found in your authorized scope.')
    }
  }

  return {
    dataLabel: 'SIMULATED' as const,
    compared: rows.map(row => ({
      id: row.id,
      name: row.name,
      facilityKind: row.facilityKind,
      facilityName: row.hospital?.name ?? row.bloodBank?.name ?? 'Unknown facility',
      dataMode: row.dataMode,
      horizonDays: row.horizonDays,
      parameters: row.parameters,
      summary: row.summary,
      createdAt: row.createdAt.toISOString(),
    })),
    limitations: DIGITAL_TWIN_LIMITATIONS,
    ...ADVISORY_ENFORCEMENT,
  }
}
