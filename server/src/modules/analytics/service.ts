import type { BloodGroup, ComponentCode, Prisma, PrismaClient, PredictionScope } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { safeAudit } from '../users/service.ts'
import {
  ANALYTICS_ADVISORY_FLAGS,
  ANALYTICS_ALGORITHM,
  ANALYTICS_LIMITATIONS,
  ANALYTICS_MODEL_LABEL,
  ANALYTICS_MODEL_VERSION,
  COMPONENT_CODES,
  DEFAULT_HORIZON_DAYS,
  FORECAST_TYPES,
  MIN_HISTORY_DAYS,
  STALE_AFTER_HOURS,
  type ForecastType,
  type UrgencyLevel,
} from './constants.ts'
import {
  assessDonorAvailability,
  assessHospitalShortage,
  assessStockShortage,
  buildDailySeries,
  classifyEmergencyTrend,
  describeSeriesSignals,
  expiryUrgency,
  forecastSeries,
  historyWindow,
  maxUrgency,
  observedDaysSince,
  planReplenishment,
  round,
  startOfUtcDay,
  utcDayKey,
  type ForecastSeriesResult,
  type HistoryPoint,
} from './forecast.ts'

export interface AnalyticsActor {
  userId: string
  roles: string[]
  permissions: string[]
}

export interface AnalyticsTargetInput {
  hospitalId?: string
  bloodBankId?: string
  horizonDays?: number
  component?: ComponentCode
  bloodGroup?: BloodGroup
}

export interface AnalyticsHistoryQuery {
  limit?: number
  forecastType?: ForecastType
}

export interface AnalyticsSnapshotInput extends AnalyticsTargetInput {
  forecastType: ForecastType
}

interface FacilityRef {
  id: string
  kind: 'HOSPITAL' | 'BLOOD_BANK'
  name: string
  city: string
  district: string
  createdAt: Date
  hospitalId?: string | null
}

interface ComponentInfo {
  id: number | null
  code: ComponentCode
  name: string
  shelfLifeDays: number
}

interface RequestRow {
  id: string
  component: ComponentCode
  bloodGroup: BloodGroup
  unitsRequired: number
  unitsFulfilled: number
  status: string
  isDuplicateSuspect: boolean
  createdAt: Date
  type?: string
  priority?: string
}

interface InventoryRow {
  id: string
  componentId: number
  bloodGroup: BloodGroup
  status: string
  screeningStatus: string
  expiryDate: Date
}

interface ReservationRow {
  id: string
  inventoryUnitId: string
  status: string
  createdAt: Date
  fulfilledAt: Date | null
}

interface BankData {
  bank: FacilityRef
  units: InventoryRow[]
  reservations: ReservationRow[]
  unitById: Map<string, InventoryRow>
  window: ReturnType<typeof historyWindow>
  todayKey: string
  observedDays: number
}

interface SnapshotFeatures {
  forecastType: ForecastType
  metric: string
  algorithm: string
  algorithmLabel: string
  forecastVersion: string
  generatedAt: string
  horizonDays: number
  facilityKind: 'HOSPITAL' | 'BLOOD_BANK' | 'NETWORK'
  facilityId: string | null
  facilityName: string
  component: string | null
  bloodGroup: string | null
  confidence: number | null
  confidenceLevel: string
  trendDirection: string | null
  dataStatus: string
  insufficientData: boolean
  zeroDemand: boolean
  predictedUnits: number | null
  predictedRequests?: number | null
  shortageRisk: number | null
  urgency: UrgencyLevel | null
  signals: string[]
  limitations: readonly string[]
  forecastPoints: Array<{ date: string; value: number }>
  historyPoints: HistoryPoint[]
  advisoryOnly: true
  automaticAction: 'NONE'
  validationStatus: 'UNVALIDATED'
}

const emergencySelect = {
  id: true,
  component: true,
  bloodGroup: true,
  unitsRequired: true,
  unitsFulfilled: true,
  status: true,
  isDuplicateSuspect: true,
  createdAt: true,
  type: true,
  priority: true,
  hospitalId: true,
} as const

function nowOr(now?: Date): Date {
  return now ?? new Date()
}

function assertAnalyticsPermission(actor: AnalyticsActor): void {
  if (!actor.permissions.includes('analytics.read')) {
    throw new AppError(403, 'FORBIDDEN', 'Permission analytics.read is required.')
  }
}

function isAdmin(actor: AnalyticsActor): boolean {
  return actor.permissions.includes('requests.read.any')
}

async function activeLinks(client: PrismaClient, userId: string): Promise<{ hospitalIds: string[]; bankIds: string[] }> {
  const [hospitals, banks] = await Promise.all([
    client.hospitalStaff.findMany({ where: { userId, isActive: true }, select: { hospitalId: true } }),
    client.bloodBankStaff.findMany({ where: { userId, isActive: true }, select: { bloodBankId: true } }),
  ])
  return {
    hospitalIds: hospitals.map(row => row.hospitalId),
    bankIds: banks.map(row => row.bloodBankId),
  }
}

async function fetchHospital(client: PrismaClient, id: string): Promise<FacilityRef | null> {
  const row = await client.hospital.findFirst({
    where: { id },
    select: { id: true, name: true, city: true, district: true, createdAt: true },
  })
  if (!row) return null
  return {
    id: row.id,
    kind: 'HOSPITAL',
    name: row.name,
    city: row.city,
    district: row.district,
    createdAt: new Date(row.createdAt),
  }
}

async function fetchBloodBank(client: PrismaClient, id: string): Promise<FacilityRef | null> {
  const row = await client.bloodBank.findFirst({
    where: { id },
    select: { id: true, name: true, city: true, district: true, createdAt: true, hospitalId: true },
  })
  if (!row) return null
  return {
    id: row.id,
    kind: 'BLOOD_BANK',
    name: row.name,
    city: row.city,
    district: row.district,
    createdAt: new Date(row.createdAt),
    hospitalId: row.hospitalId,
  }
}

async function resolveFacilityTarget(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput,
  options: { allowAdminNetwork?: boolean } = {},
): Promise<{ facility: FacilityRef | null; network: boolean }> {
  if (input.hospitalId && input.bloodBankId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Provide either hospitalId or bloodBankId, not both.')
  }
  if (isAdmin(actor)) {
    if (input.hospitalId) {
      const hospital = await fetchHospital(client, input.hospitalId)
      if (!hospital) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
      return { facility: hospital, network: false }
    }
    if (input.bloodBankId) {
      const bank = await fetchBloodBank(client, input.bloodBankId)
      if (!bank) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
      return { facility: bank, network: false }
    }
    if (options.allowAdminNetwork) return { facility: null, network: true }
    throw new AppError(400, 'VALIDATION_ERROR', 'Specify hospitalId or bloodBankId for this forecast.')
  }

  const links = await activeLinks(client, actor.userId)
  if (input.hospitalId) {
    if (!links.hospitalIds.includes(input.hospitalId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this hospital forecast.')
    }
    const hospital = await fetchHospital(client, input.hospitalId)
    if (!hospital) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
    return { facility: hospital, network: false }
  }
  if (input.bloodBankId) {
    if (!links.bankIds.includes(input.bloodBankId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this blood bank forecast.')
    }
    const bank = await fetchBloodBank(client, input.bloodBankId)
    if (!bank) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
    return { facility: bank, network: false }
  }
  if (links.hospitalIds.length > 0) {
    const hospital = await fetchHospital(client, links.hospitalIds[0]!)
    if (!hospital) throw new AppError(404, 'NOT_FOUND', 'Linked hospital not found.')
    return { facility: hospital, network: false }
  }
  if (links.bankIds.length > 0) {
    const bank = await fetchBloodBank(client, links.bankIds[0]!)
    if (!bank) throw new AppError(404, 'NOT_FOUND', 'Linked blood bank not found.')
    return { facility: bank, network: false }
  }
  throw new AppError(403, 'FORBIDDEN', 'No hospital or blood bank is linked to your account for forecasting.')
}

async function loadComponents(client: PrismaClient): Promise<ComponentInfo[]> {
  const rows = await client.bloodComponent.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true, shelfLifeDays: true },
  })
  if (rows.length > 0) {
    return rows.map(row => ({ id: row.id, code: row.code, name: row.name, shelfLifeDays: row.shelfLifeDays }))
  }
  return COMPONENT_CODES.map(code => ({ id: null, code, name: code.replaceAll('_', ' '), shelfLifeDays: 0 }))
}

function componentLookup(components: ComponentInfo[]): { byId: Map<number, ComponentInfo> } {
  const byId = new Map<number, ComponentInfo>()
  for (const component of components) if (component.id !== null) byId.set(component.id, component)
  return { byId }
}

function selectedComponents(components: ComponentInfo[], requested?: ComponentCode): ComponentInfo[] {
  if (!requested) return components
  const found = components.find(component => component.code === requested)
  return found ? [found] : [{ id: null, code: requested, name: requested.replaceAll('_', ' '), shelfLifeDays: 0 }]
}

function selectedGroups(requested?: BloodGroup): Array<BloodGroup | null> {
  return requested ? [requested] : [null]
}

function isScreeningCleared(status: string): boolean {
  return status === 'PASSED' || status === 'NOT_REQUIRED'
}

function daysBetweenKeys(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00.000Z`) - Date.parse(`${fromKey}T00:00:00.000Z`)) / 86_400_000)
}

async function loadBankData(client: PrismaClient, bank: FacilityRef, now: Date): Promise<BankData> {
  const window = historyWindow(now)
  const [units, reservations] = await Promise.all([
    client.inventoryUnit.findMany({
      where: { bloodBankId: bank.id },
      select: { id: true, componentId: true, bloodGroup: true, status: true, screeningStatus: true, expiryDate: true },
    }),
    client.reservation.findMany({
      where: {
        bloodBankId: bank.id,
        OR: [
          { createdAt: { gte: window.start, lt: window.endExclusive } },
          { fulfilledAt: { gte: window.start, lt: window.endExclusive } },
        ],
      },
      select: { id: true, inventoryUnitId: true, status: true, createdAt: true, fulfilledAt: true },
    }),
  ])
  const unitById = new Map<string, InventoryRow>()
  const normalizedUnits: InventoryRow[] = units.map(unit => {
    const row: InventoryRow = {
      id: unit.id,
      componentId: unit.componentId,
      bloodGroup: unit.bloodGroup,
      status: unit.status,
      screeningStatus: unit.screeningStatus,
      expiryDate: new Date(unit.expiryDate),
    }
    unitById.set(row.id, row)
    return row
  })
  return {
    bank,
    units: normalizedUnits,
    reservations: reservations.map(row => ({
      id: row.id,
      inventoryUnitId: row.inventoryUnitId,
      status: row.status,
      createdAt: new Date(row.createdAt),
      fulfilledAt: row.fulfilledAt ? new Date(row.fulfilledAt) : null,
    })),
    unitById,
    window,
    todayKey: utcDayKey(startOfUtcDay(now)),
    observedDays: observedDaysSince(bank.createdAt, now),
  }
}

async function loadHospitalRequests(
  client: PrismaClient,
  hospitalId: string,
  now: Date,
): Promise<{ window: ReturnType<typeof historyWindow>; rows: RequestRow[] }> {
  const window = historyWindow(now)
  const raw = await client.bloodRequest.findMany({
    where: { hospitalId, createdAt: { gte: window.start, lt: window.endExclusive } },
    select: {
      id: true,
      component: true,
      bloodGroup: true,
      unitsRequired: true,
      unitsFulfilled: true,
      status: true,
      isDuplicateSuspect: true,
      createdAt: true,
      type: true,
      priority: true,
    },
  })
  const rows: RequestRow[] = raw
    .map(row => ({
      id: row.id,
      component: row.component,
      bloodGroup: row.bloodGroup,
      unitsRequired: row.unitsRequired,
      unitsFulfilled: row.unitsFulfilled,
      status: row.status,
      isDuplicateSuspect: row.isDuplicateSuspect,
      createdAt: new Date(row.createdAt),
      type: row.type,
      priority: row.priority,
    }))
    .filter(row => row.status !== 'CANCELLED' && !row.isDuplicateSuspect)
  return { window, rows }
}

function itemBase(series: ForecastSeriesResult, now: Date, horizonDays: number) {
  return {
    horizonDays,
    generatedAt: now.toISOString(),
    modelVersion: ANALYTICS_MODEL_VERSION,
    algorithm: ANALYTICS_ALGORITHM,
    validationStatus: 'UNVALIDATED' as const,
    advisoryOnly: true as const,
    automaticAction: 'NONE' as const,
    humanApprovalRequired: true as const,
    dataOrigin: 'OBSERVED_RECORDS' as const,
    sufficient: series.sufficient,
    dataStatus: series.dataStatus,
    observedDays: series.observedDays,
    requiredHistoryDays: series.requiredHistoryDays,
    confidence: series.confidence,
    confidenceLevel: series.confidenceLevel,
    confidenceBreakdown: series.confidenceBreakdown,
    trendDirection: series.trendDirection,
    trendPercent: series.trendPercent,
    recentDailyAverage: series.recentDailyAverage,
    previousDailyAverage: series.previousDailyAverage,
    zeroDemand: series.zeroDemand,
    history: series.history,
    forecast: series.forecast,
  }
}

function facilityHeader(facility: FacilityRef) {
  return { id: facility.id, kind: facility.kind, name: facility.name, city: facility.city, district: facility.district }
}

// ---------------------------------------------------------------------------
// Blood demand forecast
// ---------------------------------------------------------------------------

export async function getBloodDemandForecast(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const { facility } = await resolveFacilityTarget(client, actor, input)
  if (!facility) throw new AppError(400, 'VALIDATION_ERROR', 'A hospital or blood bank is required.')
  const components = await loadComponents(client)
  const { byId } = componentLookup(components)
  const requestedGroups = selectedGroups(input.bloodGroup)
  const comps = selectedComponents(components, input.component)

  if (facility.kind === 'HOSPITAL') {
    const { window, rows } = await loadHospitalRequests(client, facility.id, now)
    const observedDays = observedDaysSince(facility.createdAt, now)
    const items = comps.flatMap(component =>
      requestedGroups.map(bloodGroup => {
        const relevant = rows.filter(
          row => row.component === component.code && (bloodGroup === null || row.bloodGroup === bloodGroup),
        )
        const series = forecastSeries({
          history: buildDailySeries(
            relevant.map(row => ({ date: row.createdAt, value: row.unitsRequired })),
            window.dates,
          ),
          horizonDays,
          observedDays,
          totalEvents: relevant.reduce((sum, row) => sum + row.unitsRequired, 0),
          now,
        })
        const historicalDemandUnits = relevant.reduce((sum, row) => sum + row.unitsRequired, 0)
        const historicalUnmetUnits = relevant.reduce(
          (sum, row) => sum + Math.max(0, row.unitsRequired - row.unitsFulfilled),
          0,
        )
        const shortage = assessHospitalShortage({
          series,
          historicalDemandUnits,
          historicalUnmetUnits,
          trendIncreasing: series.trendDirection === 'INCREASING',
        })
        const signals = [
          ...describeSeriesSignals(series),
          ...shortage.reasons,
          `Historical 28-day hospital demand signal: ${historicalDemandUnits} requested unit(s) across ${relevant.length} non-cancelled, non-duplicate request(s).`,
        ]
        return {
          component: component.code,
          componentName: component.name,
          bloodGroup,
          ...itemBase(series, now, horizonDays),
          predictedUnits: series.predictedUnits,
          historicalDemandUnits: round(historicalDemandUnits, 2),
          historicalUnmetUnits: round(historicalUnmetUnits, 2),
          shortageRisk: shortage.risk,
          projectedShortfall: shortage.projectedShortfall,
          daysOfSupply: null,
          status: shortage.status,
          urgency: shortage.urgency,
          signals,
          limitations: ANALYTICS_LIMITATIONS,
        }
      }),
    )
    const allSufficient = items.every(item => item.sufficient)
    const warnings = items.filter(item => item.status === 'SHORTAGE_POSSIBLE')
    const totalPredicted = allSufficient
      ? round(items.reduce((sum, item) => sum + (item.predictedUnits ?? 0), 0), 2)
      : null
    const confidence = items.length > 0 ? Math.min(...items.map(item => item.confidence)) : 0
    const lowest = items.length > 0 ? items.reduce((lowestItem, item) => (item.confidence < lowestItem.confidence ? item : lowestItem), items[0]!) : undefined
    return {
      forecastType: 'BLOOD_DEMAND' as const,
      facility: facilityHeader(facility),
      horizonDays,
      generatedAt: now.toISOString(),
      modelVersion: ANALYTICS_MODEL_VERSION,
      algorithm: ANALYTICS_ALGORITHM,
      sufficient: allSufficient,
      dataStatus: allSufficient ? ('SUFFICIENT' as const) : ('INSUFFICIENT_DATA' as const),
      confidence,
      confidenceLevel: allSufficient ? lowest?.confidenceLevel ?? 'LOW' : 'NONE',
      summary: {
        predictedUnits: totalPredicted,
        sufficient: allSufficient,
        dataStatus: allSufficient ? 'SUFFICIENT' : 'INSUFFICIENT_DATA',
        shortageWarningCount: warnings.length,
        highestUrgency: warnings.reduce<UrgencyLevel>((best, item) => maxUrgency(best, item.urgency), 'LOW'),
        warnings: warnings.map(item => ({
          component: item.component,
          bloodGroup: item.bloodGroup,
          predictedUnits: item.predictedUnits,
          shortageRisk: item.shortageRisk,
          projectedShortfall: item.projectedShortfall,
          urgency: item.urgency,
          confidence: item.confidence,
          confidenceLevel: item.confidenceLevel,
          status: item.status,
        })),
      },
      items,
      limitations: ANALYTICS_LIMITATIONS,
      ...ANALYTICS_ADVISORY_FLAGS,
    }
  }

  // Blood bank demand: reservations are recorded stock demand; own usable stock gives shortage risk.
  const bankData = await loadBankData(client, facility, now)
  const stockDataAvailable = bankData.units.length > 0
  const items = comps.flatMap(component =>
    requestedGroups.map(bloodGroup => {
      const demandRows = bankData.reservations.filter(reservation => {
        if (reservation.status === 'CANCELLED') return false
        if (reservation.createdAt < bankData.window.start || reservation.createdAt >= bankData.window.endExclusive) return false
        const unit = bankData.unitById.get(reservation.inventoryUnitId)
        if (!unit) return false
        const unitComponent = byId.get(unit.componentId)?.code
        return unitComponent === component.code && (bloodGroup === null || unit.bloodGroup === bloodGroup)
      })
      const series = forecastSeries({
        history: buildDailySeries(
          demandRows.map(row => ({ date: row.createdAt, value: 1 })),
          bankData.window.dates,
        ),
        horizonDays,
        observedDays: bankData.observedDays,
        totalEvents: demandRows.length,
        now,
      })
      const matchingUnits = bankData.units.filter(unit => {
        const unitComponent = byId.get(unit.componentId)?.code ?? `UNKNOWN_${unit.componentId}`
        return unitComponent === component.code && (bloodGroup === null || unit.bloodGroup === bloodGroup)
      })
      const usableUnits = matchingUnits.filter(
        unit =>
          unit.status === 'AVAILABLE' &&
          isScreeningCleared(unit.screeningStatus) &&
          utcDayKey(unit.expiryDate) >= bankData.todayKey,
      ).length
      const shortage = assessStockShortage({
        usableUnits,
        stockDataAvailable,
        horizonDays,
        series,
      })
      const signals = [
        ...describeSeriesSignals(series),
        ...shortage.reasons,
        `Bank demand signal uses ${demandRows.length} non-cancelled reservation(s) created in the 28-day window; stock figures use recorded inventory rows only.`,
      ]
      return {
        component: component.code,
        componentName: component.name,
        bloodGroup,
        ...itemBase(series, now, horizonDays),
        predictedUnits: series.predictedUnits,
        usableUnits: stockDataAvailable ? usableUnits : null,
        stockDataAvailable,
        shortageRisk: shortage.risk,
        projectedShortfall: shortage.projectedShortfall,
        daysOfSupply: shortage.daysOfSupply,
        status: shortage.status,
        urgency: shortage.urgency,
        signals,
        limitations: ANALYTICS_LIMITATIONS,
      }
    }),
  )
  const allSufficient = items.every(item => item.sufficient)
  const warnings = items.filter(item => item.status === 'SHORTAGE_POSSIBLE' || item.status === 'NO_STOCK_DATA')
  const totalPredicted = allSufficient
    ? round(items.reduce((sum, item) => sum + (item.predictedUnits ?? 0), 0), 2)
    : null
  const confidence = items.length > 0 ? Math.min(...items.map(item => item.confidence)) : 0
  const lowest = items.length > 0 ? items.reduce((lowestItem, item) => (item.confidence < lowestItem.confidence ? item : lowestItem), items[0]!) : undefined
  return {
    forecastType: 'BLOOD_DEMAND' as const,
    facility: facilityHeader(facility),
    horizonDays,
    generatedAt: now.toISOString(),
    modelVersion: ANALYTICS_MODEL_VERSION,
    algorithm: ANALYTICS_ALGORITHM,
    sufficient: allSufficient,
    dataStatus: stockDataAvailable ? (allSufficient ? ('SUFFICIENT' as const) : ('INSUFFICIENT_DATA' as const)) : ('MISSING_INVENTORY_DATA' as const),
    confidence,
    confidenceLevel: allSufficient ? lowest?.confidenceLevel ?? 'LOW' : 'NONE',
    stockDataAvailable,
    summary: {
      predictedUnits: totalPredicted,
      sufficient: allSufficient,
      dataStatus: stockDataAvailable ? (allSufficient ? 'SUFFICIENT' : 'INSUFFICIENT_DATA') : 'MISSING_INVENTORY_DATA',
      shortageWarningCount: warnings.length,
      highestUrgency: warnings.reduce<UrgencyLevel>((best, item) => maxUrgency(best, item.urgency), 'LOW'),
      warnings: warnings.map(item => ({
        component: item.component,
        bloodGroup: item.bloodGroup,
        predictedUnits: item.predictedUnits,
        shortageRisk: item.shortageRisk,
        projectedShortfall: item.projectedShortfall,
        urgency: item.urgency,
        confidence: item.confidence,
        confidenceLevel: item.confidenceLevel,
        status: item.status,
      })),
    },
    items,
    limitations: ANALYTICS_LIMITATIONS,
    ...ANALYTICS_ADVISORY_FLAGS,
  }
}

// ---------------------------------------------------------------------------
// Inventory intelligence
// ---------------------------------------------------------------------------

export async function getInventoryForecast(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const { facility } = await resolveFacilityTarget(client, actor, input)
  if (!facility) throw new AppError(400, 'VALIDATION_ERROR', 'A blood bank is required.')
  if (facility.kind !== 'BLOOD_BANK') {
    throw new AppError(403, 'FORBIDDEN', 'Inventory depletion forecasts require blood bank scope.')
  }
  const components = await loadComponents(client)
  const { byId } = componentLookup(components)
  const bankData = await loadBankData(client, facility, now)

  if (bankData.units.length === 0) {
    return {
      forecastType: 'INVENTORY_DEPLETION' as const,
      facility: facilityHeader(facility),
      horizonDays,
      generatedAt: now.toISOString(),
      modelVersion: ANALYTICS_MODEL_VERSION,
      algorithm: ANALYTICS_ALGORITHM,
      observedDays: bankData.observedDays,
      requiredHistoryDays: MIN_HISTORY_DAYS,
      missingInventoryData: true,
      sufficient: false,
      dataStatus: 'MISSING_INVENTORY_DATA' as const,
      confidence: 0,
      confidenceLevel: 'NONE' as const,
      summary: {
        totalUsableUnits: null,
        expiringWithin3Days: null,
        expiringWithin7Days: null,
        expiringWithin14Days: null,
        highestUrgency: 'UNKNOWN' as UrgencyLevel,
        attentionCount: 0,
        totalRecommendedReviewUnits: null,
        missingInventoryData: true,
      },
      items: [],
      recommendations: [
        'No inventory units are recorded for this blood bank. Missing inventory records are not filled with invented data. Verify stock records manually.',
      ],
      limitations: ANALYTICS_LIMITATIONS,
      ...ANALYTICS_ADVISORY_FLAGS,
    }
  }

  const keySet = new Map<string, { componentId: number; bloodGroup: BloodGroup }>()
  for (const unit of bankData.units) {
    if (['AVAILABLE', 'RESERVED', 'QUARANTINED'].includes(unit.status)) {
      keySet.set(`${unit.componentId}|${unit.bloodGroup}`, { componentId: unit.componentId, bloodGroup: unit.bloodGroup })
    }
  }
  for (const reservation of bankData.reservations) {
    if (reservation.status !== 'FULFILLED' || !reservation.fulfilledAt) continue
    if (reservation.fulfilledAt < bankData.window.start || reservation.fulfilledAt >= bankData.window.endExclusive) continue
    const unit = bankData.unitById.get(reservation.inventoryUnitId)
    if (unit) keySet.set(`${unit.componentId}|${unit.bloodGroup}`, { componentId: unit.componentId, bloodGroup: unit.bloodGroup })
  }

  let totalUsable = 0
  let totalExpiring3 = 0
  let totalExpiring7 = 0
  let totalExpiring14 = 0
  let totalRecommended = 0
  const items = [...keySet.values()]
    .map(key => {
      const componentInfo = byId.get(key.componentId)
      const componentCode = componentInfo?.code ?? `COMPONENT_${key.componentId}`
      const componentName = componentInfo?.name ?? componentCode
      const matchingUnits = bankData.units.filter(
        unit => unit.componentId === key.componentId && unit.bloodGroup === key.bloodGroup,
      )
      const usable = matchingUnits.filter(
        unit =>
          unit.status === 'AVAILABLE' &&
          isScreeningCleared(unit.screeningStatus) &&
          utcDayKey(unit.expiryDate) >= bankData.todayKey,
      )
      let expiring3 = 0
      let expiring7 = 0
      let expiring14 = 0
      for (const unit of usable) {
        const daysLeft = daysBetweenKeys(bankData.todayKey, utcDayKey(unit.expiryDate))
        if (daysLeft <= 3) expiring3 += 1
        if (daysLeft <= 7) expiring7 += 1
        if (daysLeft <= 14) expiring14 += 1
      }
      const fulfilledUsage = bankData.reservations.filter(reservation => {
        if (reservation.status !== 'FULFILLED' || !reservation.fulfilledAt) return false
        if (reservation.fulfilledAt < bankData.window.start || reservation.fulfilledAt >= bankData.window.endExclusive) return false
        const unit = bankData.unitById.get(reservation.inventoryUnitId)
        return unit?.componentId === key.componentId && unit.bloodGroup === key.bloodGroup
      })
      const usageSeries = forecastSeries({
        history: buildDailySeries(
          fulfilledUsage.map(row => ({ date: row.fulfilledAt as Date, value: 1 })),
          bankData.window.dates,
        ),
        horizonDays,
        observedDays: bankData.observedDays,
        totalEvents: fulfilledUsage.length,
        now,
      })
      const plan = planReplenishment({
        usableUnits: usable.length,
        stockDataAvailable: true,
        usageSeries,
        horizonDays,
        totalUsageEvents: fulfilledUsage.length,
      })
      const expiryLevel = expiryUrgency(expiring3, expiring7)
      const overallUrgency: UrgencyLevel = plan.sufficient ? maxUrgency(plan.urgency, expiryLevel) : 'UNKNOWN'
      totalUsable += usable.length
      totalExpiring3 += expiring3
      totalExpiring7 += expiring7
      totalExpiring14 += expiring14
      if (plan.recommendedReviewUnits !== null) totalRecommended += plan.recommendedReviewUnits
      const signals = [
        ...describeSeriesSignals(usageSeries),
        plan.reason,
        `${usable.length} recorded usable unit(s); ${expiring3} expire within 3 days, ${expiring7} within 7 days and ${expiring14} within 14 days.`,
        'Advisory only: no purchase, reservation, discard, issue or transfer is performed.',
      ]
      return {
        component: componentCode,
        componentName,
        bloodGroup: key.bloodGroup,
        ...itemBase(usageSeries, now, horizonDays),
        usableUnits: usable.length,
        reservedUnits: matchingUnits.filter(unit => unit.status === 'RESERVED').length,
        quarantinedUnits: matchingUnits.filter(unit => unit.status === 'QUARANTINED').length,
        expiringWithin3Days: expiring3,
        expiringWithin7Days: expiring7,
        expiringWithin14Days: expiring14,
        predictedDailyUsage: usageSeries.dailyForecast,
        predictedUsageUnits: usageSeries.predictedUnits,
        projectedRemainingUnits: plan.projectedRemaining,
        daysUntilDepletion: plan.daysUntilDepletion,
        depletionRisk: plan.depletionRisk,
        status: plan.status,
        urgency: overallUrgency,
        depletionUrgency: plan.urgency,
        expiryUrgency: expiryLevel,
        recommendedReviewUnits: plan.recommendedReviewUnits,
        signals,
        limitations: ANALYTICS_LIMITATIONS,
      }
    })
    .sort((left, right) => {
      const rank: Record<string, number> = { UNKNOWN: 4, URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }
      return (rank[right.urgency] ?? 0) - (rank[left.urgency] ?? 0)
    })

  const attention = items.filter(item => item.urgency !== 'LOW')
  const recommendations: string[] = []
  for (const item of attention.slice(0, 8)) {
    recommendations.push(
      `${item.componentName}${item.bloodGroup ? ` (${item.bloodGroup.replaceAll('_', ' ')})` : ''}: ${item.signals[item.signals.length - 2] ?? 'Review stock position.'} ` +
        (item.status === 'MISSING_INVENTORY_DATA'
          ? 'Review inventory records.'
          : 'Advisory depletion/expiry signal only; confirm stock and decide manually.'),
    )
  }
  if (recommendations.length === 0) {
    recommendations.push('No high-urgency depletion or expiry signal was found in the current window. Continue routine human monitoring.')
  }
  recommendations.push('These recommendations are advisory and unvalidated. No inventory action is automatic; authorized staff decide and confirm every action.')

  return {
    forecastType: 'INVENTORY_DEPLETION' as const,
    facility: facilityHeader(facility),
    horizonDays,
    generatedAt: now.toISOString(),
    modelVersion: ANALYTICS_MODEL_VERSION,
    algorithm: ANALYTICS_ALGORITHM,
    missingInventoryData: false,
    observedDays: bankData.observedDays,
    requiredHistoryDays: MIN_HISTORY_DAYS,
    dataStatus: items.every(item => item.sufficient) ? ('SUFFICIENT' as const) : ('INSUFFICIENT_DATA' as const),
    sufficient: items.every(item => item.sufficient),
    confidence: items.length > 0 ? Math.min(...items.map(item => item.confidence)) : 0,
    confidenceLevel: items.length > 0 && items.every(item => item.sufficient) ? 'LOW' : 'NONE',
    summary: {
      totalUsableUnits: totalUsable,
      expiringWithin3Days: totalExpiring3,
      expiringWithin7Days: totalExpiring7,
      expiringWithin14Days: totalExpiring14,
      highestUrgency: items.reduce<UrgencyLevel>((best, item) => maxUrgency(best, item.urgency), 'LOW'),
      attentionCount: attention.length,
      totalRecommendedReviewUnits: items.every(item => item.sufficient) ? totalRecommended : null,
      missingInventoryData: false,
    },
    items,
    recommendations,
    limitations: ANALYTICS_LIMITATIONS,
    ...ANALYTICS_ADVISORY_FLAGS,
  }
}

// ---------------------------------------------------------------------------
// Hospital demand forecast
// ---------------------------------------------------------------------------

export async function getHospitalDemandForecast(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const { facility } = await resolveFacilityTarget(client, actor, input)
  if (!facility) throw new AppError(400, 'VALIDATION_ERROR', 'A hospital is required.')
  if (facility.kind !== 'HOSPITAL') {
    throw new AppError(403, 'FORBIDDEN', 'Hospital demand forecasts require hospital scope.')
  }
  const { window, rows } = await loadHospitalRequests(client, facility.id, now)
  const observedDays = observedDaysSince(facility.createdAt, now)
  const volumeSeries = forecastSeries({
    history: buildDailySeries(
      rows.map(row => ({ date: row.createdAt, value: 1 })),
      window.dates,
    ),
    horizonDays,
    observedDays,
    totalEvents: rows.length,
    now,
  })
  const unitSeries = forecastSeries({
    history: buildDailySeries(
      rows.map(row => ({ date: row.createdAt, value: row.unitsRequired })),
      window.dates,
    ),
    horizonDays,
    observedDays,
    totalEvents: rows.reduce((sum, row) => sum + row.unitsRequired, 0),
    now,
  })
  const historicalUnits = rows.reduce((sum, row) => sum + row.unitsRequired, 0)
  const unmetUnits = rows.reduce((sum, row) => sum + Math.max(0, row.unitsRequired - row.unitsFulfilled), 0)
  const increasing = unitSeries.trendDirection === 'INCREASING'
  const shortage = assessHospitalShortage({
    series: unitSeries,
    historicalDemandUnits: historicalUnits,
    historicalUnmetUnits: unmetUnits,
    trendIncreasing: increasing,
  })
  const signals = [
    ...describeSeriesSignals(unitSeries),
    ...shortage.reasons,
    `Volume trend uses ${rows.length} non-cancelled, non-duplicate hospital request(s) in the 28-day window. Increasing demand pattern: ${increasing ? 'yes' : 'no'}.`,
  ]
  return {
    forecastType: 'HOSPITAL_DEMAND' as const,
    facility: facilityHeader(facility),
    ...itemBase(unitSeries, now, horizonDays),
    metric: 'requested_blood_units' as const,
    predictedUnits: unitSeries.predictedUnits,
    predictedRequests: volumeSeries.predictedUnits,
    requestVolume: {
      history: volumeSeries.history,
      forecast: volumeSeries.forecast,
      predictedRequests: volumeSeries.predictedUnits,
      recentDailyAverage: volumeSeries.recentDailyAverage,
      previousDailyAverage: volumeSeries.previousDailyAverage,
      trendDirection: volumeSeries.trendDirection,
      trendPercent: volumeSeries.trendPercent,
      confidence: volumeSeries.confidence,
      confidenceLevel: volumeSeries.confidenceLevel,
      sufficient: volumeSeries.sufficient,
    },
    unitDemand: {
      history: unitSeries.history,
      forecast: unitSeries.forecast,
      predictedUnits: unitSeries.predictedUnits,
      recentDailyAverage: unitSeries.recentDailyAverage,
      previousDailyAverage: unitSeries.previousDailyAverage,
      trendDirection: unitSeries.trendDirection,
      trendPercent: unitSeries.trendPercent,
      confidence: unitSeries.confidence,
      confidenceLevel: unitSeries.confidenceLevel,
      sufficient: unitSeries.sufficient,
    },
    historical: {
      requestCount: rows.length,
      requestedUnits: round(historicalUnits, 2),
      unmetUnits: round(unmetUnits, 2),
      sosCount: rows.filter(row => row.type === 'SOS').length,
    },
    increasingDemand: increasing,
    increasingDemandPattern: unitSeries.sufficient ? (increasing ? 'INCREASING' : unitSeries.trendDirection) : 'INSUFFICIENT_DATA',
    shortageRisk: shortage.risk,
    status: shortage.status,
    urgency: shortage.urgency,
    signals,
    limitations: ANALYTICS_LIMITATIONS,
    ...ANALYTICS_ADVISORY_FLAGS,
  }
}

// ---------------------------------------------------------------------------
// Emergency demand intelligence
// ---------------------------------------------------------------------------

interface EmergencyScope {
  rows: RequestRow[]
  observedDays: number
  scope: {
    kind: 'NETWORK' | 'FACILITY' | 'MIXED'
    label: string
    facility?: { id: string; kind: string; name: string }
    facilityIds: string[]
    bankIds: string[]
  }
  historyWindow: ReturnType<typeof historyWindow>
}

type EmergencySelectRow = Prisma.BloodRequestGetPayload<{ select: typeof emergencySelect }>

function normalizeEmergencyRows(rows: EmergencySelectRow[]): RequestRow[] {
  return rows
    .filter(row => !row.isDuplicateSuspect)
    .map(row => ({
      id: row.id,
      component: row.component,
      bloodGroup: row.bloodGroup,
      unitsRequired: row.unitsRequired,
      unitsFulfilled: row.unitsFulfilled,
      status: row.status,
      isDuplicateSuspect: row.isDuplicateSuspect,
      createdAt: new Date(row.createdAt),
      type: row.type,
      priority: row.priority,
    }))
}

async function emergencyRowsForBank(
  client: PrismaClient,
  bank: FacilityRef,
  window: ReturnType<typeof historyWindow>,
): Promise<RequestRow[]> {
  const reservations = await client.reservation.findMany({
    where: { bloodBankId: bank.id, requestId: { not: null }, createdAt: { gte: window.start, lt: window.endExclusive } },
    select: { requestId: true },
  })
  const requestIds = [...new Set(reservations.map(row => row.requestId).filter((id): id is string => Boolean(id)))]
  if (requestIds.length > 0) {
    const rows = await client.bloodRequest.findMany({
      where: { id: { in: requestIds }, createdAt: { gte: window.start, lt: window.endExclusive } },
      select: emergencySelect,
    })
    return normalizeEmergencyRows(rows)
  }
  if (!bank.hospitalId) return []
  const rows = await client.bloodRequest.findMany({
    where: { hospitalId: bank.hospitalId, createdAt: { gte: window.start, lt: window.endExclusive } },
    select: emergencySelect,
  })
  return normalizeEmergencyRows(rows)
}

async function loadEmergencyScope(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput,
  now: Date,
): Promise<EmergencyScope> {
  if (input.hospitalId && input.bloodBankId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Provide either hospitalId or bloodBankId, not both.')
  }
  const window = historyWindow(now)

  if (isAdmin(actor)) {
    if (input.hospitalId) {
      const facility = await fetchHospital(client, input.hospitalId)
      if (!facility) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
      const rows = await client.bloodRequest.findMany({
        where: { hospitalId: facility.id, createdAt: { gte: window.start, lt: window.endExclusive } },
        select: emergencySelect,
      })
      return {
        rows: normalizeEmergencyRows(rows),
        observedDays: observedDaysSince(facility.createdAt, now),
        scope: { kind: 'FACILITY', label: facility.name, facility: { id: facility.id, kind: facility.kind, name: facility.name }, facilityIds: [facility.id], bankIds: [] },
        historyWindow: window,
      }
    }
    if (input.bloodBankId) {
      const facility = await fetchBloodBank(client, input.bloodBankId)
      if (!facility) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
      return {
        rows: await emergencyRowsForBank(client, facility, window),
        observedDays: observedDaysSince(facility.createdAt, now),
        scope: { kind: 'FACILITY', label: facility.name, facility: { id: facility.id, kind: facility.kind, name: facility.name }, facilityIds: [], bankIds: [facility.id] },
        historyWindow: window,
      }
    }
    const raw = await client.bloodRequest.findMany({
      where: { createdAt: { gte: window.start, lt: window.endExclusive } },
      select: emergencySelect,
    })
    const earliest = raw.reduce<Date | null>((oldest, row) => {
      const date = new Date(row.createdAt)
      return !oldest || date < oldest ? date : oldest
    }, null)
    return {
      rows: normalizeEmergencyRows(raw),
      observedDays: earliest ? observedDaysSince(earliest, now) : 0,
      scope: { kind: 'NETWORK', label: 'All facilities (platform network)', facilityIds: [], bankIds: [] },
      historyWindow: window,
    }
  }

  const links = await activeLinks(client, actor.userId)
  if (input.hospitalId) {
    if (!links.hospitalIds.includes(input.hospitalId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this hospital emergency forecast.')
    }
    const facility = await fetchHospital(client, input.hospitalId)
    if (!facility) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
    const rows = await client.bloodRequest.findMany({
      where: { hospitalId: facility.id, createdAt: { gte: window.start, lt: window.endExclusive } },
      select: emergencySelect,
    })
    return {
      rows: normalizeEmergencyRows(rows),
      observedDays: observedDaysSince(facility.createdAt, now),
      scope: { kind: 'FACILITY', label: facility.name, facility: { id: facility.id, kind: facility.kind, name: facility.name }, facilityIds: [facility.id], bankIds: [] },
      historyWindow: window,
    }
  }
  if (input.bloodBankId) {
    if (!links.bankIds.includes(input.bloodBankId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this blood bank emergency forecast.')
    }
    const facility = await fetchBloodBank(client, input.bloodBankId)
    if (!facility) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
    return {
      rows: await emergencyRowsForBank(client, facility, window),
      observedDays: observedDaysSince(facility.createdAt, now),
      scope: { kind: 'FACILITY', label: facility.name, facility: { id: facility.id, kind: facility.kind, name: facility.name }, facilityIds: [], bankIds: [facility.id] },
      historyWindow: window,
    }
  }
  if (links.hospitalIds.length > 0) {
    const rows = await client.bloodRequest.findMany({
      where: { hospitalId: { in: links.hospitalIds }, createdAt: { gte: window.start, lt: window.endExclusive } },
      select: emergencySelect,
    })
    const facilities = await Promise.all(links.hospitalIds.map(id => fetchHospital(client, id)))
    const observedDays = facilities.reduce((max, item) => Math.max(max, item ? observedDaysSince(item.createdAt, now) : 0), 0)
    const single = links.hospitalIds.length === 1 ? facilities[0] : undefined
    return {
      rows: normalizeEmergencyRows(rows),
      observedDays,
      scope: single
        ? { kind: 'FACILITY', label: single.name, facility: { id: single.id, kind: single.kind, name: single.name }, facilityIds: [single.id], bankIds: [] }
        : { kind: 'MIXED', label: 'Your linked hospitals', facilityIds: links.hospitalIds, bankIds: [] },
      historyWindow: window,
    }
  }
  if (links.bankIds.length > 0) {
    const rowsMap = new Map<string, RequestRow>()
    let observedDays = 0
    for (const bankId of links.bankIds) {
      const bank = await fetchBloodBank(client, bankId)
      if (!bank) continue
      observedDays = Math.max(observedDays, observedDaysSince(bank.createdAt, now))
      for (const row of await emergencyRowsForBank(client, bank, window)) rowsMap.set(row.id, row)
    }
    return {
      rows: [...rowsMap.values()],
      observedDays,
      scope: { kind: 'MIXED', label: 'Your linked blood banks', facilityIds: [], bankIds: links.bankIds },
      historyWindow: window,
    }
  }
  throw new AppError(403, 'FORBIDDEN', 'No hospital or blood bank is linked to your account for forecasting.')
}

export async function getEmergencyDemandTrend(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const scope = await loadEmergencyScope(client, actor, input, now)
  const sufficient = scope.observedDays >= MIN_HISTORY_DAYS
  const series = forecastSeries({
    history: buildDailySeries(
      scope.rows.map(row => ({ date: row.createdAt, value: 1 })),
      scope.historyWindow.dates,
    ),
    horizonDays,
    observedDays: scope.observedDays,
    totalEvents: scope.rows.length,
    now,
  })
  const values = series.history.map(point => point.value)
  const recent7 = round(values.slice(-7).reduce((sum, value) => sum + value, 0), 2)
  const previous7 = round(values.slice(-14, -7).reduce((sum, value) => sum + value, 0), 2)
  const warning = classifyEmergencyTrend({ sufficient, recent7, previous7 })
  const sosTotal = scope.rows.filter(row => row.type === 'SOS').length
  const priorityCounts = {
    CRITICAL: scope.rows.filter(row => row.priority === 'CRITICAL').length,
    URGENT: scope.rows.filter(row => row.priority === 'URGENT').length,
    NORMAL: scope.rows.filter(row => row.priority === 'NORMAL').length,
  }
  const signals = [
    ...warning.reasons,
    ...describeSeriesSignals(series),
    `Activity includes ${scope.rows.length} non-duplicate request(s) in the 28-day window, including ${sosTotal} SOS-type request(s). Request priority is never changed.`,
    'This is an advisory early-warning indicator. It never classifies a medical emergency and never changes request priority.',
  ]
  return {
    forecastType: 'EMERGENCY_DEMAND' as const,
    scope: scope.scope,
    ...itemBase(series, now, horizonDays),
    sufficient,
    dataStatus: sufficient ? ('SUFFICIENT' as const) : ('INSUFFICIENT_DATA' as const),
    metric: 'requests' as const,
    predictedRequests: series.sufficient ? series.predictedUnits : null,
    historicalRequests: scope.rows.length,
    recent7Requests: recent7,
    previous7Requests: previous7,
    sosRequests: sosTotal,
    priorityCounts,
    warningLevel: warning.warningLevel,
    earlyWarning: warning.earlyWarning,
    percentChange: warning.percentChange,
    signals,
    limitations: ANALYTICS_LIMITATIONS,
    ...ANALYTICS_ADVISORY_FLAGS,
  }
}

// ---------------------------------------------------------------------------
// Donor availability intelligence (aggregate only)
// ---------------------------------------------------------------------------

interface DonorData {
  responses: Array<{ response: string; createdAt: Date }>
  donations: Array<{ units: number; donatedAt: Date }>
  observedDays: number
  sufficient: boolean
  scope: { kind: 'NETWORK' | 'FACILITY' | 'MIXED'; label: string; facilityIds: string[]; bankIds: string[] }
}

const responseSelect = { response: true, createdAt: true } as const
const donationSelect = { units: true, donatedAt: true } as const

async function loadDonorData(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput,
  now: Date,
): Promise<DonorData> {
  if (input.hospitalId && input.bloodBankId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Provide either hospitalId or bloodBankId, not both.')
  }
  const window = historyWindow(now)

  const network = async (): Promise<DonorData> => {
    const [responses, donations] = await Promise.all([
      client.donorResponse.findMany({
        where: { createdAt: { gte: window.start, lt: window.endExclusive } },
        select: responseSelect,
      }),
      client.donationRecord.findMany({
        where: { status: 'COMPLETED', donatedAt: { gte: window.start, lt: window.endExclusive } },
        select: donationSelect,
      }),
    ])
    const dates = [...responses.map(row => new Date(row.createdAt)), ...donations.map(row => new Date(row.donatedAt as Date))]
    const earliest = dates.reduce<Date | null>((oldest, date) => (!oldest || date < oldest ? date : oldest), null)
    const observedDays = earliest ? observedDaysSince(earliest, now) : 0
    return {
      responses: responses.map(row => ({ response: row.response, createdAt: new Date(row.createdAt) })),
      donations: donations.map(row => ({ units: row.units, donatedAt: new Date(row.donatedAt as Date) })),
      observedDays,
      sufficient: observedDays >= MIN_HISTORY_DAYS && responses.length + donations.length > 0,
      scope: { kind: 'NETWORK', label: 'All facilities (platform network)', facilityIds: [], bankIds: [] },
    }
  }

  const hospitalScope = async (hospitalIds: string[], label: string): Promise<DonorData> => {
    const facilities = await Promise.all(hospitalIds.map(id => fetchHospital(client, id)))
    const observedDays = facilities.reduce((max, item) => Math.max(max, item ? observedDaysSince(item.createdAt, now) : 0), 0)
    const requests = await client.bloodRequest.findMany({
      where: { hospitalId: { in: hospitalIds } },
      select: { id: true },
    })
    const requestIds = requests.map(row => row.id)
    let responses: Array<{ response: string; createdAt: Date }> = []
    if (requestIds.length > 0) {
      const matches = await client.donorMatch.findMany({
        where: { requestId: { in: requestIds } },
        select: { id: true },
      })
      const matchIds = matches.map(row => row.id)
      if (matchIds.length > 0) {
        const rows = await client.donorResponse.findMany({
          where: { matchId: { in: matchIds }, createdAt: { gte: window.start, lt: window.endExclusive } },
          select: responseSelect,
        })
        responses = rows.map(row => ({ response: row.response, createdAt: new Date(row.createdAt) }))
      }
    }
    const donations = await client.donationRecord.findMany({
      where: { hospitalId: { in: hospitalIds }, status: 'COMPLETED', donatedAt: { gte: window.start, lt: window.endExclusive } },
      select: donationSelect,
    })
    return {
      responses,
      donations: donations.map(row => ({ units: row.units, donatedAt: new Date(row.donatedAt as Date) })),
      observedDays,
      sufficient: observedDays >= MIN_HISTORY_DAYS && facilities.some(Boolean),
      scope: { kind: 'FACILITY', label, facilityIds: hospitalIds, bankIds: [] },
    }
  }

  const bankScope = async (bankId: string, label: string): Promise<DonorData> => {
    const bank = await fetchBloodBank(client, bankId)
    if (!bank) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
    const observedDays = observedDaysSince(bank.createdAt, now)
    let responses: Array<{ response: string; createdAt: Date }> = []
    if (bank.hospitalId) {
      const requests = await client.bloodRequest.findMany({
        where: { hospitalId: bank.hospitalId },
        select: { id: true },
      })
      const requestIds = requests.map(row => row.id)
      if (requestIds.length > 0) {
        const matches = await client.donorMatch.findMany({
          where: { requestId: { in: requestIds } },
          select: { id: true },
        })
        const matchIds = matches.map(row => row.id)
        if (matchIds.length > 0) {
          const rows = await client.donorResponse.findMany({
            where: { matchId: { in: matchIds }, createdAt: { gte: window.start, lt: window.endExclusive } },
            select: responseSelect,
          })
          responses = rows.map(row => ({ response: row.response, createdAt: new Date(row.createdAt) }))
        }
      }
    }
    const donations = await client.donationRecord.findMany({
      where: { bloodBankId: bank.id, status: 'COMPLETED', donatedAt: { gte: window.start, lt: window.endExclusive } },
      select: donationSelect,
    })
    return {
      responses,
      donations: donations.map(row => ({ units: row.units, donatedAt: new Date(row.donatedAt as Date) })),
      observedDays,
      sufficient: observedDays >= MIN_HISTORY_DAYS,
      scope: { kind: 'FACILITY', label, facilityIds: [], bankIds: [bank.id] },
    }
  }

  if (isAdmin(actor)) {
    if (input.hospitalId) {
      const hospital = await fetchHospital(client, input.hospitalId)
      if (!hospital) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
      return hospitalScope([hospital.id], hospital.name)
    }
    if (input.bloodBankId) {
      const bank = await fetchBloodBank(client, input.bloodBankId)
      if (!bank) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
      return bankScope(bank.id, bank.name)
    }
    return network()
  }

  const links = await activeLinks(client, actor.userId)
  if (input.hospitalId) {
    if (!links.hospitalIds.includes(input.hospitalId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this hospital donor trend.')
    }
    const hospital = await fetchHospital(client, input.hospitalId)
    if (!hospital) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
    return hospitalScope([hospital.id], hospital.name)
  }
  if (input.bloodBankId) {
    if (!links.bankIds.includes(input.bloodBankId)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this blood bank donor trend.')
    }
    const bank = await fetchBloodBank(client, input.bloodBankId)
    if (!bank) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
    return bankScope(bank.id, bank.name)
  }
  if (links.hospitalIds.length > 0) return hospitalScope(links.hospitalIds, 'Your linked hospitals')
  if (links.bankIds.length > 0) {
    const rows = await Promise.all(links.bankIds.map(id => bankScope(id, 'Your linked blood banks')))
    const observedDays = rows.reduce((max, row) => Math.max(max, row.observedDays), 0)
    return {
      responses: rows.flatMap(row => row.responses),
      donations: rows.flatMap(row => row.donations),
      observedDays,
      sufficient: observedDays >= MIN_HISTORY_DAYS,
      scope: { kind: 'MIXED', label: 'Your linked blood banks', facilityIds: [], bankIds: links.bankIds },
    }
  }
  throw new AppError(403, 'FORBIDDEN', 'No hospital or blood bank is linked to your account for forecasting.')
}

export async function getDonorAvailabilityTrend(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsTargetInput = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const data = await loadDonorData(client, actor, input, now)
  const window = historyWindow(now)
  const responseSeries = forecastSeries({
    history: buildDailySeries(
      data.responses.map(row => ({ date: row.createdAt, value: 1 })),
      window.dates,
    ),
    horizonDays,
    observedDays: data.observedDays,
    totalEvents: data.responses.length,
    now,
  })
  const donationSeries = forecastSeries({
    history: buildDailySeries(
      data.donations.map(row => ({ date: row.donatedAt, value: row.units })),
      window.dates,
    ),
    horizonDays,
    observedDays: data.observedDays,
    totalEvents: data.donations.reduce((sum, row) => sum + row.units, 0),
    now,
  })
  const accepted = data.responses.filter(row => row.response === 'ACCEPT').length
  const declined = data.responses.filter(row => row.response === 'DECLINE').length
  const recent7 = round(responseSeries.history.slice(-7).reduce((sum, point) => sum + point.value, 0), 2)
  const previous7 = round(responseSeries.history.slice(-14, -7).reduce((sum, point) => sum + point.value, 0), 2)
  const summary = assessDonorAvailability({
    sufficient: data.sufficient,
    totalResponses: data.responses.length,
    acceptedResponses: accepted,
    declinedResponses: declined,
    recent7Responses: recent7,
    previous7Responses: previous7,
    responseSeries,
    donationSeries,
  })
  const signals = [
    ...summary.reasons,
    ...describeSeriesSignals(responseSeries),
    `Completed donation units in the 28-day window: ${round(data.donations.reduce((sum, row) => sum + row.units, 0), 2)}. Response counts: ${accepted} accepted, ${declined} declined.`,
    'Only aggregate counts are returned. No donor identity, contact, location or clinical eligibility is included or predicted.',
  ]
  return {
    forecastType: 'DONOR_AVAILABILITY' as const,
    scope: data.scope,
    ...itemBase(responseSeries, now, horizonDays),
    sufficient: data.sufficient,
    dataStatus: summary.dataStatus,
    metric: 'accepted_responses' as const,
    trend: summary.trend,
    acceptanceRate: summary.acceptanceRate,
    responseHistory: responseSeries.history,
    responseForecast: responseSeries.forecast,
    donationHistory: donationSeries.history,
    donationForecast: donationSeries.forecast,
    predictedResponses: summary.predictedResponses,
    expectedAcceptedResponses: summary.expectedAcceptedResponses,
    expectedCompletedDonationUnits: summary.expectedCompletedDonationUnits,
    potentialSupplyGap: summary.potentialSupplyGap,
    aggregate: {
      totalResponses: data.responses.length,
      acceptedResponses: accepted,
      declinedResponses: declined,
      recent7Responses: recent7,
      previous7Responses: previous7,
      completedDonationUnits: round(data.donations.reduce((sum, row) => sum + row.units, 0), 2),
    },
    signals,
    limitations: [
      ...ANALYTICS_LIMITATIONS,
      'Donor availability intelligence is derived from historical response and completed donation counts only. It does not predict individual donor behaviour or clinical eligibility.',
    ],
    ...ANALYTICS_ADVISORY_FLAGS,
  }
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

async function availableFacilitiesFor(client: PrismaClient, actor: AnalyticsActor): Promise<FacilityRef[]> {
  if (isAdmin(actor)) {
    const [hospitals, banks] = await Promise.all([
      client.hospital.findMany({
        select: { id: true, name: true, city: true, district: true, createdAt: true },
        orderBy: { name: 'asc' },
      }),
      client.bloodBank.findMany({
        select: { id: true, name: true, city: true, district: true, createdAt: true, hospitalId: true },
        orderBy: { name: 'asc' },
      }),
    ])
    return [
      ...hospitals.map(row => ({
        id: row.id,
        kind: 'HOSPITAL' as const,
        name: row.name,
        city: row.city,
        district: row.district,
        createdAt: new Date(row.createdAt),
      })),
      ...banks.map(row => ({
        id: row.id,
        kind: 'BLOOD_BANK' as const,
        name: row.name,
        city: row.city,
        district: row.district,
        createdAt: new Date(row.createdAt),
        hospitalId: row.hospitalId,
      })),
    ]
  }
  const links = await activeLinks(client, actor.userId)
  const hospitals = await Promise.all(links.hospitalIds.map(id => fetchHospital(client, id)))
  const banks = await Promise.all(links.bankIds.map(id => fetchBloodBank(client, id)))
  return [...hospitals, ...banks].filter((facility): facility is FacilityRef => Boolean(facility))
}

export async function getAnalyticsOverview(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: { horizonDays?: number } = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const admin = isAdmin(actor)
  const facilities = await availableFacilitiesFor(client, actor)
  const maxFacilities = admin ? 8 : 25
  const scopeFacilities = facilities.slice(0, maxFacilities)
  const truncated = facilities.length > scopeFacilities.length

  const shortageWarnings: Array<Record<string, unknown>> = []
  const inventoryAttention: Array<Record<string, unknown>> = []
  const increasingDemandFacilities: Array<Record<string, unknown>> = []
  const facilitySummaries: Array<Record<string, unknown>> = []
  const componentShortageCounts = new Map<string, number>()
  let insufficientFacilityCount = 0
  let inventoryAttentionCount = 0
  let expiringWithin7Days = 0
  let totalUsableUnits: number | null = 0
  let bankCount = 0

  for (const facility of scopeFacilities) {
    if (facility.kind === 'HOSPITAL') {
      const [demand, blood] = await Promise.all([
        getHospitalDemandForecast(client, actor, { hospitalId: facility.id, horizonDays }, now),
        getBloodDemandForecast(client, actor, { hospitalId: facility.id, horizonDays }, now),
      ])
      const insufficient = !demand.sufficient || !blood.summary.sufficient
      if (insufficient) insufficientFacilityCount += 1
      if (demand.increasingDemand) {
        increasingDemandFacilities.push({
          id: facility.id,
          kind: facility.kind,
          name: facility.name,
          city: facility.city,
          district: facility.district,
          trendDirection: demand.unitDemand.trendDirection,
          trendPercent: demand.unitDemand.trendPercent,
          predictedUnits: demand.predictedUnits,
          predictedRequests: demand.predictedRequests,
          recentDailyAverage: demand.unitDemand.recentDailyAverage,
          previousDailyAverage: demand.unitDemand.previousDailyAverage,
          confidence: demand.confidence,
          confidenceLevel: demand.confidenceLevel,
          confidenceBreakdown: demand.confidenceBreakdown,
          requiredHistoryDays: MIN_HISTORY_DAYS,
          observedDays: demand.observedDays,
          horizonDays,
        })
      }
      for (const warning of blood.summary.warnings) {
        shortageWarnings.push({
          facilityId: facility.id,
          facilityKind: facility.kind,
          facilityName: facility.name,
          ...warning,
        })
        componentShortageCounts.set(warning.component, (componentShortageCounts.get(warning.component) ?? 0) + 1)
      }
      facilitySummaries.push({
        id: facility.id,
        kind: facility.kind,
        name: facility.name,
        city: facility.city,
        district: facility.district,
        forecastAvailable: demand.sufficient,
        dataStatus: insufficient ? 'INSUFFICIENT_DATA' : 'SUFFICIENT',
        predictedUnits: demand.predictedUnits,
        predictedRequests: demand.predictedRequests,
        trendDirection: demand.unitDemand.trendDirection,
        trendPercent: demand.unitDemand.trendPercent,
        increasingDemand: demand.increasingDemand,
        shortageWarningCount: blood.summary.warnings.length,
        urgency: blood.summary.highestUrgency,
        confidence: demand.confidence,
        confidenceLevel: demand.confidenceLevel,
        observedDays: demand.observedDays,
        horizonDays,
      })
    } else {
      const [inventory, blood] = await Promise.all([
        getInventoryForecast(client, actor, { bloodBankId: facility.id, horizonDays }, now),
        getBloodDemandForecast(client, actor, { bloodBankId: facility.id, horizonDays }, now),
      ])
      bankCount += 1
      const insufficient = !inventory.sufficient || !blood.summary.sufficient || inventory.missingInventoryData
      if (insufficient) insufficientFacilityCount += 1
      if (inventory.missingInventoryData) {
        totalUsableUnits = null
      } else if (totalUsableUnits !== null && inventory.summary.totalUsableUnits !== null) {
        totalUsableUnits += inventory.summary.totalUsableUnits
        expiringWithin7Days += inventory.summary.expiringWithin7Days ?? 0
      }
      for (const item of inventory.items) {
        if (item.urgency === 'LOW') continue
        inventoryAttention.push({
          facilityId: facility.id,
          facilityKind: facility.kind,
          facilityName: facility.name,
          component: item.component,
          componentName: item.componentName,
          bloodGroup: item.bloodGroup,
          usableUnits: item.usableUnits,
          projectedRemainingUnits: item.projectedRemainingUnits,
          daysUntilDepletion: item.daysUntilDepletion,
          depletionRisk: item.depletionRisk,
          urgency: item.urgency,
          expiringWithin3Days: item.expiringWithin3Days,
          expiringWithin7Days: item.expiringWithin7Days,
          expiringWithin14Days: item.expiringWithin14Days,
          recommendedReviewUnits: item.recommendedReviewUnits,
          status: item.status,
          confidence: item.confidence,
          confidenceLevel: item.confidenceLevel,
          horizonDays,
          signals: item.signals.slice(0, 4),
          advisoryOnly: true,
        })
      }
      inventoryAttentionCount += inventory.summary.attentionCount
      for (const warning of blood.summary.warnings) {
        shortageWarnings.push({
          facilityId: facility.id,
          facilityKind: facility.kind,
          facilityName: facility.name,
          ...warning,
        })
        if (warning.status === 'SHORTAGE_POSSIBLE') {
          componentShortageCounts.set(warning.component, (componentShortageCounts.get(warning.component) ?? 0) + 1)
        }
      }
      facilitySummaries.push({
        id: facility.id,
        kind: facility.kind,
        name: facility.name,
        city: facility.city,
        district: facility.district,
        forecastAvailable: inventory.sufficient,
        dataStatus: inventory.missingInventoryData ? 'MISSING_INVENTORY_DATA' : insufficient ? 'INSUFFICIENT_DATA' : 'SUFFICIENT',
        usableUnits: inventory.summary.totalUsableUnits,
        expiringWithin7Days: inventory.summary.expiringWithin7Days,
        totalRecommendedReviewUnits: inventory.summary.totalRecommendedReviewUnits,
        shortageWarningCount: blood.summary.warnings.length,
        urgency: maxUrgency(inventory.summary.highestUrgency, blood.summary.highestUrgency),
        confidence: inventory.items.length > 0 ? inventory.items[0]!.confidence : 0,
        confidenceLevel: inventory.items.length > 0 ? inventory.items[0]!.confidenceLevel : 'NONE',
        observedDays: inventory.observedDays,
        horizonDays,
      })
    }
  }

  const [emergency, donor] = await Promise.all([
    getEmergencyDemandTrend(client, actor, { horizonDays }, now),
    getDonorAvailabilityTrend(client, actor, { horizonDays }, now),
  ])
  const sortedWarnings = shortageWarnings.sort((left, right) => {
    const leftRisk = typeof left.shortageRisk === 'number' ? left.shortageRisk : -1
    const rightRisk = typeof right.shortageRisk === 'number' ? right.shortageRisk : -1
    return rightRisk - leftRisk
  })
  const sortedAttention = inventoryAttention.sort((left, right) => {
    const rank: Record<string, number> = { UNKNOWN: 4, URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }
    return (rank[String(right.urgency)] ?? 0) - (rank[String(left.urgency)] ?? 0)
  })

  return {
    generatedAt: now.toISOString(),
    horizonDays,
    modelVersion: ANALYTICS_MODEL_VERSION,
    algorithm: ANALYTICS_ALGORITHM,
    algorithmLabel: ANALYTICS_MODEL_LABEL,
    scope: {
      kind: admin ? 'NETWORK' : 'LINKED_FACILITIES',
      facilitiesCount: scopeFacilities.length,
      truncated,
      availableFacilities: facilities.slice(0, 50).map(facility => ({
        id: facility.id,
        kind: facility.kind,
        name: facility.name,
        city: facility.city,
        district: facility.district,
      })),
    },
    labels: {
      ...ANALYTICS_ADVISORY_FLAGS,
      display: 'UNVALIDATED FORECAST',
    },
    totals: {
      facilitiesInScope: scopeFacilities.length,
      facilitiesForecasted: scopeFacilities.length - insufficientFacilityCount,
      facilitiesWithInsufficientData: insufficientFacilityCount,
      facilitiesWithShortageSignal: new Set(sortedWarnings.map(item => String(item.facilityId))).size,
      shortageWarningCount: sortedWarnings.length,
      inventoryAttentionCount,
      facilitiesWithInventoryAttention: new Set(sortedAttention.map(item => String(item.facilityId))).size,
      increasingDemandFacilityCount: increasingDemandFacilities.length,
      expiringWithin7Days: bankCount > 0 ? expiringWithin7Days : 0,
      totalUsableUnits: bankCount > 0 ? totalUsableUnits : null,
      bankCount,
    },
    shortageWarnings: sortedWarnings.slice(0, 10),
    inventoryAttention: sortedAttention.slice(0, 10),
    increasingDemandFacilities: increasingDemandFacilities.slice(0, 10),
    facilitySummaries,
    componentShortageSignals: [...componentShortageCounts.entries()]
      .map(([component, count]) => ({ component, count }))
      .sort((left, right) => right.count - left.count),
    emergency: {
      warningLevel: emergency.warningLevel,
      earlyWarning: emergency.earlyWarning,
      recent7Requests: emergency.recent7Requests,
      previous7Requests: emergency.previous7Requests,
      percentChange: emergency.percentChange,
      predictedRequests: emergency.predictedRequests,
      confidence: emergency.confidence,
      confidenceLevel: emergency.confidenceLevel,
      sufficient: emergency.sufficient,
      dataStatus: emergency.dataStatus,
      observedDays: emergency.observedDays,
      requiredHistoryDays: MIN_HISTORY_DAYS,
      horizonDays,
      history: emergency.history,
      forecast: emergency.forecast,
      signals: emergency.signals.slice(0, 4),
    },
    donorAvailability: {
      trend: donor.trend,
      acceptanceRate: donor.acceptanceRate,
      potentialSupplyGap: donor.potentialSupplyGap,
      totalResponses: donor.aggregate.totalResponses,
      acceptedResponses: donor.aggregate.acceptedResponses,
      declinedResponses: donor.aggregate.declinedResponses,
      completedDonationUnits: donor.aggregate.completedDonationUnits,
      expectedAcceptedResponses: donor.expectedAcceptedResponses,
      confidence: donor.confidence,
      confidenceLevel: donor.confidenceLevel,
      sufficient: donor.sufficient,
      dataStatus: donor.dataStatus,
      observedDays: donor.observedDays,
      requiredHistoryDays: MIN_HISTORY_DAYS,
      horizonDays,
      signals: donor.signals.slice(0, 4),
    },
    limitations: ANALYTICS_LIMITATIONS,
    ...ANALYTICS_ADVISORY_FLAGS,
  }
}

// ---------------------------------------------------------------------------
// Forecast validation, detail, history and snapshots
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validateStoredFeatures(raw: unknown): SnapshotFeatures | null {
  if (!isRecord(raw)) return null
  if (typeof raw.forecastType !== 'string' || !FORECAST_TYPES.includes(raw.forecastType as ForecastType)) return null
  if (typeof raw.metric !== 'string' || typeof raw.algorithm !== 'string') return null
  if (typeof raw.forecastVersion !== 'string' || raw.forecastVersion !== ANALYTICS_MODEL_VERSION) return null
  if (typeof raw.generatedAt !== 'string' || Number.isNaN(Date.parse(raw.generatedAt))) return null
  if (typeof raw.horizonDays !== 'number' || !Number.isInteger(raw.horizonDays) || raw.horizonDays < 1 || raw.horizonDays > 30) return null
  if (typeof raw.insufficientData !== 'boolean' || typeof raw.zeroDemand !== 'boolean') return null
  if (raw.predictedUnits !== null && (typeof raw.predictedUnits !== 'number' || !Number.isFinite(raw.predictedUnits) || raw.predictedUnits < 0)) return null
  if (raw.confidence !== null && (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1)) return null
  if (!Array.isArray(raw.signals) || !raw.signals.every(item => typeof item === 'string')) return null
  if (!Array.isArray(raw.limitations) || !raw.limitations.every(item => typeof item === 'string')) return null
  if (!Array.isArray(raw.historyPoints) || !Array.isArray(raw.forecastPoints)) return null
  for (const point of [...raw.historyPoints, ...raw.forecastPoints]) {
    if (!isRecord(point) || typeof point.date !== 'string' || typeof point.value !== 'number' || !Number.isFinite(point.value)) return null
  }
  if (raw.facilityKind !== 'HOSPITAL' && raw.facilityKind !== 'BLOOD_BANK' && raw.facilityKind !== 'NETWORK') return null
  return raw as unknown as SnapshotFeatures
}

function isPredictionScope(value: string): value is PredictionScope {
  return ['CITY', 'DISTRICT', 'STATE', 'HOSPITAL', 'BLOOD_BANK'].includes(value)
}

function canAccessStoredPrediction(
  actor: AnalyticsActor,
  ids: { hospitalIds: string[]; bankIds: string[] },
  scope: string,
  scopeRef: string | null,
): boolean {
  if (isAdmin(actor)) return true
  if (!scopeRef) return false
  if (scope === 'HOSPITAL') return ids.hospitalIds.includes(scopeRef)
  if (scope === 'BLOOD_BANK') return ids.bankIds.includes(scopeRef)
  return false
}

function predictionRowToDto(
  row: {
    id: string
    scope: string
    scopeRef: string | null
    bloodGroup: string | null
    componentId: number | null
    horizonDays: number
    predictedUnits: unknown
    shortageRisk: unknown
    confidence: unknown
    dataSource: string
    modelVersion: string
    features: unknown
    generatedForDate: Date
    createdAt: Date
  },
  features: SnapshotFeatures,
  now: Date,
) {
  const ageHours = round(Math.max(0, (now.getTime() - new Date(row.createdAt).getTime()) / 3_600_000), 2)
  const stale = ageHours > STALE_AFTER_HOURS
  return {
    id: row.id,
    forecastType: features.forecastType,
    metric: features.metric,
    scope: row.scope,
    scopeRef: row.scopeRef,
    facility: {
      kind: features.facilityKind,
      id: features.facilityId,
      name: features.facilityName,
    },
    component: features.component,
    bloodGroup: row.bloodGroup ?? features.bloodGroup,
    horizonDays: row.horizonDays,
    predictedUnits: features.predictedUnits,
    predictedRequests: features.predictedRequests ?? null,
    shortageRisk: row.shortageRisk === null ? null : Number(row.shortageRisk),
    confidence: row.confidence === null ? null : Number(row.confidence),
    confidenceLevel: features.confidenceLevel,
    trendDirection: features.trendDirection,
    urgency: features.urgency,
    dataStatus: features.dataStatus,
    dataSource: row.dataSource,
    modelVersion: row.modelVersion,
    generatedForDate: utcDayKey(new Date(row.generatedForDate)),
    createdAt: new Date(row.createdAt).toISOString(),
    generatedAt: features.generatedAt,
    algorithm: features.algorithm,
    algorithmLabel: features.algorithmLabel,
    signals: features.signals,
    limitations: features.limitations,
    historyPoints: features.historyPoints,
    forecastPoints: features.forecastPoints,
    zeroDemand: features.zeroDemand,
    stale,
    ageHours,
    staleWarning: stale
      ? `This recorded forecast is ${ageHours} hours old and is marked stale. It is historical advisory output, not current guidance.`
      : null,
    validationStatus: 'UNVALIDATED' as const,
    advisoryOnly: true as const,
    automaticAction: 'NONE' as const,
    humanApprovalRequired: true as const,
  }
}

export async function getForecastDetail(client: PrismaClient, actor: AnalyticsActor, id: string, nowInput?: Date) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const row = await client.prediction.findUnique({
    where: { id },
    select: {
      id: true,
      scope: true,
      scopeRef: true,
      bloodGroup: true,
      componentId: true,
      horizonDays: true,
      predictedUnits: true,
      shortageRisk: true,
      confidence: true,
      dataSource: true,
      modelVersion: true,
      features: true,
      generatedForDate: true,
      createdAt: true,
    },
  })
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Forecast not found.')
  const ids = isAdmin(actor) ? { hospitalIds: [], bankIds: [] } : await activeLinks(client, actor.userId)
  if (!canAccessStoredPrediction(actor, ids, row.scope, row.scopeRef)) {
    throw new AppError(404, 'NOT_FOUND', 'Forecast not found.')
  }
  if (!isPredictionScope(row.scope)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Stored forecast data is invalid or incomplete.')
  }
  const features = validateStoredFeatures(row.features)
  const predictedUnits = row.predictedUnits === null ? null : Number(row.predictedUnits)
  const confidence = row.confidence === null ? null : Number(row.confidence)
  const validRow =
    features !== null &&
    row.modelVersion === ANALYTICS_MODEL_VERSION &&
    ['HISTORICAL', 'REAL', 'SYNTHETIC'].includes(row.dataSource) &&
    row.horizonDays === features.horizonDays &&
    (predictedUnits === null || (Number.isFinite(predictedUnits) && predictedUnits >= 0)) &&
    (confidence === null || (Number.isFinite(confidence) && confidence >= 0 && confidence <= 1))
  if (!validRow || !features) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Stored forecast data is invalid or incomplete.')
  }
  return {
    forecast: predictionRowToDto(
      {
        ...row,
        generatedForDate: new Date(row.generatedForDate),
        createdAt: new Date(row.createdAt),
      },
      features,
      now,
    ),
    explanation: {
      summary: `${features.forecastType.replaceAll('_', ' ').toLowerCase()} forecast for ${features.facilityName} with a ${row.horizonDays}-day horizon.`,
      signals: features.signals,
      limitations: features.limitations,
      metric: features.metric,
      confidenceLevel: features.confidenceLevel,
      validationStatus: 'UNVALIDATED',
    },
  }
}

export async function listForecastHistory(
  client: PrismaClient,
  actor: AnalyticsActor,
  query: AnalyticsHistoryQuery = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const limit = query.limit ?? 20
  const ids = isAdmin(actor) ? { hospitalIds: [], bankIds: [] } : await activeLinks(client, actor.userId)
  const scopeFilter: Prisma.PredictionWhereInput | undefined = isAdmin(actor)
    ? undefined
    : {
        OR: [
          ...(ids.hospitalIds.length > 0
            ? [{ scope: 'HOSPITAL' as PredictionScope, scopeRef: { in: ids.hospitalIds } }]
            : []),
          ...(ids.bankIds.length > 0
            ? [{ scope: 'BLOOD_BANK' as PredictionScope, scopeRef: { in: ids.bankIds } }]
            : []),
        ],
      }

  const rows = await client.prediction.findMany({
    where: scopeFilter,
    select: {
      id: true,
      scope: true,
      scopeRef: true,
      bloodGroup: true,
      componentId: true,
      horizonDays: true,
      predictedUnits: true,
      shortageRisk: true,
      confidence: true,
      dataSource: true,
      modelVersion: true,
      features: true,
      generatedForDate: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  })

  const seen = new Set<string>()
  const items: Array<ReturnType<typeof predictionRowToDto>> = []
  let skippedInvalid = 0
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    if (!canAccessStoredPrediction(actor, ids, row.scope, row.scopeRef)) continue
    const features = validateStoredFeatures(row.features)
    if (!features || row.modelVersion !== ANALYTICS_MODEL_VERSION || !isPredictionScope(row.scope)) {
      skippedInvalid += 1
      continue
    }
    if (query.forecastType && features.forecastType !== query.forecastType) continue
    const predictedUnits = row.predictedUnits === null ? null : Number(row.predictedUnits)
    const confidence = row.confidence === null ? null : Number(row.confidence)
    if (
      row.horizonDays !== features.horizonDays ||
      (predictedUnits !== null && (!Number.isFinite(predictedUnits) || predictedUnits < 0)) ||
      (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1))
    ) {
      skippedInvalid += 1
      continue
    }
    items.push(
      predictionRowToDto(
        {
          ...row,
          generatedForDate: new Date(row.generatedForDate),
          createdAt: new Date(row.createdAt),
        },
        features,
        now,
      ),
    )
    if (items.length >= limit) break
  }
  return {
    generatedAt: now.toISOString(),
    items,
    count: items.length,
    limit,
    skippedInvalidCount: skippedInvalid,
    staleCount: items.filter(item => item.stale).length,
    validationStatus: 'UNVALIDATED' as const,
    advisoryOnly: true as const,
  }
}

interface SnapshotDraft {
  facilityKind: 'HOSPITAL' | 'BLOOD_BANK' | 'NETWORK'
  facilityId: string | null
  facilityName: string
  scope: PredictionScope
  scopeRef: string | null
  predictedUnits: number | null
  shortageRisk: number | null
  confidence: number | null
  confidenceLevel: string
  trendDirection: string | null
  dataStatus: string
  insufficientData: boolean
  zeroDemand: boolean
  predictedRequests: number | null
  urgency: UrgencyLevel | null
  signals: string[]
  forecastPoints: Array<{ date: string; value: number }>
  historyPoints: HistoryPoint[]
  component: string | null
  bloodGroup: string | null
}

async function buildSnapshotDraft(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsSnapshotInput,
  now: Date,
): Promise<SnapshotDraft> {
  if (input.forecastType === 'BLOOD_DEMAND') {
    const forecast = await getBloodDemandForecast(client, actor, input, now)
    if (!forecast.summary.sufficient || forecast.summary.predictedUnits === null) {
      throw new AppError(409, 'CONFLICT', 'Not enough historical data to record this forecast snapshot.')
    }
    const warning = forecast.summary.warnings[0]
    const focusItem = (warning ? forecast.items.find(item => item.component === warning.component) : forecast.items[0]) ?? forecast.items[0]
    const risks = forecast.items.map(item => item.shortageRisk).filter((value): value is number => typeof value === 'number')
    return {
      facilityKind: forecast.facility.kind,
      facilityId: forecast.facility.id,
      facilityName: forecast.facility.name,
      scope: forecast.facility.kind,
      scopeRef: forecast.facility.id,
      predictedUnits: forecast.summary.predictedUnits,
      shortageRisk: risks.length > 0 ? Math.max(...risks) : null,
      confidence: forecast.confidence,
      confidenceLevel: forecast.confidenceLevel,
      trendDirection: focusItem?.trendDirection ?? null,
      dataStatus: 'SUFFICIENT',
      insufficientData: false,
      zeroDemand: forecast.items.every(item => item.zeroDemand),
      predictedRequests: null,
      urgency: forecast.summary.highestUrgency,
      signals: (focusItem?.signals ?? []).slice(0, 6),
      forecastPoints: focusItem?.forecast ?? [],
      historyPoints: focusItem?.history ?? [],
      component: input.component ?? null,
      bloodGroup: input.bloodGroup ?? null,
    }
  }
  if (input.forecastType === 'INVENTORY_DEPLETION') {
    const forecast = await getInventoryForecast(client, actor, input, now)
    if (forecast.missingInventoryData || !forecast.sufficient) {
      throw new AppError(409, 'CONFLICT', 'Not enough inventory or usage history to record this forecast snapshot.')
    }
    const focusItem = forecast.items.find(item => item.urgency !== 'LOW') ?? forecast.items[0]
    const projectedRemaining = forecast.items.reduce((sum, item) => sum + (item.projectedRemainingUnits ?? 0), 0)
    const risks = forecast.items.map(item => item.depletionRisk).filter((value): value is number => typeof value === 'number')
    return {
      facilityKind: forecast.facility.kind,
      facilityId: forecast.facility.id,
      facilityName: forecast.facility.name,
      scope: forecast.facility.kind,
      scopeRef: forecast.facility.id,
      predictedUnits: round(projectedRemaining, 2),
      shortageRisk: risks.length > 0 ? Math.max(...risks) : null,
      confidence: forecast.confidence,
      confidenceLevel: focusItem?.confidenceLevel ?? 'LOW',
      trendDirection: null,
      dataStatus: 'SUFFICIENT',
      insufficientData: false,
      zeroDemand: false,
      predictedRequests: null,
      urgency: forecast.summary.highestUrgency,
      signals: (focusItem?.signals ?? forecast.recommendations).slice(0, 6),
      forecastPoints: [],
      historyPoints: focusItem?.history ?? [],
      component: input.component ?? null,
      bloodGroup: input.bloodGroup ?? null,
    }
  }
  if (input.forecastType === 'HOSPITAL_DEMAND') {
    const forecast = await getHospitalDemandForecast(client, actor, input, now)
    if (!forecast.sufficient || forecast.predictedUnits === null) {
      throw new AppError(409, 'CONFLICT', 'Not enough historical data to record this forecast snapshot.')
    }
    return {
      facilityKind: forecast.facility.kind,
      facilityId: forecast.facility.id,
      facilityName: forecast.facility.name,
      scope: forecast.facility.kind,
      scopeRef: forecast.facility.id,
      predictedUnits: forecast.predictedUnits,
      shortageRisk: forecast.shortageRisk,
      confidence: forecast.confidence,
      confidenceLevel: forecast.confidenceLevel,
      trendDirection: forecast.trendDirection,
      dataStatus: 'SUFFICIENT',
      insufficientData: false,
      zeroDemand: forecast.zeroDemand,
      predictedRequests: forecast.predictedRequests,
      urgency: forecast.urgency,
      signals: forecast.signals.slice(0, 6),
      forecastPoints: forecast.forecast,
      historyPoints: forecast.history,
      component: null,
      bloodGroup: null,
    }
  }
  if (input.forecastType === 'EMERGENCY_DEMAND') {
    const forecast = await getEmergencyDemandTrend(client, actor, input, now)
    if (!forecast.sufficient || forecast.predictedRequests === null) {
      throw new AppError(409, 'CONFLICT', 'Not enough historical data to record this forecast snapshot.')
    }
    const scopeFacility = forecast.scope.facility
    let facilityKind: SnapshotDraft['facilityKind'] = scopeFacility ? (scopeFacility.kind as 'HOSPITAL' | 'BLOOD_BANK') : 'NETWORK'
    let facilityId: string | null = scopeFacility?.id ?? null
    let facilityName = scopeFacility?.name ?? forecast.scope.label
    let scope: PredictionScope = facilityKind === 'NETWORK' ? 'STATE' : facilityKind
    let scopeRef: string | null = scopeFacility?.id ?? 'NETWORK'
    if (!scopeFacility && !isAdmin(actor)) {
      // Scoped users can only reopen predictions stored under one of their own facility scopes.
      const links = await activeLinks(client, actor.userId)
      const linkedId = links.hospitalIds[0] ?? links.bankIds[0] ?? null
      if (linkedId) {
        facilityKind = links.hospitalIds.length > 0 ? 'HOSPITAL' : 'BLOOD_BANK'
        facilityId = linkedId
        scope = facilityKind
        scopeRef = linkedId
        const facilities = await availableFacilitiesFor(client, actor)
        facilityName = facilities.find(item => item.id === linkedId)?.name ?? forecast.scope.label
      }
    }
    return {
      facilityKind,
      facilityId,
      facilityName,
      scope,
      scopeRef,
      predictedUnits: forecast.predictedRequests,
      shortageRisk: forecast.warningLevel === 'UNUSUAL_INCREASE' ? 0.8 : forecast.warningLevel === 'ELEVATED' ? 0.55 : 0.15,
      confidence: forecast.confidence,
      confidenceLevel: forecast.confidenceLevel,
      trendDirection: forecast.trendDirection,
      dataStatus: 'SUFFICIENT',
      insufficientData: false,
      zeroDemand: forecast.zeroDemand,
      predictedRequests: forecast.predictedRequests,
      urgency: forecast.warningLevel === 'UNUSUAL_INCREASE' ? 'URGENT' : forecast.warningLevel === 'ELEVATED' ? 'HIGH' : 'LOW',
      signals: forecast.signals.slice(0, 6),
      forecastPoints: forecast.forecast,
      historyPoints: forecast.history,
      component: null,
      bloodGroup: null,
    }
  }
  const donor = await getDonorAvailabilityTrend(client, actor, input, now)
  if (!donor.sufficient || donor.expectedAcceptedResponses === null) {
    throw new AppError(409, 'CONFLICT', 'Not enough aggregate donor response history to record this forecast snapshot.')
  }
  const facilityKind: SnapshotDraft['facilityKind'] =
    donor.scope.kind === 'FACILITY' && donor.scope.facilityIds.length > 0
      ? 'HOSPITAL'
      : donor.scope.kind === 'FACILITY' && donor.scope.bankIds.length > 0
        ? 'BLOOD_BANK'
        : 'NETWORK'
  const facilityId = facilityKind === 'HOSPITAL' ? donor.scope.facilityIds[0]! : facilityKind === 'BLOOD_BANK' ? donor.scope.bankIds[0]! : null
  const facilities = facilityId ? await availableFacilitiesFor(client, actor) : []
  const facilityName = facilityId ? facilities.find(item => item.id === facilityId)?.name ?? donor.scope.label : donor.scope.label
  return {
    facilityKind,
    facilityId,
    facilityName,
    scope: facilityKind === 'NETWORK' ? 'STATE' : facilityKind,
    scopeRef: facilityId ?? 'NETWORK',
    predictedUnits: donor.expectedAcceptedResponses,
    shortageRisk: donor.potentialSupplyGap ? 0.6 : 0.15,
    confidence: donor.confidence,
    confidenceLevel: donor.confidenceLevel,
    trendDirection: donor.trendDirection,
    dataStatus: 'SUFFICIENT',
    insufficientData: false,
    zeroDemand: donor.zeroDemand,
    predictedRequests: null,
    urgency: donor.potentialSupplyGap ? 'MEDIUM' : 'LOW',
    signals: donor.signals.slice(0, 6),
    forecastPoints: donor.responseForecast,
    historyPoints: donor.responseHistory,
    component: null,
    bloodGroup: null,
  }
}

export async function createForecastSnapshot(
  client: PrismaClient,
  actor: AnalyticsActor,
  input: AnalyticsSnapshotInput,
  meta: Partial<RequestMeta> = {},
  nowInput?: Date,
) {
  assertAnalyticsPermission(actor)
  const now = nowOr(nowInput)
  const horizonDays = input.horizonDays ?? DEFAULT_HORIZON_DAYS
  const draft = await buildSnapshotDraft(client, actor, { ...input, horizonDays }, now)
  const components = await loadComponents(client)
  const component = input.component ? components.find(item => item.code === input.component) : undefined
  const generatedForDate = startOfUtcDay(now)
  const features: SnapshotFeatures = {
    forecastType: input.forecastType,
    metric:
      input.forecastType === 'INVENTORY_DEPLETION'
        ? 'projected_usable_units'
        : input.forecastType === 'DONOR_AVAILABILITY'
          ? 'expected_accepted_responses'
          : input.forecastType === 'EMERGENCY_DEMAND'
            ? 'requests'
            : 'requested_blood_units',
    algorithm: ANALYTICS_ALGORITHM,
    algorithmLabel: ANALYTICS_MODEL_LABEL,
    forecastVersion: ANALYTICS_MODEL_VERSION,
    generatedAt: now.toISOString(),
    horizonDays,
    facilityKind: draft.facilityKind,
    facilityId: draft.facilityId,
    facilityName: draft.facilityName,
    component: draft.component,
    bloodGroup: draft.bloodGroup,
    confidence: draft.confidence,
    confidenceLevel: draft.confidenceLevel,
    trendDirection: draft.trendDirection,
    dataStatus: draft.dataStatus,
    insufficientData: draft.insufficientData,
    zeroDemand: draft.zeroDemand,
    predictedUnits: draft.predictedUnits,
    ...(draft.predictedRequests !== null ? { predictedRequests: draft.predictedRequests } : {}),
    shortageRisk: draft.shortageRisk,
    urgency: draft.urgency,
    signals: draft.signals,
    limitations: ANALYTICS_LIMITATIONS,
    forecastPoints: draft.forecastPoints,
    historyPoints: draft.historyPoints,
    advisoryOnly: true,
    automaticAction: 'NONE',
    validationStatus: 'UNVALIDATED',
  }
  const data: Prisma.PredictionUncheckedCreateInput = {
    scope: draft.scope,
    scopeRef: draft.scopeRef,
    bloodGroup: (draft.bloodGroup as BloodGroup | null) ?? null,
    componentId: component?.id ?? null,
    horizonDays,
    predictedUnits: draft.predictedUnits ?? 0,
    shortageRisk: draft.shortageRisk,
    confidence: draft.confidence,
    dataSource: 'HISTORICAL',
    modelVersion: ANALYTICS_MODEL_VERSION,
    features: features as unknown as Prisma.InputJsonValue,
    generatedForDate,
  }
  const saved = await client.prediction.create({
    data,
    select: {
      id: true,
      scope: true,
      scopeRef: true,
      bloodGroup: true,
      componentId: true,
      horizonDays: true,
      predictedUnits: true,
      shortageRisk: true,
      confidence: true,
      dataSource: true,
      modelVersion: true,
      features: true,
      generatedForDate: true,
      createdAt: true,
    },
  })
  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actor.roles[0] ?? null,
    action: 'FORECAST_SNAPSHOT_CREATED',
    entityType: 'Prediction',
    entityId: saved.id,
    ipHash: meta.ipHash ?? null,
    userAgent: meta.userAgent ?? null,
    traceId: meta.traceId ?? null,
    metadata: {
      forecastType: input.forecastType,
      scope: draft.scope,
      scopeRef: draft.scopeRef,
      horizonDays,
      modelVersion: ANALYTICS_MODEL_VERSION,
      dataSource: 'HISTORICAL',
      validationStatus: 'UNVALIDATED',
      advisoryOnly: true,
      automaticAction: 'NONE',
    },
  })
  return getForecastDetail(client, actor, saved.id, now)
}
