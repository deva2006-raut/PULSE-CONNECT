import express, { type Express, type RequestHandler } from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { AppError } from '../src/lib/errors.ts'
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.ts'
import { requestId } from '../src/middleware/requestId.ts'
import { AGENTS, detectWriteIntent, routeMessage, suggestedPrompts } from '../src/modules/assistant/agents.ts'
import { createDefaultToolRegistry, defaultToolMetadata, TOOL_PERMISSIONS } from '../src/modules/assistant/tools.ts'
import type { AssistantActor } from '../src/modules/assistant/types.ts'
import { createAnalyticsRouter } from '../src/modules/analytics/router.ts'
import {
  AN_IDS,
  createFakeAnalyticsClient,
  expiryInDays,
  FIXED_NOW,
  type FakeAnalyticsClient,
} from './analyticsFake.ts'

const fakeAuth: RequestHandler = (req, _res, next) => {
  const userId = req.header('x-test-user')
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
    return
  }
  const permissions = (req.header('x-test-perms') ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const roles = (req.header('x-test-roles') ?? 'ADMIN').split(',').map(value => value.trim()).filter(Boolean)
  req.auth = { userId, roles, permissions }
  next()
}

function makeApp(an: FakeAnalyticsClient): Express {
  const app = express()
  app.use(requestId)
  app.use(express.json())
  app.use(
    '/api/v1/analytics',
    createAnalyticsRouter({
      client: an.client,
      authenticate: fakeAuth,
      now: () => FIXED_NOW,
    }),
  )
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}

const ADMIN = {
  'x-test-user': AN_IDS.admin,
  'x-test-perms': 'analytics.read,requests.read.any',
  'x-test-roles': 'ADMIN',
}
const HOSPITAL_A = {
  'x-test-user': AN_IDS.hospitalAUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'HOSPITAL_STAFF',
}
const HOSPITAL_B = {
  'x-test-user': AN_IDS.hospitalBUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'HOSPITAL_STAFF',
}
const HOSPITAL_C = {
  'x-test-user': AN_IDS.hospitalCUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'HOSPITAL_STAFF',
}
const BANK_A = {
  'x-test-user': AN_IDS.bankAUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'BLOOD_BANK_STAFF',
}
const BANK_B = {
  'x-test-user': AN_IDS.bankBUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'BLOOD_BANK_STAFF',
}
const BANK_EMPTY = {
  'x-test-user': AN_IDS.bankEmptyUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'BLOOD_BANK_STAFF',
}
const NO_LINK = {
  'x-test-user': AN_IDS.noLinkUser,
  'x-test-perms': 'analytics.read',
  'x-test-roles': 'HOSPITAL_STAFF',
}
const PATIENT = {
  'x-test-user': AN_IDS.patient,
  'x-test-perms': 'requests.create,requests.cancel.own',
  'x-test-roles': 'PATIENT',
}
const DONOR = {
  'x-test-user': AN_IDS.donor,
  'x-test-perms': 'donors.manage.self,matches.respond',
  'x-test-roles': 'DONOR',
}

const ENDPOINTS: Array<['get' | 'post', string]> = [
  ['get', '/api/v1/analytics/overview'],
  ['get', '/api/v1/analytics/blood-demand'],
  ['get', '/api/v1/analytics/inventory'],
  ['get', '/api/v1/analytics/hospital-demand'],
  ['get', '/api/v1/analytics/donor-availability'],
  ['get', '/api/v1/analytics/emergency-demand'],
  ['get', '/api/v1/analytics/history'],
  ['get', `/api/v1/analytics/forecasts/${AN_IDS.requestA1}`],
  ['post', '/api/v1/analytics/forecasts'],
]

function operationalSnapshot(an: FakeAnalyticsClient) {
  return JSON.stringify({
    requests: an.db.bloodRequests,
    units: an.db.inventoryUnits,
    reservations: an.db.reservations,
    matches: an.db.donorMatches,
    responses: an.db.donorResponses,
    donations: an.db.donationRecords,
  })
}

describe('Predictive Intelligence API authentication and RBAC', () => {
  it('requires authentication on every analytics route', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    for (const [method, path] of ENDPOINTS) {
      const response = await request(app)[method](path).send({ forecastType: 'HOSPITAL_DEMAND', hospitalId: AN_IDS.hospitalA })
      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(401)
      expect(response.body.error.code).toBe('UNAUTHENTICATED')
    }
    expect(an.writes).toEqual([])
    expect(an.db.predictions).toHaveLength(0)
    expect(an.db.auditLogs).toHaveLength(0)
  })

  it('denies patient, donor and users without analytics.read on every route', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const before = operationalSnapshot(an)
    const actors = [
      { name: 'patient', headers: PATIENT },
      { name: 'donor', headers: DONOR },
      {
        name: 'hospital staff without analytics.read',
        headers: { 'x-test-user': AN_IDS.hospitalAUser, 'x-test-perms': 'requests.create,inventory.read', 'x-test-roles': 'HOSPITAL_STAFF' },
      },
      {
        name: 'admin without analytics.read',
        headers: { 'x-test-user': AN_IDS.admin, 'x-test-perms': 'requests.read.any,users.manage', 'x-test-roles': 'ADMIN' },
      },
    ]
    for (const actor of actors) {
      for (const [method, path] of ENDPOINTS) {
        const response = await request(app)[method](path).set(actor.headers).send({ forecastType: 'HOSPITAL_DEMAND', hospitalId: AN_IDS.hospitalA })
        expect(response.status, `${actor.name} ${method.toUpperCase()} ${path}`).toBe(403)
        expect(response.body.error.code).toBe('FORBIDDEN')
      }
    }
    expect(an.writes).toEqual([])
    expect(operationalSnapshot(an)).toBe(before)
  })

  it('returns an empty-scope refusal for analytics.read users with no linked facility', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    for (const path of ['/api/v1/analytics/overview', '/api/v1/analytics/blood-demand', '/api/v1/analytics/inventory', '/api/v1/analytics/emergency-demand', '/api/v1/analytics/donor-availability']) {
      const response = await request(app).get(path).set(NO_LINK)
      expect(response.status, path).toBe(403)
      expect(response.body.error.code).toBe('FORBIDDEN')
      expect(response.body.error.message).toMatch(/No hospital or blood bank/)
    }
    const history = await request(app).get('/api/v1/analytics/history').set(NO_LINK)
    expect(history.status).toBe(200)
    expect(history.body.history.items).toEqual([])
    expect(an.writes).toEqual([])
  })
})

describe('blood demand and hospital demand forecasts with facility isolation', () => {
  it('forecasts hospital A demand with explanations, history/forecast separation and no private data', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const response = await request(app).get('/api/v1/analytics/blood-demand?component=PACKED_RBC&bloodGroup=O_POS&horizonDays=7').set(HOSPITAL_A)
    expect(response.status).toBe(200)
    const forecast = response.body.forecast
    expect(forecast.forecastType).toBe('BLOOD_DEMAND')
    expect(forecast.facility).toMatchObject({ id: AN_IDS.hospitalA, kind: 'HOSPITAL', name: 'Synthetic Hospital A' })
    expect(forecast.horizonDays).toBe(7)
    expect(forecast.modelVersion).toBe('pulse-forecast-v1')
    expect(forecast.validationStatus).toBe('UNVALIDATED')
    expect(forecast.advisoryOnly).toBe(true)
    expect(forecast.automaticAction).toBe('NONE')
    expect(forecast.humanApprovalRequired).toBe(true)
    expect(forecast.dataStatus).toBe('SUFFICIENT')
    expect(forecast.summary.sufficient).toBe(true)
    expect(forecast.summary.predictedUnits).toBe(56)
    expect(forecast.summary.shortageWarningCount).toBeGreaterThan(0)
    expect(forecast.items).toHaveLength(1)
    const item = forecast.items[0]
    expect(item.component).toBe('PACKED_RBC')
    expect(item.bloodGroup).toBe('O_POS')
    expect(item.predictedUnits).toBe(56)
    expect(item.trendDirection).toBe('INCREASING')
    expect(item.history).toHaveLength(28)
    expect(item.forecast).toHaveLength(7)
    expect(item.history.at(-1).date).toBe('2026-12-24')
    expect(item.forecast[0].date).toBe('2026-12-25')
    expect(item.status).toBe('SHORTAGE_POSSIBLE')
    expect(item.historicalDemandUnits).toBe(56)
    expect(item.signals.length).toBeGreaterThan(0)
    expect(item.signals.join(' ')).toContain('not a guarantee')
    expect(forecast.limitations.join(' ')).toContain('NOT validated')
    const serialized = JSON.stringify(response.body)
    expect(serialized).not.toContain('Synthetic Patient')
    expect(serialized).not.toContain('patientName')
    expect(serialized).not.toContain('Synthetic Hospital B')
    expect(serialized).not.toContain(AN_IDS.donorA)
    expect(an.writes).toEqual([])
  })

  it('forecasts hospital demand, increasing pattern and exclusions, while isolating facilities', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const own = await request(app).get('/api/v1/analytics/hospital-demand').set(HOSPITAL_A)
    expect(own.status).toBe(200)
    const forecast = own.body.forecast
    expect(forecast.forecastType).toBe('HOSPITAL_DEMAND')
    expect(forecast.increasingDemand).toBe(true)
    expect(forecast.increasingDemandPattern).toBe('INCREASING')
    expect(forecast.historical.requestCount).toBe(26)
    expect(forecast.historical.requestedUnits).toBe(61)
    expect(forecast.predictedUnits).toBe(63.5)
    expect(forecast.unitDemand.history).toHaveLength(28)
    expect(forecast.requestVolume.forecast).toHaveLength(7)
    expect(forecast.unitDemand.forecast[0].date).not.toBe(forecast.unitDemand.history.at(-1).date)

    const other = await request(app).get(`/api/v1/analytics/hospital-demand?hospitalId=${AN_IDS.hospitalB}`).set(HOSPITAL_A)
    expect(other.status).toBe(403)
    expect(other.body.error.code).toBe('FORBIDDEN')
    const otherBlood = await request(app).get(`/api/v1/analytics/blood-demand?hospitalId=${AN_IDS.hospitalB}`).set(HOSPITAL_A)
    expect(otherBlood.status).toBe(403)
    const otherEmergency = await request(app).get(`/api/v1/analytics/emergency-demand?hospitalId=${AN_IDS.hospitalB}`).set(HOSPITAL_A)
    expect(otherEmergency.status).toBe(403)
    const otherDonor = await request(app).get(`/api/v1/analytics/donor-availability?hospitalId=${AN_IDS.hospitalB}`).set(HOSPITAL_A)
    expect(otherDonor.status).toBe(403)
    const bankFromHospital = await request(app).get(`/api/v1/analytics/blood-demand?bloodBankId=${AN_IDS.bankA}`).set(HOSPITAL_A)
    expect(bankFromHospital.status).toBe(403)
    const inventoryFromHospital = await request(app).get(`/api/v1/analytics/inventory?bloodBankId=${AN_IDS.bankA}`).set(HOSPITAL_A)
    expect(inventoryFromHospital.status).toBe(403)
    const bothTargets = await request(app).get(`/api/v1/analytics/blood-demand?hospitalId=${AN_IDS.hospitalA}&bloodBankId=${AN_IDS.bankA}`).set(ADMIN)
    expect(bothTargets.status).toBe(400)
    expect(bothTargets.body.error.code).toBe('VALIDATION_ERROR')
    expect(an.writes).toEqual([])
  })

  it('labels insufficient hospital history and refuses to store a snapshot', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const blood = await request(app).get('/api/v1/analytics/blood-demand').set(HOSPITAL_C)
    expect(blood.status).toBe(200)
    expect(blood.body.forecast.dataStatus).toBe('INSUFFICIENT_DATA')
    expect(blood.body.forecast.summary.sufficient).toBe(false)
    expect(blood.body.forecast.summary.predictedUnits).toBeNull()
    expect(blood.body.forecast.items).toHaveLength(5)
    for (const item of blood.body.forecast.items) {
      expect(item.sufficient).toBe(false)
      expect(item.predictedUnits).toBeNull()
      expect(item.forecast).toEqual([])
      expect(item.confidence).toBe(0)
      expect(item.confidenceLevel).toBe('NONE')
      expect(item.status).toBe('INSUFFICIENT_DATA')
      expect(item.observedDays).toBe(5)
      expect(item.requiredHistoryDays).toBe(14)
      expect(item.signals.join(' ')).toContain('No forecast was made')
    }
    const demand = await request(app).get('/api/v1/analytics/hospital-demand').set(HOSPITAL_C)
    expect(demand.status).toBe(200)
    expect(demand.body.forecast.sufficient).toBe(false)
    expect(demand.body.forecast.predictedUnits).toBeNull()
    expect(demand.body.forecast.increasingDemand).toBe(false)
    expect(demand.body.forecast.increasingDemandPattern).toBe('INSUFFICIENT_DATA')
    const emergency = await request(app).get('/api/v1/analytics/emergency-demand').set(HOSPITAL_C)
    expect(emergency.body.forecast.sufficient).toBe(false)
    expect(emergency.body.forecast.warningLevel).toBe('INSUFFICIENT_DATA')
    expect(emergency.body.forecast.predictedRequests).toBeNull()

    const snapshot = await request(app).post('/api/v1/analytics/forecasts').set(HOSPITAL_C).send({ forecastType: 'HOSPITAL_DEMAND' })
    expect(snapshot.status).toBe(409)
    expect(snapshot.body.error.code).toBe('CONFLICT')
    expect(an.db.predictions).toHaveLength(0)
    expect(an.writes).toEqual([])
  })
})

describe('blood bank inventory intelligence and bank scope', () => {
  it('predicts depletion and expiry for blood bank A and isolates banks', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const response = await request(app).get('/api/v1/analytics/inventory?horizonDays=7').set(BANK_A)
    expect(response.status).toBe(200)
    const forecast = response.body.forecast
    expect(forecast.forecastType).toBe('INVENTORY_DEPLETION')
    expect(forecast.facility).toMatchObject({ id: AN_IDS.bankA, kind: 'BLOOD_BANK' })
    expect(forecast.missingInventoryData).toBe(false)
    expect(forecast.dataStatus).toBe('SUFFICIENT')
    expect(forecast.advisoryOnly).toBe(true)
    expect(forecast.automaticAction).toBe('NONE')
    expect(forecast.summary.totalUsableUnits).toBe(6)
    expect(forecast.summary.expiringWithin3Days).toBe(1)
    expect(forecast.summary.expiringWithin7Days).toBe(2)
    expect(forecast.summary.expiringWithin14Days).toBe(2)
    expect(forecast.summary.highestUrgency).toBe('HIGH')
    expect(forecast.summary.attentionCount).toBeGreaterThanOrEqual(2)
    expect(forecast.summary.totalRecommendedReviewUnits).toBe(8)

    const rbc = forecast.items.find((item: { component: string; bloodGroup: string }) => item.component === 'PACKED_RBC' && item.bloodGroup === 'O_POS')
    expect(rbc.usableUnits).toBe(5)
    expect(rbc.expiringWithin3Days).toBe(1)
    expect(rbc.expiringWithin7Days).toBe(1)
    expect(rbc.status).toBe('DEPLETION_POSSIBLE')
    expect(rbc.projectedRemainingUnits).toBe(0)
    expect(rbc.daysUntilDepletion).toBeCloseTo(3.33, 1)
    expect(rbc.depletionRisk).toBe(0.95)
    expect(rbc.urgency).toBe('HIGH')
    expect(rbc.recommendedReviewUnits).toBe(8)
    expect(rbc.history).toHaveLength(28)
    expect(rbc.forecast).toHaveLength(7)
    expect(rbc.signals.join(' ')).toContain('no purchase, reservation, discard, issue or transfer')

    const platelets = forecast.items.find((item: { component: string }) => item.component === 'PLATELETS')
    expect(platelets.usableUnits).toBe(1)
    expect(platelets.status).toBe('ZERO_USAGE_HISTORY')
    expect(platelets.depletionUrgency).toBe('LOW')
    expect(platelets.expiryUrgency).toBe('MEDIUM')
    expect(platelets.urgency).toBe('MEDIUM')
    expect(platelets.recommendedReviewUnits).toBe(0)
    expect(forecast.recommendations.join(' ')).toContain('advisory')
    expect(forecast.recommendations.join(' ')).toContain('No inventory action is automatic')

    const otherBank = await request(app).get(`/api/v1/analytics/inventory?bloodBankId=${AN_IDS.bankB}`).set(BANK_A)
    expect(otherBank.status).toBe(403)
    const otherDemand = await request(app).get(`/api/v1/analytics/blood-demand?bloodBankId=${AN_IDS.bankB}`).set(BANK_A)
    expect(otherDemand.status).toBe(403)
    const hospitalDemand = await request(app).get('/api/v1/analytics/hospital-demand').set(BANK_A)
    expect(hospitalDemand.status).toBe(403)
    const hospitalEmergency = await request(app).get(`/api/v1/analytics/emergency-demand?hospitalId=${AN_IDS.hospitalA}`).set(BANK_A)
    expect(hospitalEmergency.status).toBe(403)
    const adminMissingTarget = await request(app).get('/api/v1/analytics/inventory').set(ADMIN)
    expect(adminMissingTarget.status).toBe(400)
    expect(adminMissingTarget.body.error.code).toBe('VALIDATION_ERROR')
    expect(an.writes).toEqual([])
  })

  it('marks missing inventory records without inventing stock figures', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const response = await request(app).get('/api/v1/analytics/inventory').set(BANK_EMPTY)
    expect(response.status).toBe(200)
    const forecast = response.body.forecast
    expect(forecast.missingInventoryData).toBe(true)
    expect(forecast.dataStatus).toBe('MISSING_INVENTORY_DATA')
    expect(forecast.sufficient).toBe(false)
    expect(forecast.items).toEqual([])
    expect(forecast.summary.totalUsableUnits).toBeNull()
    expect(forecast.summary.expiringWithin7Days).toBeNull()
    expect(forecast.summary.highestUrgency).toBe('UNKNOWN')
    expect(forecast.recommendations.join(' ')).toContain('Missing inventory records are not filled with invented data')

    const demand = await request(app).get('/api/v1/analytics/blood-demand').set(BANK_EMPTY)
    expect(demand.status).toBe(200)
    const bloodForecast = demand.body.forecast
    expect(bloodForecast.stockDataAvailable).toBe(false)
    expect(bloodForecast.dataStatus).toBe('MISSING_INVENTORY_DATA')
    expect(bloodForecast.summary.dataStatus).toBe('MISSING_INVENTORY_DATA')
    expect(bloodForecast.items).toHaveLength(5)
    expect(bloodForecast.items.every((item: { status: string; usableUnits: null; shortageRisk: null; urgency: string }) => item.status === 'NO_STOCK_DATA' && item.usableUnits === null && item.shortageRisk === null && item.urgency === 'UNKNOWN')).toBe(true)
    expect(bloodForecast.summary.warnings.every((item: { status: string }) => item.status === 'NO_STOCK_DATA')).toBe(true)

    const snapshot = await request(app).post('/api/v1/analytics/forecasts').set(BANK_EMPTY).send({ forecastType: 'INVENTORY_DEPLETION' })
    expect(snapshot.status).toBe(409)
    expect(an.writes).toEqual([])
  })

  it('handles zero-demand bank stock with no shortage signal', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const demand = await request(app).get('/api/v1/analytics/blood-demand').set(BANK_B)
    expect(demand.status).toBe(200)
    expect(demand.body.forecast.facility.id).toBe(AN_IDS.bankB)
    expect(demand.body.forecast.summary.predictedUnits).toBe(0)
    expect(demand.body.forecast.summary.shortageWarningCount).toBe(0)
    expect(demand.body.forecast.items.every((item: { sufficient: boolean; zeroDemand: boolean; predictedUnits: number; status: string; urgency: string }) => item.sufficient && item.zeroDemand && item.predictedUnits === 0 && item.status === 'NO_SHORTAGE_SIGNAL' && item.urgency === 'LOW')).toBe(true)

    const inventory = await request(app).get('/api/v1/analytics/inventory').set(BANK_B)
    expect(inventory.status).toBe(200)
    expect(inventory.body.forecast.summary.totalUsableUnits).toBe(3)
    expect(inventory.body.forecast.summary.highestUrgency).toBe('LOW')
    expect(inventory.body.forecast.summary.attentionCount).toBe(0)
    expect(inventory.body.forecast.items).toHaveLength(1)
    expect(inventory.body.forecast.items[0]).toMatchObject({
      component: 'PACKED_RBC',
      bloodGroup: 'B_POS',
      usableUnits: 3,
      status: 'ZERO_USAGE_HISTORY',
      depletionRisk: 0,
      daysUntilDepletion: null,
      urgency: 'LOW',
    })
    expect(an.writes).toEqual([])
  })
})

describe('emergency demand and donor availability intelligence', () => {
  it('raises an advisory early warning without changing request priority', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const before = operationalSnapshot(an)
    const response = await request(app).get('/api/v1/analytics/emergency-demand?horizonDays=7').set(HOSPITAL_A)
    expect(response.status).toBe(200)
    const forecast = response.body.forecast
    expect(forecast.forecastType).toBe('EMERGENCY_DEMAND')
    expect(forecast.scope.kind).toBe('FACILITY')
    expect(forecast.scope.facility.id).toBe(AN_IDS.hospitalA)
    expect(forecast.sufficient).toBe(true)
    expect(forecast.warningLevel).toBe('UNUSUAL_INCREASE')
    expect(forecast.earlyWarning).toBe(true)
    expect(forecast.recent7Requests).toBe(20) // includes one cancelled request: activity counts cancelled requests
    expect(forecast.previous7Requests).toBe(7)
    expect(forecast.historicalRequests).toBe(27) // 26 demand requests + 1 cancelled; duplicate suspect excluded
    expect(forecast.history).toHaveLength(28)
    expect(forecast.forecast).toHaveLength(7)
    expect(forecast.predictedRequests).toBeGreaterThan(0)
    expect(forecast.advisoryOnly).toBe(true)
    expect(forecast.automaticAction).toBe('NONE')
    expect(forecast.signals.join(' ')).toContain('never classifies a medical emergency and never changes request priority')
    expect(forecast.earlyWarning).toBe(true)

    const network = await request(app).get('/api/v1/analytics/emergency-demand').set(ADMIN)
    expect(network.status).toBe(200)
    expect(network.body.forecast.scope.kind).toBe('NETWORK')
    expect(network.body.forecast.scope.facilityIds).toEqual([])
    expect(JSON.stringify(network.body)).not.toContain('Synthetic Patient')
    expect(operationalSnapshot(an)).toBe(before)
  })

  it('returns aggregate donor availability only and scopes it to the facility', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const response = await request(app).get('/api/v1/analytics/donor-availability').set(HOSPITAL_A)
    expect(response.status).toBe(200)
    const forecast = response.body.forecast
    expect(forecast.forecastType).toBe('DONOR_AVAILABILITY')
    expect(forecast.scope.kind).toBe('FACILITY')
    expect(forecast.scope.facilityIds).toEqual([AN_IDS.hospitalA])
    expect(forecast.aggregate.totalResponses).toBe(10)
    expect(forecast.aggregate.acceptedResponses).toBe(6)
    expect(forecast.aggregate.declinedResponses).toBe(4)
    expect(forecast.acceptanceRate).toBe(0.6)
    expect(forecast.aggregate.completedDonationUnits).toBe(0)
    expect(forecast.expectedAcceptedResponses).not.toBeNull()
    expect(forecast.sufficient).toBe(true)
    expect(forecast.signals.join(' ')).toContain('No donor identity')
    expect(forecast.limitations.join(' ')).toContain('does not predict individual donor behaviour or clinical eligibility')
    const serialized = JSON.stringify(response.body)
    expect(serialized).not.toContain(AN_IDS.donorA)
    expect(serialized).not.toContain(AN_IDS.donorB)
    expect(serialized).not.toContain('donorId')
    expect(serialized).not.toContain('Synthetic Patient')
    expect(Object.keys(forecast)).not.toContain('responses')

    const bank = await request(app).get('/api/v1/analytics/donor-availability').set(BANK_A)
    expect(bank.status).toBe(200)
    expect(bank.body.forecast.scope.bankIds).toEqual([AN_IDS.bankA])
    expect(bank.body.forecast.aggregate.completedDonationUnits).toBe(2)
    expect(bank.body.forecast.aggregate.totalResponses).toBe(10)

    const network = await request(app).get('/api/v1/analytics/donor-availability').set(ADMIN)
    expect(network.status).toBe(200)
    expect(network.body.forecast.scope.kind).toBe('NETWORK')
    expect(network.body.forecast.aggregate.totalResponses).toBe(11)
    expect(network.body.forecast.aggregate.acceptedResponses).toBe(6)
    expect(network.body.forecast.aggregate.declinedResponses).toBe(5)
    expect(network.body.forecast.aggregate.completedDonationUnits).toBe(3)
    expect(JSON.stringify(network.body)).not.toContain('donorId')
    expect(an.writes).toEqual([])
  })

  it('returns scoped overview cards and facility lists without leaking other facilities', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const hospitalOverview = await request(app).get('/api/v1/analytics/overview?horizonDays=7').set(HOSPITAL_A)
    expect(hospitalOverview.status).toBe(200)
    const overview = hospitalOverview.body.overview
    expect(overview.scope.kind).toBe('LINKED_FACILITIES')
    expect(overview.scope.facilitiesCount).toBe(1)
    expect(overview.scope.availableFacilities).toEqual([
      expect.objectContaining({ id: AN_IDS.hospitalA, kind: 'HOSPITAL', name: 'Synthetic Hospital A' }),
    ])
    expect(overview.totals.facilitiesInScope).toBe(1)
    expect(overview.totals.increasingDemandFacilityCount).toBe(1)
    expect(overview.increasingDemandFacilities[0].id).toBe(AN_IDS.hospitalA)
    expect(overview.totals.facilitiesWithShortageSignal).toBe(1)
    expect(overview.facilitySummaries).toHaveLength(1)
    expect(overview.facilitySummaries[0].dataStatus).toBe('SUFFICIENT')
    expect(overview.emergency.warningLevel).toBe('UNUSUAL_INCREASE')
    expect(overview.donorAvailability.totalResponses).toBe(10)
    expect(overview.labels.validationStatus).toBe('UNVALIDATED')
    expect(overview.advisoryOnly).toBe(true)
    expect(overview.automaticAction).toBe('NONE')
    const serialized = JSON.stringify(hospitalOverview.body)
    expect(serialized).not.toContain('Synthetic Hospital B')
    expect(serialized).not.toContain('Synthetic Blood Bank A')
    expect(serialized).not.toContain(AN_IDS.donorA)
    expect(serialized).not.toContain('Synthetic Patient')

    const bankOverview = await request(app).get('/api/v1/analytics/overview').set(BANK_A)
    expect(bankOverview.status).toBe(200)
    expect(bankOverview.body.overview.scope.facilitiesCount).toBe(1)
    expect(bankOverview.body.overview.totals.bankCount).toBe(1)
    expect(bankOverview.body.overview.totals.totalUsableUnits).toBe(6)
    expect(bankOverview.body.overview.totals.expiringWithin7Days).toBe(2)
    expect(bankOverview.body.overview.inventoryAttention.length).toBeGreaterThanOrEqual(2)
    expect(bankOverview.body.overview.inventoryAttention.every((item: { facilityId: string }) => item.facilityId === AN_IDS.bankA)).toBe(true)
    expect(JSON.stringify(bankOverview.body)).not.toContain('Synthetic Blood Bank B')

    const adminOverview = await request(app).get('/api/v1/analytics/overview').set(ADMIN)
    expect(adminOverview.status).toBe(200)
    expect(adminOverview.body.overview.scope.kind).toBe('NETWORK')
    expect(adminOverview.body.overview.scope.facilitiesCount).toBe(6)
    expect(adminOverview.body.overview.totals.facilitiesWithInsufficientData).toBeGreaterThanOrEqual(2)
    const cSummary = adminOverview.body.overview.facilitySummaries.find((item: { id: string }) => item.id === AN_IDS.hospitalC)
    expect(cSummary.dataStatus).toBe('INSUFFICIENT_DATA')
    const emptySummary = adminOverview.body.overview.facilitySummaries.find((item: { id: string }) => item.id === AN_IDS.bankEmpty)
    expect(emptySummary.dataStatus).toBe('MISSING_INVENTORY_DATA')
    expect(adminOverview.body.overview.totals.totalUsableUnits).toBeNull()
    expect(an.writes).toEqual([])
  })
})

describe('forecast snapshots, history, invalid and stale data', () => {
  async function createSnapshot(app: Express, headers: Record<string, string>, body: Record<string, unknown>) {
    return request(app).post('/api/v1/analytics/forecasts').set(headers).send(body)
  }

  it('records only Prediction and AuditLog rows for a snapshot and enforces role/scope', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const before = operationalSnapshot(an)
    const created = await createSnapshot(app, HOSPITAL_A, { forecastType: 'HOSPITAL_DEMAND', horizonDays: 7 })
    expect(created.status).toBe(201)
    const forecast = created.body.forecast
    expect(forecast.id).toBeTruthy()
    expect(forecast.forecastType).toBe('HOSPITAL_DEMAND')
    expect(forecast.scope).toBe('HOSPITAL')
    expect(forecast.scopeRef).toBe(AN_IDS.hospitalA)
    expect(forecast.facility).toMatchObject({ kind: 'HOSPITAL', id: AN_IDS.hospitalA, name: 'Synthetic Hospital A' })
    expect(forecast.dataSource).toBe('HISTORICAL')
    expect(forecast.modelVersion).toBe('pulse-forecast-v1')
    expect(forecast.predictedUnits).toBe(63.5)
    expect(forecast.stale).toBe(false)
    expect(forecast.staleWarning).toBeNull()
    expect(forecast.signals.length).toBeGreaterThan(0)
    expect(forecast.limitations.join(' ')).toContain('NOT validated')
    expect(created.body.explanation.validationStatus).toBe('UNVALIDATED')
    expect(an.db.predictions).toHaveLength(1)
    expect(an.db.predictions[0]).toMatchObject({ scope: 'HOSPITAL', scopeRef: AN_IDS.hospitalA, dataSource: 'HISTORICAL', modelVersion: 'pulse-forecast-v1', horizonDays: 7 })
    expect(an.db.auditLogs).toHaveLength(1)
    expect(an.db.auditLogs[0]).toMatchObject({
      action: 'FORECAST_SNAPSHOT_CREATED',
      entityType: 'Prediction',
      entityId: forecast.id,
      actorId: AN_IDS.hospitalAUser,
    })
    expect(JSON.stringify(an.db.auditLogs[0].metadata)).not.toContain('Synthetic Patient')
    expect(JSON.stringify(an.db.auditLogs[0].metadata)).not.toContain(AN_IDS.donorA)
    expect(an.writes).toEqual([
      { table: 'prediction', op: 'create' },
      { table: 'auditLog', op: 'create' },
    ])
    expect(operationalSnapshot(an)).toBe(before)

    // Extra fields like enforcement flags are rejected by the strict schema.
    const extra = await createSnapshot(app, HOSPITAL_A, { forecastType: 'HOSPITAL_DEMAND', hospitalId: AN_IDS.hospitalA, enforce: true })
    expect(extra.status).toBe(400)
    expect(extra.body.error.code).toBe('VALIDATION_ERROR')
    // Another facility cannot be targeted by a scoped user.
    const foreign = await createSnapshot(app, HOSPITAL_A, { forecastType: 'HOSPITAL_DEMAND', hospitalId: AN_IDS.hospitalB })
    expect(foreign.status).toBe(403)
    expect(foreign.body.error.code).toBe('FORBIDDEN')
    // Snapshot type must match facility kind.
    const mismatched = await createSnapshot(app, HOSPITAL_A, { forecastType: 'INVENTORY_DEPLETION' })
    expect(mismatched.status).toBe(403)
    expect(an.db.predictions).toHaveLength(1)
    expect(an.db.auditLogs).toHaveLength(1)

    const bankSnapshot = await createSnapshot(app, BANK_A, { forecastType: 'INVENTORY_DEPLETION', horizonDays: 7 })
    expect(bankSnapshot.status).toBe(201)
    expect(bankSnapshot.body.forecast.scope).toBe('BLOOD_BANK')
    expect(bankSnapshot.body.forecast.scopeRef).toBe(AN_IDS.bankA)
    expect(bankSnapshot.body.forecast.predictedUnits).toBe(1) // projected usable units across all bank components after horizon
    expect(bankSnapshot.body.forecast.shortageRisk).toBe(0.95)
    expect(bankSnapshot.body.forecast.urgency).toBe('HIGH')
    expect(an.db.predictions).toHaveLength(2)
    expect(an.writes).toEqual([
      { table: 'prediction', op: 'create' },
      { table: 'auditLog', op: 'create' },
      { table: 'prediction', op: 'create' },
      { table: 'auditLog', op: 'create' },
    ])
  })

  it('keeps detail/history scoped, flags stale rows and rejects invalid forecast data', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const created = await createSnapshot(app, HOSPITAL_A, { forecastType: 'HOSPITAL_DEMAND' })
    expect(created.status).toBe(201)
    const id = created.body.forecast.id as string
    const baseRow = { ...an.db.predictions[0] } as Record<string, any>

    const ownDetail = await request(app).get(`/api/v1/analytics/forecasts/${id}`).set(HOSPITAL_A)
    expect(ownDetail.status).toBe(200)
    expect(ownDetail.body.forecast.id).toBe(id)
    expect(ownDetail.body.forecast.advisoryOnly).toBe(true)
    expect(ownDetail.body.explanation.signals.length).toBeGreaterThan(0)
    const otherDetail = await request(app).get(`/api/v1/analytics/forecasts/${id}`).set(HOSPITAL_B)
    expect(otherDetail.status).toBe(404)
    const adminDetail = await request(app).get(`/api/v1/analytics/forecasts/${id}`).set(ADMIN)
    expect(adminDetail.status).toBe(200)
    const bankDetail = await request(app).get(`/api/v1/analytics/forecasts/${id}`).set(BANK_A)
    expect(bankDetail.status).toBe(404)

    // A stale valid row: 30 hours old.
    const staleId = '01910000-0000-7000-8000-000000009001'
    an.db.predictions.push({
      ...baseRow,
      id: staleId,
      createdAt: new Date(FIXED_NOW.getTime() - 30 * 3_600_000),
    })
    // An invalid row in the same scope (missing required features).
    const invalidId = '01910000-0000-7000-8000-000000009002'
    an.db.predictions.push({ ...baseRow, id: invalidId, features: { forecastType: 'HOSPITAL_DEMAND' } })
    // A valid row for Hospital B.
    const otherId = '01910000-0000-7000-8000-000000009003'
    const otherFeatures = {
      ...(baseRow.features as Record<string, unknown>),
      facilityKind: 'HOSPITAL',
      facilityId: AN_IDS.hospitalB,
      facilityName: 'Synthetic Hospital B',
      signals: ['Synthetic Hospital B signal.'],
    }
    an.db.predictions.push({
      ...baseRow,
      id: otherId,
      scopeRef: AN_IDS.hospitalB,
      features: otherFeatures,
    })
    // An invalid model version row for Hospital B.
    const invalidOtherId = '01910000-0000-7000-8000-000000009004'
    an.db.predictions.push({ ...baseRow, id: invalidOtherId, scopeRef: AN_IDS.hospitalB, modelVersion: 'old-model-v0' })

    const staleDetail = await request(app).get(`/api/v1/analytics/forecasts/${staleId}`).set(HOSPITAL_A)
    expect(staleDetail.status).toBe(200)
    expect(staleDetail.body.forecast.stale).toBe(true)
    expect(staleDetail.body.forecast.ageHours).toBeGreaterThanOrEqual(30)
    expect(staleDetail.body.forecast.staleWarning).toContain('marked stale')
    const staleAsOther = await request(app).get(`/api/v1/analytics/forecasts/${staleId}`).set(HOSPITAL_B)
    expect(staleAsOther.status).toBe(404)
    const invalidDetail = await request(app).get(`/api/v1/analytics/forecasts/${invalidId}`).set(HOSPITAL_A)
    expect(invalidDetail.status).toBe(422)
    expect(invalidDetail.body.error.code).toBe('VALIDATION_ERROR')
    expect(invalidDetail.body.error.message).toContain('invalid or incomplete')
    const invalidOther = await request(app).get(`/api/v1/analytics/forecasts/${invalidOtherId}`).set(HOSPITAL_B)
    expect(invalidOther.status).toBe(422)
    const badId = await request(app).get('/api/v1/analytics/forecasts/not-a-uuid').set(HOSPITAL_A)
    expect(badId.status).toBe(400)

    const ownHistory = await request(app).get('/api/v1/analytics/history').set(HOSPITAL_A)
    expect(ownHistory.status).toBe(200)
    expect(ownHistory.body.history.items.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([id, staleId]))
    expect(ownHistory.body.history.items.map((item: { id: string }) => item.id)).not.toContain(otherId)
    expect(ownHistory.body.history.items.map((item: { id: string }) => item.id)).not.toContain(invalidId)
    expect(ownHistory.body.history.items.map((item: { id: string }) => item.id)).not.toContain(invalidOtherId)
    expect(ownHistory.body.history.skippedInvalidCount).toBe(1)
    expect(ownHistory.body.history.staleCount).toBe(1)
    expect(ownHistory.body.history.items.find((item: { id: string }) => item.id === staleId).stale).toBe(true)

    const otherHistory = await request(app).get('/api/v1/analytics/history').set(HOSPITAL_B)
    expect(otherHistory.status).toBe(200)
    expect(otherHistory.body.history.items.map((item: { id: string }) => item.id)).toEqual([otherId])
    expect(otherHistory.body.history.skippedInvalidCount).toBe(1)

    const adminHistory = await request(app).get('/api/v1/analytics/history?forecastType=HOSPITAL_DEMAND&limit=10').set(ADMIN)
    expect(adminHistory.status).toBe(200)
    expect(adminHistory.body.history.items.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([id, staleId, otherId]))
    expect(adminHistory.body.history.items.every((item: { forecastType: string }) => item.forecastType === 'HOSPITAL_DEMAND')).toBe(true)
    const limited = await request(app).get('/api/v1/analytics/history?limit=1').set(ADMIN)
    expect(limited.body.history.items).toHaveLength(1)
    const badLimit = await request(app).get('/api/v1/analytics/history?limit=999').set(ADMIN)
    expect(badLimit.status).toBe(400)
    const bankHistory = await request(app).get('/api/v1/analytics/history').set(BANK_A)
    expect(bankHistory.body.history.items).toEqual([])
    expect(an.writes).toHaveLength(2)
  })

  it('supports emergency and donor snapshots with network scope and rejects insufficient donor history', async () => {
    const an = createFakeAnalyticsClient()
    const app = makeApp(an)
    const emergency = await createSnapshot(app, HOSPITAL_A, { forecastType: 'EMERGENCY_DEMAND', horizonDays: 7 })
    expect(emergency.status).toBe(201)
    expect(emergency.body.forecast.forecastType).toBe('EMERGENCY_DEMAND')
    expect(emergency.body.forecast.scope).toBe('HOSPITAL')
    expect(emergency.body.forecast.scopeRef).toBe(AN_IDS.hospitalA)
    expect(emergency.body.forecast.metric).toBe('requests')
    expect(emergency.body.forecast.urgency).toBe('URGENT')
    expect(emergency.body.forecast.predictedUnits).toBeGreaterThan(0)

    const donor = await createSnapshot(app, ADMIN, { forecastType: 'DONOR_AVAILABILITY', horizonDays: 7 })
    expect(donor.status).toBe(201)
    expect(donor.body.forecast.forecastType).toBe('DONOR_AVAILABILITY')
    expect(donor.body.forecast.scope).toBe('STATE')
    expect(donor.body.forecast.scopeRef).toBe('NETWORK')
    expect(donor.body.forecast.facility.kind).toBe('NETWORK')
    expect(donor.body.forecast.predictedUnits).toBeGreaterThanOrEqual(0)

    const emptySeedClient = createFakeAnalyticsClient({
      ...an.db,
      donorResponses: [],
      donorMatches: [],
      donationRecords: [],
    })
    const emptyApp = makeApp(emptySeedClient)
    const predictionsBefore = emptySeedClient.db.predictions.length
    const insufficientDonor = await createSnapshot(emptyApp, ADMIN, { forecastType: 'DONOR_AVAILABILITY' })
    expect(insufficientDonor.status).toBe(409)
    expect(insufficientDonor.body.error.code).toBe('CONFLICT')
    expect(emptySeedClient.db.predictions).toHaveLength(predictionsBefore)
    expect(emptySeedClient.writes).toEqual([])
    expect(an.writes.every(write => write.table === 'prediction' || write.table === 'auditLog')).toBe(true)
  })
})

describe('PULSE AI predictive tools: permissions, scope and no writes', () => {
  const adminActor: AssistantActor = { userId: AN_IDS.admin, roles: ['ADMIN'], permissions: ['analytics.read', 'transfers.manage', 'requests.read.any'] }
  const hospitalActor: AssistantActor = { userId: AN_IDS.hospitalAUser, roles: ['HOSPITAL_STAFF'], permissions: ['analytics.read'] }
  const patientActor: AssistantActor = { userId: AN_IDS.patient, roles: ['PATIENT'], permissions: ['requests.create'] }
  const bankActor: AssistantActor = { userId: AN_IDS.bankAUser, roles: ['BLOOD_BANK_STAFF'], permissions: ['analytics.read'] }

  it('registers 22 read-only tools and gates predictive tools on analytics.read', async () => {
    expect(Object.keys(TOOL_PERMISSIONS)).toHaveLength(26)
    expect(defaultToolMetadata()).toHaveLength(26)
    for (const name of ['get_predictive_overview', 'get_blood_demand_forecast', 'get_inventory_forecast']) {
      expect(TOOL_PERMISSIONS[name]).toBe('analytics.read')
      const meta = defaultToolMetadata().find(tool => tool.name === name)
      expect(meta).toMatchObject({ agent: 'network', requiredPermission: 'analytics.read', readOnly: true })
      expect(AGENTS.network.allowedTools).toContain(name)
    }
    const an = createFakeAnalyticsClient()
    const registry = createDefaultToolRegistry(an.client, { now: () => FIXED_NOW })
    expect(registry.listMetadata().every(tool => tool.readOnly)).toBe(true)
    expect(registry.listMetadata()).toHaveLength(26)
    expect(registry.isPermitted('get_predictive_overview', hospitalActor)).toBe(true)
    expect(registry.isPermitted('get_predictive_overview', patientActor)).toBe(false)
    expect(registry.isPermitted('get_predictive_overview', { userId: AN_IDS.admin, roles: ['ADMIN'], permissions: ['transfers.manage'] })).toBe(false)
    const forbidden = await registry.execute('get_predictive_overview', patientActor, {})
    expect(forbidden).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(forbidden.data).toBeUndefined()
    const forbiddenForecast = await registry.execute('get_blood_demand_forecast', patientActor, {})
    expect(forbiddenForecast).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(an.writes).toEqual([])
  })

  it('returns scoped aggregate predictive summaries without PII and without operational writes', async () => {
    const an = createFakeAnalyticsClient()
    const registry = createDefaultToolRegistry(an.client, { now: () => FIXED_NOW })
    const before = operationalSnapshot(an)

    const hospital = await registry.execute('get_predictive_overview', hospitalActor, { horizonDays: 7 })
    expect(hospital.ok).toBe(true)
    const hospitalData = hospital.data as Record<string, any>
    expect(hospitalData.advisoryOnly).toBe(true)
    expect(hospitalData.automaticAction).toBe('NONE')
    expect(hospitalData.labels.validationStatus).toBe('UNVALIDATED')
    expect(hospitalData.scope.facilitiesCount).toBe(1)
    expect(hospitalData.totals.increasingDemandFacilityCount).toBe(1)
    expect(hospitalData.limitations.join(' ')).toContain('NOT validated')
    const serializedHospital = JSON.stringify(hospitalData)
    expect(serializedHospital).not.toContain('Synthetic Hospital B')
    expect(serializedHospital).not.toContain(AN_IDS.donorA)
    expect(serializedHospital).not.toContain('Synthetic Patient')

    const admin = await registry.execute('get_predictive_overview', adminActor, {})
    expect(admin.ok).toBe(true)
    const adminData = admin.data as Record<string, any>
    expect(adminData.scope.kind).toBe('NETWORK')
    expect(adminData.totals.facilitiesInScope).toBe(6)
    expect(adminData.totals.facilitiesWithInsufficientData).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(adminData)).not.toContain('donorId')

    const forecast = await registry.execute('get_blood_demand_forecast', hospitalActor, {
      component: 'PACKED_RBC',
      bloodGroup: 'O_POS',
      horizonDays: 7,
    })
    expect(forecast.ok).toBe(true)
    const forecastData = forecast.data as Record<string, any>
    expect(forecastData.forecastType).toBe('BLOOD_DEMAND')
    expect(forecastData.facility.id).toBe(AN_IDS.hospitalA)
    expect(forecastData.summary.predictedUnits).toBe(56)
    expect(forecastData.validationStatus).toBe('UNVALIDATED')

    const crossFacility = await registry.execute('get_blood_demand_forecast', hospitalActor, {
      hospitalId: AN_IDS.hospitalB,
      horizonDays: 7,
    })
    expect(crossFacility).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(crossFacility.data).toBeUndefined()
    const adminMissingTarget = await registry.execute('get_blood_demand_forecast', adminActor, { horizonDays: 7 })
    expect(adminMissingTarget).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } })
    const adminTarget = await registry.execute('get_blood_demand_forecast', adminActor, { hospitalId: AN_IDS.hospitalA, horizonDays: 7 })
    expect(adminTarget.ok).toBe(true)

    const inventory = await registry.execute('get_inventory_forecast', bankActor, { horizonDays: 7 })
    expect(inventory.ok).toBe(true)
    const inventoryData = inventory.data as Record<string, any>
    expect(inventoryData.facility.id).toBe(AN_IDS.bankA)
    expect(inventoryData.missingInventoryData).toBe(false)
    expect(inventoryData.summary.totalUsableUnits).toBe(6)
    expect(inventoryData.automaticAction).toBe('NONE')
    const hospitalInventory = await registry.execute('get_inventory_forecast', hospitalActor, {})
    expect(hospitalInventory).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    const badArgs = await registry.execute('get_inventory_forecast', hospitalActor, { enforce: true })
    expect(badArgs).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })

    expect(an.writes).toEqual([])
    expect(operationalSnapshot(an)).toBe(before)
  })

  it('routes predictive questions to read-only overview and blocks write intents', () => {
    const metadata = defaultToolMetadata()
    const adminRoute = routeMessage('Which blood components may face shortages?', adminActor, metadata)
    expect(adminRoute.agent).toBe('network')
    expect(adminRoute.intent).toBe('predictive_overview')
    expect(adminRoute.toolCalls).toEqual([{ tool: 'get_predictive_overview', arguments: { horizonDays: 7 } }])
    expect(adminRoute.permissionGap).toBe(false)

    for (const question of [
      'Which inventory may need attention?',
      'What is the expected demand trend?',
      'Which facilities show increasing demand?',
    ]) {
      const routed = routeMessage(question, hospitalActor, metadata)
      expect(routed.intent, question).toBe('predictive_overview')
      expect(routed.toolCalls[0]?.tool, question).toBe('get_predictive_overview')
      expect(routed.permissionGap, question).toBe(false)
    }

    const patientRoute = routeMessage('Which blood components may face shortages?', patientActor, metadata)
    expect(patientRoute.permissionGap).toBe(true)
    expect(patientRoute.toolCalls).toEqual([])
    const noPermissionRoute = routeMessage('What is the expected demand trend?', { userId: AN_IDS.patient, roles: ['HOSPITAL_STAFF'], permissions: ['transfers.manage'] }, metadata)
    expect(noPermissionRoute.permissionGap).toBe(true)
    expect(noPermissionRoute.toolCalls).toEqual([])

    expect(detectWriteIntent('Which blood components may face shortages?')).toBeNull()
    expect(detectWriteIntent('Restock platelets now')).toMatchObject({ target: 'inventory' })
    expect(detectWriteIntent('auto reserve inventory units for tomorrow')).toMatchObject({ target: 'inventory' })
    expect(detectWriteIntent('purchase blood units automatically')).toMatchObject({ target: 'inventory' })
    const restockIntent = detectWriteIntent('Restock platelets now')
    expect(restockIntent?.description).toContain('PULSE AI cannot purchase')
    expect(suggestedPrompts(hospitalActor)).toContain('Which blood components may face shortages?')
    expect(suggestedPrompts(patientActor)).not.toContain('Which blood components may face shortages?')
  })
})
