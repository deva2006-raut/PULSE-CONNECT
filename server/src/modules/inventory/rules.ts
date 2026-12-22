import type { ComponentCode, InventoryStatus, ScreeningStatus, TransferStatus } from '../../generated/prisma/client.ts'

/**
 * Phase 5 inventory and transfer rules.
 *
 * These constants are operational stock thresholds only. They do not decide
 * clinical compatibility, donor eligibility or transfusion suitability.
 */

// Minimum AVAILABLE (screened, unexpired) units before a low-stock alert fires.
// These are configurable starting values and must be reviewed with blood-bank staff.
export const LOW_STOCK_THRESHOLDS: Record<ComponentCode, number> = {
  WHOLE_BLOOD: 5,
  PACKED_RBC: 8,
  PLATELETS: 4,
  PLASMA: 5,
  CRYOPRECIPITATE: 4,
}

export const NEAR_EXPIRY_DAYS = 3
export const MAX_RESERVATION_DAYS = 7
export const DEFAULT_RESERVATION_HOURS = 24
export const MAX_TRANSFER_UNITS = 10
export const MAX_STOCK_ADJUSTMENT_DAYS = 90

export const COMPONENT_CODES: readonly ComponentCode[] = [
  'WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE',
]

export const KNOWN_BLOOD_GROUPS = [
  'A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG',
  'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE',
] as const

const DAY_MS = 24 * 60 * 60 * 1000

/** UTC midnight of the given date. All date-only inventory fields use UTC. */
export function dateOnly(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
}

/** Parses YYYY-MM-DD into a UTC midnight date. Throws RangeError for invalid input. */
export function parseDateOnly(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError('Date must use YYYY-MM-DD.')
  const date = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError('Date is not a valid calendar date.')
  }
  return date
}

export function formatDateOnly(value: Date): string {
  return dateOnly(value).toISOString().slice(0, 10)
}

export function addDays(value: Date, days: number): Date {
  return new Date(dateOnly(value).getTime() + days * DAY_MS)
}

/** A unit is expired from the day after its expiry date. */
export function isExpired(expiryDate: Date, now: Date = new Date()): boolean {
  return dateOnly(expiryDate).getTime() < dateOnly(now).getTime()
}

export function daysToExpiry(expiryDate: Date, now: Date = new Date()): number {
  return Math.round((dateOnly(expiryDate).getTime() - dateOnly(now).getTime()) / DAY_MS)
}

/** Stored status shown to clients. Stale unexpired statuses past expiry read as EXPIRED. */
export function effectiveInventoryStatus(
  unit: { status: InventoryStatus; expiryDate: Date },
  now: Date = new Date(),
): InventoryStatus {
  if ((unit.status === 'AVAILABLE' || unit.status === 'QUARANTINED') && isExpired(unit.expiryDate, now)) {
    return 'EXPIRED'
  }
  return unit.status
}

/** Only screened (or explicitly exempt) units can be released to stock or used. */
export function isScreeningCleared(status: ScreeningStatus): boolean {
  return status === 'PASSED' || status === 'NOT_REQUIRED'
}

/** New stock is AVAILABLE only after screening clears; otherwise it is quarantined. */
export function stockStatusForScreening(status: ScreeningStatus): 'AVAILABLE' | 'QUARANTINED' {
  return isScreeningCleared(status) ? 'AVAILABLE' : 'QUARANTINED'
}

export interface LowStockAlert {
  component: ComponentCode
  availableUnits: number
  threshold: number
  shortfall: number
}

export function computeLowStockAlerts(
  availableCounts: Partial<Record<ComponentCode, number>>,
  thresholds: Record<ComponentCode, number> = LOW_STOCK_THRESHOLDS,
): LowStockAlert[] {
  const alerts: LowStockAlert[] = []
  for (const component of COMPONENT_CODES) {
    const threshold = thresholds[component]
    const availableUnits = availableCounts[component] ?? 0
    if (availableUnits < threshold) {
      alerts.push({ component, availableUnits, threshold, shortfall: threshold - availableUnits })
    }
  }
  return alerts
}

export interface NearExpiryInput {
  id: string
  unitCode: string
  component: ComponentCode | { code: ComponentCode }
  bloodGroup: string
  status: InventoryStatus
  expiryDate: Date
}

export interface NearExpiryAlert {
  unitId: string
  unitCode: string
  component: ComponentCode
  bloodGroup: string
  status: InventoryStatus
  expiryDate: string
  daysLeft: number
}

/**
 * Units that are still usable now but expire within `withinDays` days.
 * Expired units are not included here; they belong to the expiry sweep.
 */
export function computeNearExpiryAlerts(
  units: readonly NearExpiryInput[],
  now: Date = new Date(),
  withinDays: number = NEAR_EXPIRY_DAYS,
): NearExpiryAlert[] {
  const alerts: NearExpiryAlert[] = []
  for (const unit of units) {
    if (unit.status !== 'AVAILABLE' && unit.status !== 'RESERVED') continue
    const daysLeft = daysToExpiry(unit.expiryDate, now)
    if (daysLeft < 0 || daysLeft > withinDays) continue
    const component = typeof unit.component === 'string' ? unit.component : unit.component.code
    alerts.push({
      unitId: unit.id,
      unitCode: unit.unitCode,
      component,
      bloodGroup: unit.bloodGroup,
      status: unit.status,
      expiryDate: formatDateOnly(unit.expiryDate),
      daysLeft,
    })
  }
  alerts.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.unitCode.localeCompare(b.unitCode))
  return alerts
}

/** Allowed transfer status transitions. Anything not listed is rejected with 409. */
export const TRANSFER_TRANSITIONS: Record<TransferStatus, readonly TransferStatus[]> = {
  REQUESTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['RECEIVED'],
  RECEIVED: [],
  REJECTED: [],
  CANCELLED: [],
}

export function canTransferTransition(from: TransferStatus, to: TransferStatus): boolean {
  return TRANSFER_TRANSITIONS[from].includes(to)
}
