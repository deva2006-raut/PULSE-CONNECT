// Milestone J constants: Digital Twin, Resource Router, Community Campaigns & Command Center.

export const SIMULATION_DATA_MODES = ['HISTORICAL', 'SYNTHETIC'] as const
export type SimulationDataMode = (typeof SIMULATION_DATA_MODES)[number]

export const DIGITAL_TWIN_VERSION = 'dt-deterministic-v1'
export const RESOURCE_ROUTER_VERSION = 'rr-advisory-v1'
export const CAMPAIGN_CONSENT_VERSION = 'campaign-participation-v1'

export const DIGITAL_TWIN_LIMITATIONS = [
  'Simulations use deterministic arithmetic scenarios and are not validated clinical or operational forecasts.',
  'Simulated states are clearly separated from live database records and must never be reported as live hospital conditions.',
  'No inventory, reservation, transfer, ambulance dispatch or staffing action is executed automatically.',
] as const

export const RESOURCE_ROUTER_LIMITATIONS = [
  'Recommendations are advisory only and require authorized human review and approval.',
  'Geographical distance is computed only when both facilities have verified latitude and longitude coordinates.',
  'Stock counts reflect recorded database state only; real-time physical availability and clinical compatibility must be confirmed by staff.',
  'This engine never transfers inventory, reserves blood, dispatches ambulances or alters hospital operations.',
] as const

export const ADVISORY_ENFORCEMENT = {
  advisoryOnly: true as const,
  automaticAction: 'NONE' as const,
  requiresHumanApproval: true as const,
}

export const CAMPAIGN_STATUS_TRANSITIONS: Record<string, readonly string[]> = {
  PLANNED: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
}

export const STALE_INVENTORY_HOURS = 48
export const SAFETY_RESERVE_UNITS = 2
export const DEFAULT_SIMULATION_HORIZON_DAYS = 7
export const MAX_SIMULATION_HORIZON_DAYS = 30
