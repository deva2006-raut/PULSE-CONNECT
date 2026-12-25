// Shared constants for the PULSE CONNECT Predictive Intelligence Engine.
// The engine is deterministic and statistical. It never calls an AI provider.

export const ANALYTICS_MODEL_VERSION = 'pulse-forecast-v1'
export const ANALYTICS_ALGORITHM = 'damped-recent-moving-average-v1'
export const ANALYTICS_MODEL_LABEL = 'Damped recent moving average (statistical baseline)'

export const HISTORY_WINDOW_DAYS = 28
export const MIN_HISTORY_DAYS = 14
export const RECENT_WINDOW_DAYS = 7
export const DEFAULT_HORIZON_DAYS = 7
export const MAX_HORIZON_DAYS = 30
export const STALE_AFTER_HOURS = 24
export const MAX_FORECAST_CONFIDENCE = 0.9

export const COMPONENT_CODES = [
  'WHOLE_BLOOD',
  'PACKED_RBC',
  'PLATELETS',
  'PLASMA',
  'CRYOPRECIPITATE',
] as const

export const BLOOD_GROUPS = [
  'A_POS',
  'A_NEG',
  'B_POS',
  'B_NEG',
  'AB_POS',
  'AB_NEG',
  'O_POS',
  'O_NEG',
  'BOMBAY_HH',
  'RH_NULL',
  'RARE_PHENOTYPE',
  'UNKNOWN',
] as const

// Default component forecast covers routine groups. A specific bloodGroup can be requested.
export const ROUTINE_BLOOD_GROUPS = [
  'A_POS',
  'A_NEG',
  'B_POS',
  'B_NEG',
  'AB_POS',
  'AB_NEG',
  'O_POS',
  'O_NEG',
] as const

export const FORECAST_TYPES = [
  'BLOOD_DEMAND',
  'INVENTORY_DEPLETION',
  'HOSPITAL_DEMAND',
  'EMERGENCY_DEMAND',
  'DONOR_AVAILABILITY',
] as const

export type ForecastType = (typeof FORECAST_TYPES)[number]

export const ANALYTICS_LIMITATIONS: readonly string[] = [
  'Statistical baseline from stored historical records only. Forecasts are NOT validated against real production outcomes.',
  'No accuracy, precision or calibration claim is made. Every forecast is advisory and unvalidated.',
  'Short forecasts need at least 14 complete days of facility history. Shorter histories return INSUFFICIENT_DATA and no forecast.',
  'Forecasts do not guarantee blood availability, do not select donors, do not determine donor or patient eligibility and are not clinical advice.',
  'Recommendations never buy, reserve, discard, transfer or modify inventory or requests. A qualified human decides every action.',
  'Blood bank stock figures are derived from recorded inventory rows. Missing records are marked MISSING_INVENTORY_DATA, not filled with invented values.',
]

export const ANALYTICS_ADVISORY_FLAGS = {
  advisoryOnly: true,
  automaticAction: 'NONE',
  humanApprovalRequired: true,
  validationStatus: 'UNVALIDATED',
  dataOrigin: 'OBSERVED_RECORDS',
} as const

export const URGENCY_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'UNKNOWN'] as const
export type UrgencyLevel = (typeof URGENCY_LEVELS)[number]

export const CONFIDENCE_LEVELS = ['NONE', 'LOW', 'MODERATE', 'HIGH'] as const
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number]
