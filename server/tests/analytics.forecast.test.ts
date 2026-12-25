import { describe, expect, it } from 'vitest'
import {
  assessDonorAvailability,
  assessHospitalShortage,
  assessStockShortage,
  buildDailySeries,
  classifyEmergencyTrend,
  confidenceLevelFor,
  describeSeriesSignals,
  expiryUrgency,
  forecastDates,
  forecastSeries,
  historyWindow,
  maxUrgency,
  observedDaysSince,
  planReplenishment,
  startOfUtcDay,
  utcDayKey,
} from '../src/modules/analytics/forecast.ts'

const NOW = new Date('2026-12-25T12:00:00.000Z')
const DATES = historyWindow(NOW).dates

function seriesFrom(values: number[], horizonDays = 7) {
  return forecastSeries({
    history: DATES.map((date, index) => ({ date, value: values[index] ?? 0 })),
    horizonDays,
    observedDays: 28,
    totalEvents: values.reduce((sum, value) => sum + value, 0),
    now: NOW,
  })
}

function constantSeries(daily: number, horizonDays = 7) {
  return seriesFrom(Array.from({ length: 28 }, () => daily), horizonDays)
}

describe('forecastSeries calculations and horizons', () => {
  it('uses a damped recent moving average and separates history from forecast dates', () => {
    // Prior 7 days (days -14..-8) are 2/day; recent 7 days are 6/day.
    const values = [...Array.from({ length: 21 }, () => 2), ...Array.from({ length: 7 }, () => 6)]
    const result = seriesFrom(values, 7)
    expect(result.sufficient).toBe(true)
    expect(result.dataStatus).toBe('SUFFICIENT')
    expect(result.history).toHaveLength(28)
    expect(result.forecast).toHaveLength(7)
    expect(result.recentDailyAverage).toBe(6)
    expect(result.previousDailyAverage).toBe(2)
    // daily = 6 + 0.5 * (6 - 2) = 8; total over 7 days = 56
    expect(result.dailyForecast).toBe(8)
    expect(result.predictedUnits).toBe(56)
    expect(result.trendDirection).toBe('INCREASING')
    expect(result.trendPercent).toBe(2)
    expect(result.zeroDemand).toBe(false)
    expect(result.history.at(-1)?.date).toBe('2026-12-24')
    expect(result.forecast[0]?.date).toBe('2026-12-25')
    expect(result.forecast.at(-1)?.date).toBe('2026-12-31')
    const historyDates = new Set(result.history.map(point => point.date))
    expect(result.forecast.every(point => !historyDates.has(point.date))).toBe(true)
    expect(result.forecast.every(point => point.value === 8)).toBe(true)
    expect(result.confidence).toBeGreaterThan(0)
    expect(result.confidence).toBeLessThanOrEqual(0.9)
    expect(result.confidenceBreakdown.coverage).toBe(1)
  })

  it('scales with the requested horizon and marks a decreasing trend', () => {
    const values = [...Array.from({ length: 21 }, () => 4), ...Array.from({ length: 7 }, () => 1)]
    const result = seriesFrom(values, 14)
    // Damped decline: daily = 1 + max(-0.5 * 1, 0.5*(1-4)) = 0.5; total over 14 days = 7.
    expect(result.predictedUnits).toBe(7)
    expect(result.dailyForecast).toBe(0.5)
    expect(result.trendDirection).toBe('DECREASING')
    expect(result.forecast).toHaveLength(14)
    const longer = constantSeries(2, 14)
    expect(longer.predictedUnits).toBe(28)
    expect(forecastDates(NOW, 3)).toEqual(['2026-12-25', '2026-12-26', '2026-12-27'])
  })

  it('returns INSUFFICIENT_DATA with no fabricated forecast when history is too short', () => {
    const result = forecastSeries({
      history: DATES.map((date, index) => ({ date, value: index % 2 === 0 ? 3 : 0 })),
      horizonDays: 7,
      observedDays: 10,
      totalEvents: 42,
      now: NOW,
    })
    expect(result.sufficient).toBe(false)
    expect(result.dataStatus).toBe('INSUFFICIENT_DATA')
    expect(result.observedDays).toBe(10)
    expect(result.requiredHistoryDays).toBe(14)
    expect(result.predictedUnits).toBeNull()
    expect(result.dailyForecast).toBeNull()
    expect(result.forecast).toEqual([])
    expect(result.confidence).toBe(0)
    expect(result.confidenceLevel).toBe('NONE')
    expect(result.trendDirection).toBe('INSUFFICIENT_DATA')
    expect(result.trendPercent).toBeNull()
    const signals = describeSeriesSignals(result)
    expect(signals[0]).toContain('No forecast was made')
    expect(observedDaysSince(new Date('2026-12-15T12:00:00.000Z'), NOW)).toBe(10)
    expect(observedDaysSince(new Date('2026-02-01T00:00:00.000Z'), NOW)).toBe(28)
  })

  it('handles zero demand with sufficient history and no shortage signal', () => {
    const result = constantSeries(0, 7)
    expect(result.sufficient).toBe(true)
    expect(result.zeroDemand).toBe(true)
    expect(result.predictedUnits).toBe(0)
    expect(result.dailyForecast).toBe(0)
    expect(result.forecast).toHaveLength(7)
    expect(result.forecast.every(point => point.value === 0)).toBe(true)
    expect(result.confidence).toBeLessThanOrEqual(0.5)
    expect(result.confidenceLevel).not.toBe('NONE')
    const shortage = assessStockShortage({
      usableUnits: 0,
      stockDataAvailable: true,
      horizonDays: 7,
      series: result,
    })
    expect(shortage.risk).toBe(0)
    expect(shortage.status).toBe('NO_SHORTAGE_SIGNAL')
    expect(shortage.urgency).toBe('LOW')
  })
})

describe('confidence boundaries', () => {
  it('keeps confidence between 0 and 0.9 and maps levels at the boundaries', () => {
    expect(confidenceLevelFor(0, true)).toBe('LOW')
    expect(confidenceLevelFor(0.3499, true)).toBe('LOW')
    expect(confidenceLevelFor(0.35, true)).toBe('MODERATE')
    expect(confidenceLevelFor(0.6499, true)).toBe('MODERATE')
    expect(confidenceLevelFor(0.65, true)).toBe('HIGH')
    expect(confidenceLevelFor(0.9, true)).toBe('HIGH')
    expect(confidenceLevelFor(0.9, false)).toBe('NONE')

    const stableHighVolume = constantSeries(12, 7)
    const stableLowVolume = constantSeries(0.2, 7)
    const unstable = seriesFrom([
      ...Array.from({ length: 21 }, () => 0),
      ...Array.from({ length: 7 }, () => 10),
    ])
    for (const result of [stableHighVolume, stableLowVolume, unstable, constantSeries(100, 7)]) {
      expect(result.confidence).toBeGreaterThanOrEqual(0)
      expect(result.confidence).toBeLessThanOrEqual(0.9)
      expect(result.confidenceLevel).toBe(confidenceLevelFor(result.confidence, true))
    }
    expect(stableHighVolume.confidence).toBeGreaterThan(stableLowVolume.confidence)
    expect(stableHighVolume.confidence).toBe(0.9)
    expect(unstable.confidence).toBeLessThan(stableHighVolume.confidence)
  })
})

describe('shortage and hospital demand risk boundaries', () => {
  it('covers no stock, partial stock, covered stock and missing stock data', () => {
    const series = constantSeries(2, 7) // daily 2 -> 14 units over 7 days
    expect(series.predictedUnits).toBe(14)

    const empty = assessStockShortage({ usableUnits: 0, stockDataAvailable: true, horizonDays: 7, series })
    expect(empty.status).toBe('SHORTAGE_POSSIBLE')
    expect(empty.risk).toBe(0.95)
    expect(empty.urgency).toBe('URGENT')
    expect(empty.projectedShortfall).toBe(14)

    const partial = assessStockShortage({ usableUnits: 8, stockDataAvailable: true, horizonDays: 7, series })
    expect(partial.status).toBe('SHORTAGE_POSSIBLE')
    expect(partial.risk).toBeGreaterThan(0.5)
    expect(partial.risk).toBeLessThan(0.75)
    expect(partial.urgency).toBe('HIGH')
    expect(partial.daysOfSupply).toBe(4)

    const covered = assessStockShortage({ usableUnits: 28, stockDataAvailable: true, horizonDays: 7, series })
    expect(covered.status).toBe('NO_SHORTAGE_SIGNAL')
    expect(covered.risk).toBe(0)
    expect(covered.projectedShortfall).toBe(0)
    expect(covered.urgency).toBe('LOW')

    const missing = assessStockShortage({ usableUnits: null, stockDataAvailable: false, horizonDays: 7, series })
    expect(missing.status).toBe('NO_STOCK_DATA')
    expect(missing.risk).toBeNull()
    expect(missing.urgency).toBe('UNKNOWN')

    const insufficient = assessStockShortage({
      usableUnits: 5,
      stockDataAvailable: true,
      horizonDays: 7,
      series: { sufficient: false, predictedUnits: null, confidence: 0, horizonDays: 7 },
    })
    expect(insufficient.status).toBe('INSUFFICIENT_DATA')
    expect(insufficient.risk).toBeNull()
    expect(insufficient.urgency).toBe('UNKNOWN')
  })

  it('assesses hospital shortage only from own unmet demand and trend', () => {
    const series = constantSeries(2, 7)
    const high = assessHospitalShortage({
      series,
      historicalDemandUnits: 20,
      historicalUnmetUnits: 20,
      trendIncreasing: true,
    })
    expect(high.status).toBe('SHORTAGE_POSSIBLE')
    expect(high.risk).toBe(0.85)
    expect(high.urgency).toBe('URGENT')
    const low = assessHospitalShortage({ series, historicalDemandUnits: 20, historicalUnmetUnits: 0 })
    expect(low.risk).toBe(0.15)
    expect(low.status).toBe('NO_SHORTAGE_SIGNAL')
    expect(low.urgency).toBe('LOW')
    const zero = assessHospitalShortage({ series: constantSeries(0, 7), historicalDemandUnits: 20, historicalUnmetUnits: 20 })
    expect(zero.risk).toBe(0)
    expect(zero.status).toBe('NO_SHORTAGE_SIGNAL')
    const insufficient = assessHospitalShortage({
      series: { sufficient: false, predictedUnits: null, confidence: 0 },
      historicalDemandUnits: 20,
      historicalUnmetUnits: 20,
    })
    expect(insufficient.risk).toBeNull()
  })
})

describe('inventory depletion, expiry and urgency', () => {
  it('plans replenishment review units for depletion risk without changing stock', () => {
    const usage = constantSeries(1, 7)
    const depleting = planReplenishment({
      usableUnits: 5,
      stockDataAvailable: true,
      usageSeries: usage,
      horizonDays: 7,
      totalUsageEvents: 28,
    })
    expect(depleting.sufficient).toBe(true)
    expect(depleting.status).toBe('DEPLETION_POSSIBLE')
    expect(depleting.projectedRemaining).toBe(0)
    expect(depleting.daysUntilDepletion).toBe(5)
    expect(depleting.depletionRisk).toBeGreaterThan(0.65)
    expect(depleting.urgency).toBe('HIGH')
    expect(depleting.recommendedReviewUnits).toBe(4)

    const covered = planReplenishment({
      usableUnits: 20,
      stockDataAvailable: true,
      usageSeries: usage,
      horizonDays: 7,
      totalUsageEvents: 28,
    })
    expect(covered.status).toBe('NO_DEPLETION_SIGNAL')
    expect(covered.daysUntilDepletion).toBe(20)
    expect(covered.urgency).toBe('LOW')
    expect(covered.recommendedReviewUnits).toBe(0)

    const stockout = planReplenishment({
      usableUnits: 0,
      stockDataAvailable: true,
      usageSeries: usage,
      horizonDays: 7,
      totalUsageEvents: 28,
    })
    expect(stockout.status).toBe('STOCKOUT_RISK')
    expect(stockout.depletionRisk).toBe(0.95)
    expect(stockout.urgency).toBe('URGENT')

    const zeroUsage = planReplenishment({
      usableUnits: 3,
      stockDataAvailable: true,
      usageSeries: constantSeries(0, 7),
      horizonDays: 7,
      totalUsageEvents: 0,
    })
    expect(zeroUsage.status).toBe('ZERO_USAGE_HISTORY')
    expect(zeroUsage.depletionRisk).toBe(0)
    expect(zeroUsage.daysUntilDepletion).toBeNull()
    expect(zeroUsage.urgency).toBe('LOW')
    expect(zeroUsage.recommendedReviewUnits).toBe(0)

    const emptyZeroUsage = planReplenishment({
      usableUnits: 0,
      stockDataAvailable: true,
      usageSeries: constantSeries(0, 7),
      horizonDays: 7,
      totalUsageEvents: 0,
    })
    expect(emptyZeroUsage.urgency).toBe('HIGH')
    expect(emptyZeroUsage.depletionRisk).toBe(0.25)

    const missing = planReplenishment({
      usableUnits: 0,
      stockDataAvailable: false,
      usageSeries: usage,
      horizonDays: 7,
      totalUsageEvents: 0,
    })
    expect(missing.status).toBe('MISSING_INVENTORY_DATA')
    expect(missing.depletionRisk).toBeNull()
    expect(missing.urgency).toBe('UNKNOWN')

    const short = planReplenishment({
      usableUnits: 5,
      stockDataAvailable: true,
      usageSeries: { sufficient: false, predictedUnits: null, dailyForecast: null, confidence: 0, zeroDemand: false },
      horizonDays: 7,
      totalUsageEvents: 0,
    })
    expect(short.status).toBe('INSUFFICIENT_DATA')
    expect(short.urgency).toBe('UNKNOWN')
  })

  it('ranks expiry urgency and overall urgency', () => {
    expect(expiryUrgency(1, 1)).toBe('HIGH')
    expect(expiryUrgency(0, 2)).toBe('MEDIUM')
    expect(expiryUrgency(0, 0)).toBe('LOW')
    expect(maxUrgency('LOW', 'MEDIUM', 'HIGH')).toBe('HIGH')
    expect(maxUrgency('LOW', 'UNKNOWN')).toBe('UNKNOWN')
    expect(maxUrgency('LOW', 'URGENT')).toBe('URGENT')
  })
})

describe('emergency warning and donor availability intelligence', () => {
  it('detects unusual SOS increases, elevation, decline and insufficient history', () => {
    expect(classifyEmergencyTrend({ sufficient: false, recent7: 50, previous7: 1 })).toMatchObject({
      warningLevel: 'INSUFFICIENT_DATA',
      earlyWarning: false,
    })
    const unusual = classifyEmergencyTrend({ sufficient: true, recent7: 19, previous7: 7 })
    expect(unusual.warningLevel).toBe('UNUSUAL_INCREASE')
    expect(unusual.earlyWarning).toBe(true)
    expect(unusual.reasons.join(' ')).toContain('does not classify an emergency or change request priority')
    const elevated = classifyEmergencyTrend({ sufficient: true, recent7: 5, previous7: 3 })
    expect(elevated.warningLevel).toBe('ELEVATED')
    expect(elevated.earlyWarning).toBe(true)
    const decreasing = classifyEmergencyTrend({ sufficient: true, recent7: 4, previous7: 6 })
    expect(decreasing.warningLevel).toBe('DECREASING')
    expect(decreasing.earlyWarning).toBe(false)
    expect(classifyEmergencyTrend({ sufficient: true, recent7: 0, previous7: 0 }).warningLevel).toBe('STABLE')
    expect(classifyEmergencyTrend({ sufficient: true, recent7: 5, previous7: 4 }).warningLevel).toBe('STABLE')
  })

  it('aggregates donor availability without individual donor data and flags gaps', () => {
    const insufficient = assessDonorAvailability({
      sufficient: false,
      totalResponses: 0,
      acceptedResponses: 0,
      declinedResponses: 0,
      recent7Responses: 0,
      previous7Responses: 0,
      responseSeries: { predictedUnits: null, trendDirection: 'INSUFFICIENT_DATA', forecast: [] },
      donationSeries: { predictedUnits: null, sufficient: false },
    })
    expect(insufficient.dataStatus).toBe('INSUFFICIENT_DATA')
    expect(insufficient.potentialSupplyGap).toBeNull()
    expect(insufficient.acceptanceRate).toBeNull()

    const zeroActivity = assessDonorAvailability({
      sufficient: true,
      totalResponses: 0,
      acceptedResponses: 0,
      declinedResponses: 0,
      recent7Responses: 0,
      previous7Responses: 0,
      responseSeries: { predictedUnits: 0, trendDirection: 'STABLE', forecast: [] },
      donationSeries: { predictedUnits: 0, sufficient: true },
    })
    expect(zeroActivity.trend).toBe('NO_ACTIVITY')
    expect(zeroActivity.potentialSupplyGap).toBe(true)
    expect(zeroActivity.expectedAcceptedResponses).toBe(0)

    const declining = assessDonorAvailability({
      sufficient: true,
      totalResponses: 10,
      acceptedResponses: 6,
      declinedResponses: 4,
      recent7Responses: 2,
      previous7Responses: 6,
      responseSeries: { predictedUnits: 7, trendDirection: 'DECREASING', forecast: [] },
      donationSeries: { predictedUnits: 3, sufficient: true },
    })
    expect(declining.acceptanceRate).toBe(0.6)
    expect(declining.predictedResponses).toBe(7)
    expect(declining.expectedAcceptedResponses).toBe(4.2)
    expect(declining.expectedCompletedDonationUnits).toBe(3)
    expect(declining.potentialSupplyGap).toBe(true)
    expect(declining.reasons.join(' ')).toContain('No donor identity')

    const lowAcceptance = assessDonorAvailability({
      sufficient: true,
      totalResponses: 10,
      acceptedResponses: 2,
      declinedResponses: 8,
      recent7Responses: 5,
      previous7Responses: 5,
      responseSeries: { predictedUnits: 5, trendDirection: 'STABLE', forecast: [] },
      donationSeries: { predictedUnits: 0, sufficient: true },
    })
    expect(lowAcceptance.acceptanceRate).toBe(0.2)
    expect(lowAcceptance.potentialSupplyGap).toBe(true)
    expect(lowAcceptance.expectedAcceptedResponses).toBe(1)
  })
})

describe('daily series construction and dates', () => {
  it('builds dense UTC days with zeroes and sums same-day rows', () => {
    const start = startOfUtcDay(NOW)
    const dates = ['2026-12-23', '2026-12-24']
    const series = buildDailySeries(
      [
        { date: new Date('2026-12-23T03:00:00.000Z'), value: 2 },
        { date: new Date('2026-12-23T21:00:00.000Z'), value: 3 },
        { date: new Date('2026-12-24T01:00:00.000Z'), value: 1 },
      ],
      dates,
    )
    expect(series).toEqual([
      { date: '2026-12-23', value: 5 },
      { date: '2026-12-24', value: 1 },
    ])
    expect(utcDayKey(start)).toBe('2026-12-25')
    expect(utcDayKey(new Date('2026-12-25T23:59:59.000Z'))).toBe('2026-12-25')
  })
})
