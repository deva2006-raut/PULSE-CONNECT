import { apiFetch } from '../../api/client.ts'

export interface DigitalTwinBaseline {
  source: string
  dataLabel: 'LIVE_HISTORICAL'
  asOf: string
  windowDays: number
  availableUnits: number
  reservedUnits: number
  quarantinedUnits: number
  nearExpiryUnits: number
  totalTrackedUnits: number
  openRequestsCount: number
  historicalRequestsInWindow: number
  baselineDailyDemand: number
  hasHistoricalData: boolean
}

export interface SimulationSummary {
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

export interface SimulationListItem {
  id: string
  name: string
  description?: string | null
  facilityKind: string
  facilityId?: string | null
  facilityName?: string
  dataMode: 'HISTORICAL' | 'SYNTHETIC'
  dataLabel: 'SIMULATED'
  horizonDays: number
  summary: SimulationSummary
  createdAt: string
}

export interface DigitalTwinOverviewResponse {
  facility: {
    id: string
    kind: string
    name: string
    city: string
    district: string
    state: string
    verificationStatus: string
  }
  baseline: DigitalTwinBaseline
  recentSimulations: SimulationListItem[]
  engineVersion: string
  limitations: string[]
  advisoryOnly: true
  automaticAction: 'NONE'
  requiresHumanApproval: true
}

export interface RunSimulationResponse {
  id: string | null
  name: string
  facility: { id: string; kind: string; name: string }
  baseline: DigitalTwinBaseline
  simulation: {
    engineVersion: string
    dataLabel: 'SIMULATED'
    dataMode: 'HISTORICAL' | 'SYNTHETIC'
    daily: SimulationDayPoint[]
    summary: SimulationSummary
  }
  saved: boolean
  createdAt: string
  limitations: string[]
}

export interface ResourceRecommendation {
  bloodBankId: string
  name: string
  city: string
  district: string
  state: string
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
}

export interface ResourceRouterResponse {
  engineVersion: string
  asOf: string
  targetFacility: {
    id: string
    kind: string
    name: string
    city: string
    district: string
    state: string
    coordinatesAvailable: boolean
  }
  query: { bloodGroup: string | null; component: string | null; requiredUnits: number }
  gapDetected: boolean
  recommendations: ResourceRecommendation[]
  alternatives: ResourceRecommendation[]
  missingOrStaleData: string[]
  limitations: string[]
  advisoryOnly: true
  automaticAction: 'NONE'
  requiresHumanApproval: true
}

export interface CampaignItem {
  id: string
  title: string
  description: string | null
  state: string
  district: string
  city: string
  venue: string
  startsAt: string
  endsAt: string
  targetUnits: number
  status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED'
  organizer: { kind: string; id: string; name: string } | null
  progress: {
    registeredCount: number
    attendedCount: number
    cancelledCount: number
    confirmedDonations: number
    targetUnits: number
  }
  createdAt: string
}

export interface CampaignDetailResponse {
  campaign: CampaignItem
  canManage: boolean
  myRegistration: {
    id: string
    status: string
    consentGranted: boolean
    consentVersion: string | null
    consentGrantedAt: string | null
    cancelledAt: string | null
  } | null
  registrations: Array<{
    id: string
    volunteerLabel: string
    bloodGroup: string
    status: string
    consentGranted: boolean
    createdAt: string
  }>
  auditHistory: Array<{
    id: string
    action: string
    actorRole: string | null
    metadata: unknown
    createdAt: string
  }>
}

export interface CommandCenterSummary {
  asOf: string
  scope: 'PLATFORM' | 'AUTHORIZED_FACILITIES'
  privacyNotice: string
  hospitals: { total: number; byVerificationStatus: Record<string, number> }
  bloodBanks: {
    total: number
    byVerificationStatus: Record<string, number>
    inventory: {
      availableUnits: number
      reservedUnits: number
      quarantinedUnits: number
      nearExpiryUnits: number
      lowStockIndicator: boolean
    }
  }
  sos: {
    total: number
    openCount: number
    byStatus: Record<string, number>
    byPriority: Record<string, number>
  }
  networkActivity: { transfersTotal: number; transfersByStatus: Record<string, number> }
  campaigns: {
    total: number
    byStatus: Record<string, number>
    registeredVolunteers: number
    confirmedDonations: number
    note: string
  }
  predictive: { available?: boolean; validationStatus?: string; reason?: string } | null
  trustGuard: { available?: boolean; restricted?: boolean; reason?: string; summary?: Record<string, unknown> }
  realtime: { freshness: string; service: string; reason: string }
  advisoryOnly: true
  automaticAction: 'NONE'
  requiresHumanApproval: true
}

export const getDigitalTwinOverview = () => apiFetch<DigitalTwinOverviewResponse>('/digital-twin/overview')
export const listDigitalTwinSimulations = () => apiFetch<{ items: SimulationListItem[]; count: number }>('/digital-twin/simulations')
export const runDigitalTwinSimulation = (body: {
  name: string
  description?: string
  dataMode: 'HISTORICAL' | 'SYNTHETIC'
  horizonDays: number
  demandMultiplier: number
  dailyInflowUnits: number
  expiryShockPercent: number
  syntheticBaseUnits?: number
  syntheticDailyDemand?: number
  save: boolean
}) => apiFetch<RunSimulationResponse>('/digital-twin/simulations', { method: 'POST', body })
export const compareDigitalTwinSimulations = (simulationIds: string[]) =>
  apiFetch<{ compared: SimulationListItem[]; dataLabel: 'SIMULATED' }>('/digital-twin/simulations/compare', {
    method: 'POST',
    body: { simulationIds },
  })

export const getResourceRouterRecommendations = (params: {
  bloodGroup?: string
  component?: string
  requiredUnits: number
}) => {
  const qs = new URLSearchParams()
  if (params.bloodGroup) qs.set('bloodGroup', params.bloodGroup)
  if (params.component) qs.set('component', params.component)
  qs.set('requiredUnits', String(params.requiredUnits))
  return apiFetch<ResourceRouterResponse>(`/resource-router/recommendations?${qs.toString()}`)
}

export const listCommunityCampaigns = (status?: string) => {
  const qs = status ? `?status=${encodeURIComponent(status)}` : ''
  return apiFetch<{ items: CampaignItem[]; count: number; notice: string }>(`/campaigns${qs}`)
}
export const getCampaignDetailApi = (id: string) => apiFetch<CampaignDetailResponse>(`/campaigns/${id}`)
export const createCommunityCampaign = (body: {
  title: string
  description?: string
  state: string
  district: string
  city: string
  venue: string
  startsAt: string
  endsAt: string
  targetUnits: number
}) => apiFetch<{ campaign: CampaignItem }>('/campaigns', { method: 'POST', body })
export const updateCampaignStatusApi = (id: string, status: string, reason?: string) =>
  apiFetch(`/campaigns/${id}/status`, { method: 'PATCH', body: { status, reason } })
export const registerForCampaignApi = (id: string, consentGranted: true, notes?: string) =>
  apiFetch(`/campaigns/${id}/register`, { method: 'POST', body: { consentGranted, consentVersion: 'campaign-participation-v1', notes } })
export const withdrawCampaignRegistrationApi = (id: string) =>
  apiFetch(`/campaigns/${id}/register`, { method: 'DELETE' })
export const updateCampaignRegistrationApi = (id: string, registrationId: string, status: 'ATTENDED' | 'CANCELLED' | 'NO_SHOW') =>
  apiFetch(`/campaigns/${id}/registrations/${registrationId}`, { method: 'PATCH', body: { status } })

export const getCommandCenterSummaryApi = (horizonDays = 7) =>
  apiFetch<CommandCenterSummary>(`/command-center/summary?horizonDays=${horizonDays}`)
