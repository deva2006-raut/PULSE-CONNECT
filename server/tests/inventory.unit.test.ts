import { describe, expect, it } from 'vitest'
import {
  addDays,
  canTransferTransition,
  computeLowStockAlerts,
  computeNearExpiryAlerts,
  dateOnly,
  daysToExpiry,
  effectiveInventoryStatus,
  formatDateOnly,
  isExpired,
  isScreeningCleared,
  LOW_STOCK_THRESHOLDS,
  parseDateOnly,
  stockStatusForScreening,
  TRANSFER_TRANSITIONS,
} from '../src/modules/inventory/rules.ts'
import type { InventoryStatus, TransferStatus } from '../src/generated/prisma/client.ts'

const NOW = new Date('2026-12-22T10:00:00.000Z')

describe('inventory date and expiry helpers', () => {
  it('uses UTC date-only values and computes day offsets', () => {
    const date = parseDateOnly('2026-12-22')
    expect(date.toISOString()).toBe('2026-12-22T00:00:00.000Z')
    expect(formatDateOnly(new Date('2026-12-22T23:59:59.000Z'))).toBe('2026-12-22')
    expect(formatDateOnly(addDays(date, 5))).toBe('2026-12-27')
    expect(formatDateOnly(addDays(date, -1))).toBe('2026-12-21')
  })

  it('rejects invalid date strings', () => {
    for (const bad of ['2026-13-01', '2026-02-30', '22-12-2026', '2026-12-22T00:00:00Z', '']) {
      expect(() => parseDateOnly(bad)).toThrow(RangeError)
    }
  })

  it('treats a unit as expired from the day after its expiry date', () => {
    expect(isExpired(parseDateOnly('2026-12-22'), NOW)).toBe(false)
    expect(isExpired(parseDateOnly('2026-12-21'), NOW)).toBe(true)
    expect(daysToExpiry(parseDateOnly('2026-12-25'), NOW)).toBe(3)
    expect(daysToExpiry(parseDateOnly('2026-12-20'), NOW)).toBe(-2)
  })

  it('shows stale available or quarantined stock past expiry as EXPIRED', () => {
    const yesterday = parseDateOnly('2026-12-21')
    const tomorrow = parseDateOnly('2026-12-23')
    const cases: Array<[InventoryStatus, Date, InventoryStatus]> = [
      ['AVAILABLE', yesterday, 'EXPIRED'],
      ['QUARANTINED', yesterday, 'EXPIRED'],
      ['AVAILABLE', tomorrow, 'AVAILABLE'],
      ['RESERVED', yesterday, 'RESERVED'],
      ['DISCARDED', yesterday, 'DISCARDED'],
      ['ISSUED', yesterday, 'ISSUED'],
    ]
    for (const [status, expiryDate, expected] of cases) {
      expect(effectiveInventoryStatus({ status, expiryDate }, NOW)).toBe(expected)
    }
  })
})

describe('screening and stock state rules', () => {
  it('quarantines unscreened or failed units and releases cleared units', () => {
    expect(stockStatusForScreening('PENDING')).toBe('QUARANTINED')
    expect(stockStatusForScreening('FAILED')).toBe('QUARANTINED')
    expect(stockStatusForScreening('PASSED')).toBe('AVAILABLE')
    expect(stockStatusForScreening('NOT_REQUIRED')).toBe('AVAILABLE')
    expect(isScreeningCleared('PASSED')).toBe(true)
    expect(isScreeningCleared('NOT_REQUIRED')).toBe(true)
    expect(isScreeningCleared('PENDING')).toBe(false)
    expect(isScreeningCleared('FAILED')).toBe(false)
  })
})

describe('stock alerts', () => {
  it('reports low stock against the configured component thresholds', () => {
    expect(LOW_STOCK_THRESHOLDS.PACKED_RBC).toBe(8)
    const alerts = computeLowStockAlerts(
      { PACKED_RBC: 3, PLATELETS: 4, WHOLE_BLOOD: 10 },
      LOW_STOCK_THRESHOLDS,
    )
    expect(alerts.find(alert => alert.component === 'PACKED_RBC')).toEqual({
      component: 'PACKED_RBC', availableUnits: 3, threshold: 8, shortfall: 5,
    })
    // PLATELETS equals its threshold, so it is not low stock.
    expect(alerts.find(alert => alert.component === 'PLATELETS')).toBeUndefined()
    expect(alerts.some(alert => alert.component === 'PLATELETS')).toBe(false)
    expect(alerts.some(alert => alert.component === 'WHOLE_BLOOD')).toBe(false)
    // Components with no stock at all are low stock.
    expect(alerts.map(alert => alert.component).sort()).toEqual(['CRYOPRECIPITATE', 'PACKED_RBC', 'PLASMA'])
  })

  it('lists only unexpired available or reserved units inside the near-expiry window', () => {
    const units = [
      { id: '1', unitCode: 'U-EXP', component: 'PACKED_RBC' as const, bloodGroup: 'O_NEG', status: 'AVAILABLE' as const, expiryDate: parseDateOnly('2026-12-20') },
      { id: '2', unitCode: 'U-TODAY', component: { code: 'PLATELETS' as const }, bloodGroup: 'O_POS', status: 'AVAILABLE' as const, expiryDate: parseDateOnly('2026-12-22') },
      { id: '3', unitCode: 'U-SOON', component: 'PACKED_RBC' as const, bloodGroup: 'A_POS', status: 'RESERVED' as const, expiryDate: parseDateOnly('2026-12-24') },
      { id: '4', unitCode: 'U-LATER', component: 'PACKED_RBC' as const, bloodGroup: 'B_POS', status: 'AVAILABLE' as const, expiryDate: parseDateOnly('2026-12-30') },
      { id: '5', unitCode: 'U-QUAR', component: 'PACKED_RBC' as const, bloodGroup: 'AB_POS', status: 'QUARANTINED' as const, expiryDate: parseDateOnly('2026-12-23') },
    ]
    const alerts = computeNearExpiryAlerts(units, NOW, 3)
    expect(alerts.map(alert => alert.unitCode)).toEqual(['U-TODAY', 'U-SOON'])
    expect(alerts[0]).toMatchObject({ component: 'PLATELETS', daysLeft: 0, expiryDate: '2026-12-22', status: 'AVAILABLE' })
    expect(alerts[1]).toMatchObject({ component: 'PACKED_RBC', daysLeft: 2, status: 'RESERVED' })
    expect(computeNearExpiryAlerts(units, NOW, 10).map(alert => alert.unitCode)).toEqual(['U-TODAY', 'U-SOON', 'U-LATER'])
  })
})

describe('transfer state transition rules', () => {
  const all: TransferStatus[] = ['REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED']

  it('allows only the documented forward and cancel transitions', () => {
    expect(canTransferTransition('REQUESTED', 'APPROVED')).toBe(true)
    expect(canTransferTransition('REQUESTED', 'REJECTED')).toBe(true)
    expect(canTransferTransition('REQUESTED', 'CANCELLED')).toBe(true)
    expect(canTransferTransition('REQUESTED', 'DISPATCHED')).toBe(false)
    expect(canTransferTransition('REQUESTED', 'RECEIVED')).toBe(false)
    expect(canTransferTransition('APPROVED', 'DISPATCHED')).toBe(true)
    expect(canTransferTransition('APPROVED', 'CANCELLED')).toBe(true)
    expect(canTransferTransition('APPROVED', 'REJECTED')).toBe(false)
    expect(canTransferTransition('APPROVED', 'RECEIVED')).toBe(false)
    expect(canTransferTransition('DISPATCHED', 'RECEIVED')).toBe(true)
    expect(canTransferTransition('DISPATCHED', 'CANCELLED')).toBe(false)
    expect(canTransferTransition('DISPATCHED', 'APPROVED')).toBe(false)
  })

  it('treats terminal statuses as final', () => {
    for (const terminal of ['RECEIVED', 'REJECTED', 'CANCELLED'] as const) {
      expect(TRANSFER_TRANSITIONS[terminal]).toHaveLength(0)
      for (const target of all) expect(canTransferTransition(terminal, target)).toBe(false)
    }
  })
})
