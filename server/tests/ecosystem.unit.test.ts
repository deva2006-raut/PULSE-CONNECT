import { describe, expect, it } from 'vitest'
import { detectWriteIntent, routeMessage } from '../src/modules/assistant/agents.ts'
import { defaultToolMetadata, TOOL_PERMISSIONS } from '../src/modules/assistant/tools.ts'
import type { AssistantActor } from '../src/modules/assistant/types.ts'
import { CAMPAIGN_STATUS_TRANSITIONS } from '../src/modules/ecosystem/constants.ts'
import { runDeterministicSimulation } from '../src/modules/ecosystem/digitalTwin.ts'
import { haversineDistanceKm, rankResourceCandidates } from '../src/modules/ecosystem/resourceRouter.ts'
import { registerCampaignSchema } from '../src/modules/ecosystem/schemas.ts'

const NOW = new Date('2026-12-28T12:00:00.000Z')

describe('Milestone J — Digital Twin pure simulation engine', () => {
  it('always labels baseline vs simulated output as SIMULATED', () => {
    const out = runDeterministicSimulation({
      startingUnits: 20,
      baselineDailyDemand: 3,
      params: {
        horizonDays: 5,
        demandMultiplier: 1,
        dailyInflowUnits: 1,
        expiryShockPercent: 0,
      },
      dataMode: 'SYNTHETIC',
      now: NOW,
    })

    expect(out.dataLabel).toBe('SIMULATED')
    expect(out.summary.dataLabel).toBe('SIMULATED')
    expect(out.daily).toHaveLength(5)
    for (const day of out.daily) {
      expect(day.label).toBe('SIMULATED')
    }
  })

  it('detects depletion, shortage and CRITICAL risk under a demand surge', () => {
    const out = runDeterministicSimulation({
      startingUnits: 10,
      baselineDailyDemand: 4,
      params: {
        horizonDays: 7,
        demandMultiplier: 2,
        dailyInflowUnits: 0,
        expiryShockPercent: 10,
      },
      dataMode: 'SYNTHETIC',
      now: NOW,
    })

    expect(out.summary.daysUntilDepletion).not.toBeNull()
    expect(out.summary.daysUntilDepletion!).toBeLessThanOrEqual(2)
    expect(out.summary.peakShortageUnits).toBeGreaterThan(0)
    expect(out.summary.riskLevel).toBe('CRITICAL')
    expect(out.summary.endingUnits).toBe(0)
  })

  it('remains LOW risk when inflow meets or exceeds demand', () => {
    const out = runDeterministicSimulation({
      startingUnits: 30,
      baselineDailyDemand: 3,
      params: {
        horizonDays: 7,
        demandMultiplier: 1,
        dailyInflowUnits: 4,
        expiryShockPercent: 0,
      },
      dataMode: 'HISTORICAL',
      now: NOW,
    })

    expect(out.summary.peakShortageUnits).toBe(0)
    expect(out.summary.daysUntilDepletion).toBeNull()
    expect(out.summary.endingUnits).toBe(37)
    expect(out.summary.riskLevel).toBe('LOW')
  })
})

describe('Milestone J — Resource Router Intelligence', () => {
  it('computes Haversine distance only when valid coordinates exist', () => {
    const dist = haversineDistanceKm(
      { lat: 21.1458, lng: 79.0882 },
      { lat: 21.1539, lng: 79.0831 },
    )
    expect(dist).not.toBeNull()
    expect(dist!).toBeGreaterThan(0)
    expect(dist!).toBeLessThan(5)

    expect(haversineDistanceKm({ lat: null, lng: 79.0882 }, { lat: 21.15, lng: 79.08 })).toBeNull()
    expect(haversineDistanceKm({ lat: 99, lng: 79.0882 }, { lat: 21.15, lng: 79.08 })).toBeNull()
  })

  it('ranks verified surplus banks higher, flags missing coordinates and enforces advisoryOnly', () => {
    const result = rankResourceCandidates({
      target: {
        latitude: 21.1458,
        longitude: 79.0882,
        district: 'Nagpur',
        state: 'Maharashtra',
      },
      candidates: [
        {
          id: 'bank-primary',
          name: 'Central Verified Bank',
          city: 'Nagpur',
          district: 'Nagpur',
          state: 'Maharashtra',
          verificationStatus: 'VERIFIED',
          latitude: 21.15,
          longitude: 79.09,
          availableUnits: 12,
          screenedUnits: 12,
          nearExpiryUnits: 0,
          latestUnitUpdatedAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000),
        },
        {
          id: 'bank-missing-coords',
          name: 'Regional Bank No GPS',
          city: 'Nagpur',
          district: 'Nagpur',
          state: 'Maharashtra',
          verificationStatus: 'VERIFIED',
          latitude: null,
          longitude: null,
          availableUnits: 5,
          screenedUnits: 3,
          nearExpiryUnits: 1,
          latestUnitUpdatedAt: new Date(NOW.getTime() - 72 * 60 * 60 * 1000),
        },
        {
          id: 'bank-unverified',
          name: 'Unverified Bank',
          city: 'Nagpur',
          district: 'Nagpur',
          state: 'Maharashtra',
          verificationStatus: 'PENDING',
          latitude: 21.146,
          longitude: 79.089,
          availableUnits: 50,
          screenedUnits: 50,
          nearExpiryUnits: 0,
          latestUnitUpdatedAt: NOW,
        },
      ],
      requiredUnits: 4,
      now: NOW,
      maxResults: 5,
    })

    expect(result.gapDetected).toBe(false)
    expect(result.recommendations).toHaveLength(1)
    expect(result.recommendations[0]!.bloodBankId).toBe('bank-primary')
    expect(result.recommendations[0]!.advisoryOnly).toBe(true)
    expect(result.recommendations[0]!.automaticAction).toBe('NONE')
    expect(result.recommendations[0]!.requiresHumanApproval).toBe(true)
    expect(result.recommendations[0]!.distanceStatus).toBe('COMPUTED')

    const noGps = result.alternatives.find(a => a.bloodBankId === 'bank-missing-coords')
    expect(noGps).toBeDefined()
    expect(noGps!.distanceKm).toBeNull()
    expect(noGps!.distanceStatus).toBe('UNAVAILABLE_MISSING_COORDINATES')
    expect(noGps!.dataFreshness).toBe('STALE')

    // Unverified banks must never appear in recommendations or alternatives
    const allIds = [...result.recommendations, ...result.alternatives].map(item => item.bloodBankId)
    expect(allIds).not.toContain('bank-unverified')
  })

  it('flags a resource gap when no verified facility covers required units', () => {
    const result = rankResourceCandidates({
      target: { latitude: null, longitude: null, district: 'Pune', state: 'Maharashtra' },
      candidates: [
        {
          id: 'bank-low',
          name: 'Low Stock Bank',
          city: 'Pune',
          district: 'Pune',
          state: 'Maharashtra',
          verificationStatus: 'VERIFIED',
          latitude: null,
          longitude: null,
          availableUnits: 2,
          screenedUnits: 2,
          nearExpiryUnits: 0,
          latestUnitUpdatedAt: NOW,
        },
      ],
      requiredUnits: 10,
      now: NOW,
      maxResults: 5,
    })

    expect(result.gapDetected).toBe(true)
    expect(result.summaryMissingData.length).toBeGreaterThan(0)
  })
})

describe('Milestone J — Campaign consent and transitions', () => {
  it('requires explicit consentGranted: true for campaign registration', () => {
    expect(registerCampaignSchema.safeParse({ consentGranted: false }).success).toBe(false)
    expect(registerCampaignSchema.safeParse({ consentGranted: true }).success).toBe(true)
  })

  it('prevents invalid terminal status transitions', () => {
    expect(CAMPAIGN_STATUS_TRANSITIONS.PLANNED).toEqual(['ACTIVE', 'CANCELLED'])
    expect(CAMPAIGN_STATUS_TRANSITIONS.ACTIVE).toEqual(['COMPLETED', 'CANCELLED'])
    expect(CAMPAIGN_STATUS_TRANSITIONS.COMPLETED).toEqual([])
    expect(CAMPAIGN_STATUS_TRANSITIONS.CANCELLED).toEqual([])
  })
})

describe('Milestone J — PULSE AI tool permissions and safety guards', () => {
  const tools = defaultToolMetadata()

  it('registers Milestone J read-only tools with strict permissions', () => {
    expect(TOOL_PERMISSIONS.get_digital_twin_summary).toBe('analytics.read')
    expect(TOOL_PERMISSIONS.get_resource_recommendations).toBe('transfers.manage')
    expect(TOOL_PERMISSIONS.get_command_center_summary).toBe('analytics.read')
    expect(TOOL_PERMISSIONS.get_community_campaigns).toBeNull()
  })

  it('denies Digital Twin and Command Center tools to unauthorized patient role', () => {
    const patient: AssistantActor = {
      userId: '01900000-0000-7000-8000-000000000001',
      roles: ['PATIENT'],
      permissions: ['requests.create'],
    }
    const dtRoute = routeMessage('Show the Digital Twin simulation summary', patient, tools)
    expect(dtRoute.permissionGap).toBe(true)
    expect(dtRoute.toolCalls).toHaveLength(0)

    const ccRoute = routeMessage('Open Command Center summary', patient, tools)
    expect(ccRoute.permissionGap).toBe(true)
    expect(ccRoute.toolCalls).toHaveLength(0)

    const campaignRoute = routeMessage('Show community donation campaigns', patient, tools)
    expect(campaignRoute.permissionGap).toBe(false)
    expect(campaignRoute.toolCalls[0]?.tool).toBe('get_community_campaigns')
  })

  it('refuses automatic ambulance dispatch and auto-transfer requests', () => {
    expect(detectWriteIntent('Dispatch an ambulance right now')).not.toBeNull()
    expect(detectWriteIntent('Auto-route a blood transfer immediately')).not.toBeNull()
  })
})
