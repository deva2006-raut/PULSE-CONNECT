// Pure, deterministic forecasting calculations.
// No database access, no AI provider, no randomness and no wall-clock reads in this file.

import {
  HISTORY_WINDOW_DAYS,
  MAX_FORECAST_CONFIDENCE,
  MIN_HISTORY_DAYS,
  RECENT_WINDOW_DAYS,
  type ConfidenceLevel,
  type UrgencyLevel,
} from './constants.ts'

export const MS_PER_DAY = 24 * 60 * 60 * 1000

export interface HistoryPoint {
  date: string
  value: number
}

export interface ForecastPoint {
  date: string
  value: number
}

export interface SeriesRow {
  date: Date
  value: number
}

export interface ForecastSeriesBreakdown {
  coverage: number
  volume: number
  stability: number
}

export interface ForecastSeriesResult {
  sufficient: boolean
  dataStatus: 'SUFFICIENT' | 'INSUFFICIENT_DATA'
  observedDays: number
  requiredHistoryDays: number
  historyDays: number
  horizonDays: number
  history: HistoryPoint[]
  forecast: ForecastPoint[]
  /** Null when the history is insufficient. Never a fabricated zero. */
  predictedUnits: number | null
  dailyForecast: number | null
  recentDailyAverage: number
  previousDailyAverage: number
  trendPercent: number | null
  trendDirection: 'INCREASING' | 'DECREASING' | 'STABLE' | 'INSUFFICIENT_DATA'
  zeroDemand: boolean
  confidence: number
  confidenceLevel: ConfidenceLevel
  confidenceBreakdown: ForecastSeriesBreakdown
}

export interface StockShortageResult {
  risk: number | null
  confidence: number
  status: 'INSUFFICIENT_DATA' | 'NO_STOCK_DATA' | 'NO_SHORTAGE_SIGNAL' | 'SHORTAGE_POSSIBLE'
  projectedShortfall: number
  daysOfSupply: number | null
  urgency: UrgencyLevel
  reasons: string[]
}

export interface DepletionPlanResult {
  status:
    | 'INSUFFICIENT_DATA'
    | 'MISSING_INVENTORY_DATA'
    | 'ZERO_USAGE_HISTORY'
    | 'NO_DEPLETION_SIGNAL'
    | 'DEPLETION_POSSIBLE'
    | 'STOCKOUT_RISK'
  sufficient: boolean
  projectedRemaining: number | null
  daysUntilDepletion: number | null
  depletionRisk: number | null
  urgency: UrgencyLevel
  recommendedReviewUnits: number | null
  reason: string
}

export interface EmergencyTrendResult {
  warningLevel: 'INSUFFICIENT_DATA' | 'STABLE' | 'DECREASING' | 'ELEVATED' | 'UNUSUAL_INCREASE'
  earlyWarning: boolean
  percentChange: number | null
  reasons: string[]
}

export interface DonorAvailabilityResult {
  dataStatus: 'SUFFICIENT' | 'INSUFFICIENT_DATA'
  trend: 'INCREASING' | 'DECREASING' | 'STABLE' | 'NO_ACTIVITY' | 'INSUFFICIENT_DATA'
  acceptanceRate: number | null
  predictedResponses: number | null
  expectedAcceptedResponses: number | null
  expectedCompletedDonationUnits: number | null
  potentialSupplyGap: boolean | null
  reasons: string[]
}

export function round(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY)
}

/** Complete UTC history window ending before today (28 days by default). */
export function historyWindow(now: Date, days: number = HISTORY_WINDOW_DAYS): { start: Date; endExclusive: Date; dates: string[] } {
  const endExclusive = startOfUtcDay(now)
  const start = addUtcDays(endExclusive, -days)
  const dates: string[] = []
  for (let index = 0; index < days; index += 1) dates.push(utcDayKey(addUtcDays(start, index)))
  return { start, endExclusive, dates }
}

/** Forecast dates start today (UTC) and cover the horizon with no overlap with history. */
export function forecastDates(now: Date, horizonDays: number): string[] {
  const today = startOfUtcDay(now)
  const dates: string[] = []
  for (let index = 0; index < horizonDays; index += 1) dates.push(utcDayKey(addUtcDays(today, index)))
  return dates
}

/** Number of complete days of history available for a facility, capped to the window. */
export function observedDaysSince(createdAt: Date, now: Date, windowDays: number = HISTORY_WINDOW_DAYS): number {
  const ageDays = Math.floor((now.getTime() - createdAt.getTime()) / MS_PER_DAY)
  if (!Number.isFinite(ageDays) || ageDays <= 0) return 0
  return clamp(ageDays, 0, windowDays)
}

/** Build a dense daily series with explicit zeroes for days without rows. */
export function buildDailySeries(rows: SeriesRow[], dates: string[]): HistoryPoint[] {
  const totals = new Map<string, number>()
  for (const date of dates) totals.set(date, 0)
  for (const row of rows) {
    const key = utcDayKey(row.date)
    if (totals.has(key)) totals.set(key, (totals.get(key) ?? 0) + row.value)
  }
  return dates.map(date => ({ date, value: round(totals.get(date) ?? 0, 2) }))
}

function average(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function standardDeviation(values: number[], mean: number): number {
  if (values.length === 0) return 0
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return Math.sqrt(variance)
}

export function confidenceLevelFor(confidence: number, sufficient = true): ConfidenceLevel {
  if (!sufficient) return 'NONE'
  if (confidence >= 0.65) return 'HIGH'
  if (confidence >= 0.35) return 'MODERATE'
  return 'LOW'
}

export interface ForecastSeriesInput {
  history: HistoryPoint[]
  horizonDays: number
  observedDays: number
  totalEvents: number
  now: Date
}

/**
 * Damped recent moving-average baseline:
 * daily forecast = recent 7-day daily average + 0.5 * (recent avg - previous 7-day avg),
 * bounded to +/-50% of the recent average. Totals are the daily value times horizon days.
 */
export function forecastSeries(input: ForecastSeriesInput): ForecastSeriesResult {
  const history = input.history.map(point => ({ date: point.date, value: round(point.value, 2) }))
  const observed = clamp(Math.floor(input.observedDays), 0, HISTORY_WINDOW_DAYS)
  const sufficient = observed >= MIN_HISTORY_DAYS
  const values = history.map(point => point.value)
  const recent = values.slice(-RECENT_WINDOW_DAYS)
  const previous = values.slice(-RECENT_WINDOW_DAYS * 2, -RECENT_WINDOW_DAYS)
  const recentAvg = average(recent)
  const previousAvg = average(previous)
  const mean = average(values)
  const totalEvents = Math.max(0, input.totalEvents)

  const coverage = sufficient ? clamp(observed / MIN_HISTORY_DAYS, 0, 1) : 0
  const volume = clamp(totalEvents / 12, 0, 1)
  const stability = mean <= 0 ? 1 : clamp(1 - standardDeviation(values, mean) / mean, 0, 1)
  let confidence = 0
  let confidenceBreakdown: ForecastSeriesBreakdown = { coverage: 0, volume: 0, stability: 0 }
  if (sufficient) {
    const raw = 0.35 * coverage + 0.35 * volume + 0.3 * stability
    // Zero-demand data gets a moderate ceiling because future demand can return.
    confidence = totalEvents === 0 ? Math.min(raw, 0.5) : raw
    confidence = round(clamp(confidence, 0, MAX_FORECAST_CONFIDENCE), 2)
    confidenceBreakdown = {
      coverage: round(coverage, 2),
      volume: round(volume, 2),
      stability: round(stability, 2),
    }
  }

  const percentChange =
    previousAvg > 0 ? round((recentAvg - previousAvg) / previousAvg, 4) : recentAvg > 0 ? 1 : 0
  let trendDirection: ForecastSeriesResult['trendDirection'] = 'INSUFFICIENT_DATA'
  if (sufficient) {
    if (percentChange >= 0.15 && recentAvg - previousAvg >= 0.1) trendDirection = 'INCREASING'
    else if (percentChange <= -0.15 && previousAvg - recentAvg >= 0.1) trendDirection = 'DECREASING'
    else trendDirection = 'STABLE'
  }

  if (!sufficient) {
    return {
      sufficient: false,
      dataStatus: 'INSUFFICIENT_DATA',
      observedDays: observed,
      requiredHistoryDays: MIN_HISTORY_DAYS,
      historyDays: history.length,
      horizonDays: input.horizonDays,
      history,
      forecast: [],
      predictedUnits: null,
      dailyForecast: null,
      recentDailyAverage: round(recentAvg, 2),
      previousDailyAverage: round(previousAvg, 2),
      trendPercent: null,
      trendDirection: 'INSUFFICIENT_DATA',
      zeroDemand: false,
      confidence: 0,
      confidenceLevel: 'NONE',
      confidenceBreakdown,
    }
  }

  const zeroDemand = totalEvents === 0
  const rawTrend = (recentAvg - previousAvg) * 0.5
  const boundedTrend = clamp(rawTrend, -recentAvg * 0.5, recentAvg * 0.5)
  const dailyForecast = zeroDemand ? 0 : clamp(recentAvg + boundedTrend, 0, Number.MAX_SAFE_INTEGER)
  const predictedUnits = round(dailyForecast * input.horizonDays, 2)
  const dates = forecastDates(input.now, input.horizonDays)
  const forecast: ForecastPoint[] = dates.map(date => ({ date, value: round(dailyForecast, 3) }))

  return {
    sufficient: true,
    dataStatus: 'SUFFICIENT',
    observedDays: observed,
    requiredHistoryDays: MIN_HISTORY_DAYS,
    historyDays: history.length,
    horizonDays: input.horizonDays,
    history,
    forecast,
    predictedUnits,
    dailyForecast: round(dailyForecast, 3),
    recentDailyAverage: round(recentAvg, 2),
    previousDailyAverage: round(previousAvg, 2),
    trendPercent: percentChange,
    trendDirection,
    zeroDemand,
    confidence,
    confidenceLevel: confidenceLevelFor(confidence, true),
    confidenceBreakdown,
  }
}

export function describeSeriesSignals(series: ForecastSeriesResult): string[] {
  const signals: string[] = []
  if (!series.sufficient) {
    signals.push(
      `Only ${series.observedDays} complete day(s) of history are available; ${series.requiredHistoryDays} are required. No forecast was made.`,
    )
    return signals
  }
  if (series.zeroDemand) {
    signals.push('No historical demand or usage was recorded in the last 28 complete days. Forecast is zero with low-to-moderate confidence.')
  } else {
    signals.push(
      `Recent 7-day daily average was ${series.recentDailyAverage} versus ${series.previousDailyAverage} in the prior 7 days (${series.trendDirection.toLowerCase()}).`,
    )
  }
  signals.push(
    `Forecast uses the ${series.horizonDays}-day horizon and ${series.historyDays} complete history days. Confidence ${series.confidence.toFixed(2)} (${series.confidenceLevel}).`,
  )
  signals.push('Forecast is an unvalidated advisory statistical estimate, not a guarantee of demand or availability.')
  return signals
}

export interface StockShortageInput {
  usableUnits: number | null
  stockDataAvailable: boolean
  horizonDays: number
  series: Pick<ForecastSeriesResult, 'sufficient' | 'predictedUnits' | 'confidence' | 'horizonDays'>
}

/** Shortage risk for a blood bank stock position against a forecast horizon. Risk is a heuristic 0..1, not a probability. */
export function assessStockShortage(input: StockShortageInput): StockShortageResult {
  const { series } = input
  if (!series.sufficient || series.predictedUnits === null) {
    return {
      risk: null,
      confidence: 0,
      status: 'INSUFFICIENT_DATA',
      projectedShortfall: 0,
      daysOfSupply: null,
      urgency: 'UNKNOWN',
      reasons: ['Insufficient history: shortage risk was not estimated.'],
    }
  }
  if (!input.stockDataAvailable || input.usableUnits === null) {
    return {
      risk: null,
      confidence: series.confidence,
      status: 'NO_STOCK_DATA',
      projectedShortfall: 0,
      daysOfSupply: null,
      urgency: 'UNKNOWN',
      reasons: ['No usable inventory record is available: shortage risk was not estimated.'],
    }
  }
  const usable = Math.max(0, input.usableUnits)
  const predicted = Math.max(0, series.predictedUnits)
  const horizon = Math.max(1, input.horizonDays)
  const projectedShortfall = round(Math.max(0, predicted - usable), 2)
  const daysOfSupply = predicted > 0 ? round(usable / (predicted / horizon), 2) : null

  if (predicted <= 0) {
    return {
      risk: 0,
      confidence: series.confidence,
      status: 'NO_SHORTAGE_SIGNAL',
      projectedShortfall: 0,
      daysOfSupply: null,
      urgency: 'LOW',
      reasons: ['Forecast demand is zero over this horizon, so no demand-driven shortage signal is raised.'],
    }
  }

  let risk: number
  if (usable === 0) {
    risk = 0.95
  } else if (usable < predicted) {
    risk = 0.55 + 0.4 * (projectedShortfall / Math.max(1, predicted))
  } else {
    risk = 0.1 * (1 - usable / predicted)
  }
  risk = round(clamp(risk, 0, 0.95), 4)

  let urgency: UrgencyLevel = 'LOW'
  if (projectedShortfall > 0) {
    if (risk >= 0.75 || usable === 0) urgency = 'URGENT'
    else if (risk >= 0.5) urgency = 'HIGH'
    else if (risk >= 0.25) urgency = 'MEDIUM'
  }
  const reasons: string[] = []
  reasons.push(
    `Projected demand is ${predicted} unit(s) over ${horizon} day(s); usable recorded stock is ${usable} unit(s).`,
  )
  if (projectedShortfall > 0) {
    reasons.push(`Possible shortfall of ${projectedShortfall} unit(s) over the horizon. This is advisory; no stock action was taken.`)
  } else {
    reasons.push('Recorded usable stock covers the advisory forecast horizon. This is not a guarantee of availability.')
  }
  if (series.confidence < 0.35) reasons.push('Confidence is low; check the data coverage before acting.')

  return {
    risk,
    confidence: series.confidence,
    status: risk >= 0.35 && projectedShortfall > 0 ? 'SHORTAGE_POSSIBLE' : 'NO_SHORTAGE_SIGNAL',
    projectedShortfall,
    daysOfSupply,
    urgency,
    reasons,
  }
}

export interface HospitalShortageInput {
  series: Pick<ForecastSeriesResult, 'sufficient' | 'predictedUnits' | 'confidence'>
  historicalDemandUnits: number
  historicalUnmetUnits: number
  trendIncreasing?: boolean
}

/**
 * Hospital staff cannot see private blood bank stock. This signal uses only the hospital's
 * own historical unmet demand and the forecast trend.
 */
export function assessHospitalShortage(input: HospitalShortageInput): StockShortageResult {
  const { series } = input
  if (!series.sufficient || series.predictedUnits === null) {
    return {
      risk: null,
      confidence: 0,
      status: 'INSUFFICIENT_DATA',
      projectedShortfall: 0,
      daysOfSupply: null,
      urgency: 'UNKNOWN',
      reasons: ['Insufficient history: hospital shortage risk was not estimated.'],
    }
  }
  const predicted = Math.max(0, series.predictedUnits)
  const total = Math.max(0, input.historicalDemandUnits)
  const unmetRatio = total > 0 ? clamp(input.historicalUnmetUnits / total, 0, 1) : 0
  if (predicted <= 0) {
    return {
      risk: 0,
      confidence: series.confidence,
      status: 'NO_SHORTAGE_SIGNAL',
      projectedShortfall: 0,
      daysOfSupply: null,
      urgency: 'LOW',
      reasons: ['Forecast demand is zero over this horizon, so no shortage signal is raised.'],
    }
  }
  const risk = round(clamp(0.15 + 0.6 * unmetRatio + (input.trendIncreasing ? 0.1 : 0), 0, 0.95), 4)
  let urgency: UrgencyLevel = 'LOW'
  if (risk >= 0.75) urgency = 'URGENT'
  else if (risk >= 0.5) urgency = 'HIGH'
  else if (risk >= 0.25) urgency = 'MEDIUM'
  const reasons = [
    `Hospital records show ${round(unmetRatio * 100, 1)}% unmet units across ${total} requested unit(s) in the 28-day window.`,
    'Hospital staff cannot see blood bank stock here. Confirm availability and eligibility with qualified staff; this is not a guarantee.',
  ]
  if (series.confidence < 0.35) reasons.push('Confidence is low; treat this signal as weak.')
  return {
    risk,
    confidence: series.confidence,
    status: risk >= 0.35 ? 'SHORTAGE_POSSIBLE' : 'NO_SHORTAGE_SIGNAL',
    projectedShortfall: round(predicted, 2),
    daysOfSupply: null,
    urgency,
    reasons,
  }
}

export interface DepletionPlanInput {
  usableUnits: number
  stockDataAvailable: boolean
  usageSeries: Pick<ForecastSeriesResult, 'sufficient' | 'predictedUnits' | 'dailyForecast' | 'confidence' | 'zeroDemand'>
  horizonDays: number
  totalUsageEvents: number
}

/** Inventory depletion plan is advisory only. It never reserves, discards or transfers stock. */
export function planReplenishment(input: DepletionPlanInput): DepletionPlanResult {
  if (!input.stockDataAvailable) {
    return {
      status: 'MISSING_INVENTORY_DATA',
      sufficient: false,
      projectedRemaining: null,
      daysUntilDepletion: null,
      depletionRisk: null,
      urgency: 'UNKNOWN',
      recommendedReviewUnits: null,
      reason: 'No inventory units are recorded for this blood bank. Missing records are not replaced with invented data.',
    }
  }
  const usable = Math.max(0, input.usableUnits)
  if (!input.usageSeries.sufficient || input.usageSeries.predictedUnits === null || input.usageSeries.dailyForecast === null) {
    return {
      status: 'INSUFFICIENT_DATA',
      sufficient: false,
      projectedRemaining: null,
      daysUntilDepletion: null,
      depletionRisk: null,
      urgency: 'UNKNOWN',
      recommendedReviewUnits: null,
      reason: 'Insufficient history: depletion was not predicted.',
    }
  }

  const dailyBurn = Math.max(0, input.usageSeries.dailyForecast)
  const horizon = Math.max(1, input.horizonDays)

  if (input.totalUsageEvents === 0 || dailyBurn <= 0) {
    const emptyStock = usable === 0
    return {
      status: 'ZERO_USAGE_HISTORY',
      sufficient: true,
      projectedRemaining: usable,
      daysUntilDepletion: null,
      depletionRisk: emptyStock ? 0.25 : 0,
      urgency: emptyStock ? 'HIGH' : 'LOW',
      recommendedReviewUnits: 0,
      reason: emptyStock
        ? 'No usable stock is recorded and no usage history exists. Verify inventory records manually.'
        : 'No fulfilled usage was recorded in the last 28 complete days, so no depletion trend is forecast.',
    }
  }

  const projectedRemaining = round(Math.max(0, usable - dailyBurn * horizon), 2)
  const daysUntilDepletion = dailyBurn > 0 ? round(usable / dailyBurn, 2) : null
  const projectedUse = dailyBurn * horizon
  let depletionRisk: number
  let status: DepletionPlanResult['status']
  if (usable === 0 || projectedUse >= usable) {
    depletionRisk = clamp(0.65 + 0.3 * ((projectedUse - usable) / Math.max(1, usable)), 0.65, 0.95)
    status = usable === 0 ? 'STOCKOUT_RISK' : 'DEPLETION_POSSIBLE'
  } else {
    depletionRisk = clamp(0.5 * (1 - projectedRemaining / usable), 0.05, 0.5)
    status = 'NO_DEPLETION_SIGNAL'
  }
  depletionRisk = round(depletionRisk, 4)

  let urgency: UrgencyLevel = 'LOW'
  if (usable === 0 || daysUntilDepletion === null || daysUntilDepletion <= 2) urgency = 'URGENT'
  else if (daysUntilDepletion <= 5) urgency = 'HIGH'
  else if (daysUntilDepletion <= 10) urgency = 'MEDIUM'

  const recommendedReviewUnits = Math.max(0, Math.ceil(dailyBurn * horizon * 1.2 - usable))
  return {
    status,
    sufficient: true,
    projectedRemaining,
    daysUntilDepletion,
    depletionRisk,
    urgency,
    recommendedReviewUnits,
    reason:
      `Forecast fulfilled usage is ${round(dailyBurn, 2)} unit(s)/day. Recorded usable stock is ${usable} unit(s). ` +
      (daysUntilDepletion === null
        ? 'No depletion date is estimated.'
        : `Estimated days of supply: ${daysUntilDepletion}.`) +
      ' Safe stock review figures are advisory only; no purchase, reservation, discard or transfer is performed.',
  }
}

export function expiryUrgency(expiringWithin3: number, expiringWithin7: number): UrgencyLevel {
  if (expiringWithin3 > 0) return 'HIGH'
  if (expiringWithin7 > 0) return 'MEDIUM'
  return 'LOW'
}

export function urgencyRank(urgency: UrgencyLevel): number {
  switch (urgency) {
    case 'URGENT':
      return 4
    case 'HIGH':
      return 3
    case 'MEDIUM':
      return 2
    case 'LOW':
      return 1
    case 'UNKNOWN':
      return 5
    default:
      return 0
  }
}

export function maxUrgency(...levels: UrgencyLevel[]): UrgencyLevel {
  return levels.reduce<UrgencyLevel>((best, level) => (urgencyRank(level) > urgencyRank(best) ? level : best), 'LOW')
}

export interface EmergencyTrendInput {
  sufficient: boolean
  recent7: number
  previous7: number
}

/** Early-warning classifier for unusual SOS/request volume. Never changes request priority. */
export function classifyEmergencyTrend(input: EmergencyTrendInput): EmergencyTrendResult {
  if (!input.sufficient) {
    return {
      warningLevel: 'INSUFFICIENT_DATA',
      earlyWarning: false,
      percentChange: null,
      reasons: ['Insufficient history: unusual SOS activity was not assessed.'],
    }
  }
  const recent = Math.max(0, input.recent7)
  const previous = Math.max(0, input.previous7)
  const percentChange = previous > 0 ? round((recent - previous) / previous, 4) : recent > 0 ? 1 : 0
  if (recent > 0 && recent >= previous + Math.max(3, Math.ceil(previous * 0.5))) {
    return {
      warningLevel: 'UNUSUAL_INCREASE',
      earlyWarning: true,
      percentChange,
      reasons: [
        `Recent 7-day request volume (${recent}) is at least 50% higher and 3+ requests above the prior 7 days (${previous}).`,
        'Advisory early warning only. This does not classify an emergency or change request priority.',
      ],
    }
  }
  if (recent >= previous * 1.3 && recent - previous >= 2) {
    return {
      warningLevel: 'ELEVATED',
      earlyWarning: true,
      percentChange,
      reasons: [
        `Recent 7-day request volume (${recent}) is above the prior 7 days (${previous}).`,
        'Advisory early warning only. This does not classify an emergency or change request priority.',
      ],
    }
  }
  if (previous >= 3 && recent <= previous * 0.7) {
    return {
      warningLevel: 'DECREASING',
      earlyWarning: false,
      percentChange,
      reasons: [`Recent 7-day request volume (${recent}) is below the prior 7 days (${previous}).`],
    }
  }
  return {
    warningLevel: 'STABLE',
    earlyWarning: false,
    percentChange,
    reasons: [`Recent 7-day request volume (${recent}) is close to the prior 7 days (${previous}).`],
  }
}

export interface DonorAvailabilityInput {
  sufficient: boolean
  totalResponses: number
  acceptedResponses: number
  declinedResponses: number
  recent7Responses: number
  previous7Responses: number
  responseSeries: Pick<ForecastSeriesResult, 'predictedUnits' | 'trendDirection' | 'forecast'>
  donationSeries: Pick<ForecastSeriesResult, 'predictedUnits' | 'sufficient'>
}

/** Aggregate network-level donor response summary. No donor identifiers or clinical eligibility. */
export function assessDonorAvailability(input: DonorAvailabilityInput): DonorAvailabilityResult {
  if (!input.sufficient) {
    return {
      dataStatus: 'INSUFFICIENT_DATA',
      trend: 'INSUFFICIENT_DATA',
      acceptanceRate: null,
      predictedResponses: null,
      expectedAcceptedResponses: null,
      expectedCompletedDonationUnits: null,
      potentialSupplyGap: null,
      reasons: ['Insufficient aggregate response history: donor availability trend was not estimated.'],
    }
  }
  const total = Math.max(0, input.totalResponses)
  const acceptanceRate = total > 0 ? round(clamp(input.acceptedResponses / total, 0, 1), 4) : null
  const predictedResponses = input.responseSeries.predictedUnits
  const expectedAcceptedResponses =
    predictedResponses === null ? null : round(predictedResponses * (acceptanceRate ?? 0), 2)
  const expectedCompletedDonationUnits =
    input.donationSeries.sufficient && input.donationSeries.predictedUnits !== null
      ? input.donationSeries.predictedUnits
      : null
  const reasons: string[] = []
  let trend: DonorAvailabilityResult['trend'] = input.responseSeries.trendDirection
  let potentialSupplyGap = false

  if (total === 0 && input.recent7Responses === 0 && input.previous7Responses === 0) {
    trend = 'NO_ACTIVITY'
    potentialSupplyGap = true
    reasons.push('No donor responses were recorded in the 28-day window. This is an availability gap signal, not proof that no donors exist.')
  } else {
    if (input.previous7Responses >= 5 && input.recent7Responses <= input.previous7Responses * 0.6) {
      potentialSupplyGap = true
      reasons.push(
        `Recent 7-day donor responses (${input.recent7Responses}) fell to 60% or less of the prior 7 days (${input.previous7Responses}).`,
      )
    }
    if (total >= 8 && acceptanceRate !== null && acceptanceRate < 0.25) {
      potentialSupplyGap = true
      reasons.push(`Aggregate acceptance rate is low (${round(acceptanceRate * 100, 1)}% of ${total} response(s)).`)
    }
    if (acceptanceRate !== null) {
      reasons.push(`Aggregate acceptance rate is ${round(acceptanceRate * 100, 1)}% from ${total} response(s) in 28 complete days.`)
    }
    if (!potentialSupplyGap) reasons.push('No aggregate donor-response gap signal was detected in the current window.')
  }
  reasons.push('Network-level aggregate only. No donor identity, contact, location or eligibility is shown or predicted.')
  return {
    dataStatus: 'SUFFICIENT',
    trend,
    acceptanceRate,
    predictedResponses,
    expectedAcceptedResponses,
    expectedCompletedDonationUnits,
    potentialSupplyGap,
    reasons,
  }
}
