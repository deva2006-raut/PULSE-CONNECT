import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.ts'
import { requestId } from '../src/middleware/requestId.ts'
import {
  createCampaignsRouter,
  createCommandCenterRouter,
  createDigitalTwinRouter,
  createResourceRouter,
} from '../src/modules/ecosystem/router.ts'

const NOW = new Date('2026-12-28T12:30:00.000Z')
const HOSP_ID = '01900000-0000-7000-8000-000000000101'
const BANK_ID = '01900000-0000-7000-8000-000000000201'
const CAMP_ID = '01900000-0000-7000-8000-000000000301'
const REG_ID = '01900000-0000-7000-8000-000000000401'
const DONOR_ID = '01900000-0000-7000-8000-000000000501'

type TestUser = { userId: string; roles: string[]; permissions: string[] }

function buildTestApp(client: PrismaClient, users: Record<string, TestUser>) {
  const authenticate = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const header = req.headers.authorization
    if (!header || !header.startsWith('Bearer ')) {
      next()
      return
    }
    const token = header.slice('Bearer '.length)
    const user = users[token]
    if (user) {
      req.auth = { ...user, sessionId: 'sess-1' }
    }
    next()
  }

  const requireAuth: express.RequestHandler = (req, res, next) => {
    authenticate(req, res, () => {
      if (!req.auth) {
        res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } })
        return
      }
      next()
    })
  }

  const app = express()
  app.use(requestId)
  app.use(express.json())
  app.use('/api/v1/digital-twin', createDigitalTwinRouter({ client, authenticate: requireAuth, now: () => NOW }))
  app.use('/api/v1/resource-router', createResourceRouter({ client, authenticate: requireAuth, now: () => NOW }))
  app.use('/api/v1/campaigns', createCampaignsRouter({ client, authenticate: requireAuth, now: () => NOW }))
  app.use('/api/v1/command-center', createCommandCenterRouter({ client, authenticate: requireAuth, now: () => NOW }))
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}

function makeFakeClient() {
  const inventoryWrite = vi.fn()
  const transferWrite = vi.fn()
  const requestWrite = vi.fn()

  const simRows: Array<Record<string, unknown>> = []
  const regState = {
    id: REG_ID,
    campaignId: CAMP_ID,
    donorId: DONOR_ID,
    status: 'REGISTERED',
    consentGranted: true,
    consentVersion: 'campaign-participation-v1',
    consentGrantedAt: NOW,
    cancelledAt: null as Date | null,
    notes: null as string | null,
    createdAt: NOW,
    updatedAt: NOW,
  }

  const client = {
    hospitalStaff: {
      findMany: vi.fn().mockImplementation(({ where }) =>
        where?.userId === 'hosp-user' ? Promise.resolve([{ hospitalId: HOSP_ID }]) : Promise.resolve([]),
      ),
    },
    bloodBankStaff: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    hospital: {
      findUnique: vi.fn().mockResolvedValue({
        id: HOSP_ID,
        name: '[SYNTHETIC] City Hospital',
        city: 'Nagpur',
        district: 'Nagpur',
        state: 'Maharashtra',
        verificationStatus: 'VERIFIED',
        latitude: 21.1458,
        longitude: 79.0882,
      }),
      findMany: vi.fn().mockResolvedValue([{ id: HOSP_ID, verificationStatus: 'VERIFIED' }]),
    },
    bloodBank: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: BANK_ID,
          name: '[SYNTHETIC] Verified Central Bank',
          city: 'Nagpur',
          district: 'Nagpur',
          state: 'Maharashtra',
          verificationStatus: 'VERIFIED',
          latitude: 21.15,
          longitude: 79.09,
          inventoryUnits: [
            { screeningStatus: 'PASSED', expiryDate: new Date(NOW.getTime() + 20 * 86400_000), updatedAt: NOW },
            { screeningStatus: 'PASSED', expiryDate: new Date(NOW.getTime() + 20 * 86400_000), updatedAt: NOW },
            { screeningStatus: 'PASSED', expiryDate: new Date(NOW.getTime() + 20 * 86400_000), updatedAt: NOW },
            { screeningStatus: 'PASSED', expiryDate: new Date(NOW.getTime() + 20 * 86400_000), updatedAt: NOW },
            { screeningStatus: 'PASSED', expiryDate: new Date(NOW.getTime() + 20 * 86400_000), updatedAt: NOW },
            { screeningStatus: 'PASSED', expiryDate: new Date(NOW.getTime() + 20 * 86400_000), updatedAt: NOW },
          ],
        },
      ]),
    },
    inventoryUnit: {
      findMany: vi.fn().mockResolvedValue([]),
      create: inventoryWrite,
      update: inventoryWrite,
    },
    bloodRequest: {
      findMany: vi.fn().mockResolvedValue([{ status: 'SUBMITTED', priority: 'CRITICAL', type: 'SOS' }]),
      count: vi.fn().mockResolvedValue(1),
      create: requestWrite,
      update: requestWrite,
    },
    transfer: {
      findMany: vi.fn().mockResolvedValue([]),
      create: transferWrite,
      update: transferWrite,
    },
    digitalTwinSimulation: {
      findMany: vi.fn().mockImplementation(async () => simRows),
      create: vi.fn().mockImplementation(async ({ data }) => {
        const created = { id: '01900000-0000-7000-8000-000000000777', ...data, createdAt: NOW }
        simRows.push(created)
        return { id: created.id, createdAt: NOW }
      }),
    },
    donationCampaign: {
      findMany: vi.fn().mockImplementation(async () => [
        {
          id: CAMP_ID,
          title: '[SYNTHETIC] Winter Blood Drive',
          description: 'Synthetic test campaign',
          state: 'Maharashtra',
          district: 'Nagpur',
          city: 'Nagpur',
          venue: 'Community Hall',
          startsAt: NOW,
          endsAt: new Date(NOW.getTime() + 6 * 3600_000),
          targetUnits: 30,
          status: 'ACTIVE',
          organizerHospitalId: HOSP_ID,
          organizerBloodBankId: null,
          createdAt: NOW,
          organizerHospital: { id: HOSP_ID, name: '[SYNTHETIC] City Hospital' },
          organizerBloodBank: null,
          registrations: [{ status: regState.status }],
        },
      ]),
      findUnique: vi.fn().mockResolvedValue({
        id: CAMP_ID,
        title: '[SYNTHETIC] Winter Blood Drive',
        status: 'ACTIVE',
        organizerHospitalId: HOSP_ID,
        organizerBloodBankId: null,
        createdById: 'hosp-user',
      }),
    },
    donor: {
      findUnique: vi.fn().mockResolvedValue({ id: DONOR_ID }),
    },
    campaignRegistration: {
      findUnique: vi.fn().mockResolvedValue(regState),
      findFirst: vi.fn().mockResolvedValue(regState),
      update: vi.fn().mockImplementation(async ({ data }) => {
        Object.assign(regState, data, { updatedAt: NOW })
        return regState
      }),
      create: vi.fn().mockResolvedValue(regState),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
    },
  } as unknown as PrismaClient

  return { client, inventoryWrite, transferWrite, requestWrite }
}

describe('Milestone L — End-to-end HTTP validation (synthetic DB-free test double)', () => {
  const users: Record<string, TestUser> = {
    'patient-tok': { userId: 'patient-user', roles: ['PATIENT'], permissions: ['requests.create'] },
    'hosp-tok': {
      userId: 'hosp-user',
      roles: ['HOSPITAL_STAFF'],
      permissions: ['analytics.read', 'transfers.manage', 'donations.manage', 'requests.create'],
    },
  }

  it('blocks unauthenticated (401) and unauthorized patient (403) access across ecosystem routes', async () => {
    const { client } = makeFakeClient()
    const app = buildTestApp(client, users)

    await request(app).get('/api/v1/digital-twin/overview').expect(401)
    await request(app).get('/api/v1/resource-router/recommendations').expect(401)
    await request(app).get('/api/v1/campaigns').expect(401)
    await request(app).get('/api/v1/command-center/summary').expect(401)

    await request(app).get('/api/v1/digital-twin/overview').set('Authorization', 'Bearer patient-tok').expect(403)
    await request(app).get('/api/v1/resource-router/recommendations').set('Authorization', 'Bearer patient-tok').expect(403)
    await request(app).get('/api/v1/command-center/summary').set('Authorization', 'Bearer patient-tok').expect(403)
    await request(app).post('/api/v1/campaigns').set('Authorization', 'Bearer patient-tok').send({}).expect(403)
  })

  it('Scenario 7: Digital Twin runs simulation without mutating live inventory/transfers/requests', async () => {
    const { client, inventoryWrite, transferWrite, requestWrite } = makeFakeClient()
    const app = buildTestApp(client, users)

    const res = await request(app)
      .post('/api/v1/digital-twin/simulations')
      .set('Authorization', 'Bearer hosp-tok')
      .send({
        name: 'Synthetic E2E surge scenario',
        dataMode: 'SYNTHETIC',
        horizonDays: 7,
        demandMultiplier: 1.4,
        dailyInflowUnits: 2,
        expiryShockPercent: 10,
        syntheticBaseUnits: 20,
        syntheticDailyDemand: 4,
        save: true,
      })
      .expect(201)

    expect(res.body.simulation.dataLabel).toBe('SIMULATED')
    expect(res.body.advisoryOnly).toBe(true)
    expect(res.body.automaticAction).toBe('NONE')
    expect(inventoryWrite).not.toHaveBeenCalled()
    expect(transferWrite).not.toHaveBeenCalled()
    expect(requestWrite).not.toHaveBeenCalled()
  })

  it('Resource Router returns advisory-only recommendations with computed Haversine distance', async () => {
    const { client, transferWrite } = makeFakeClient()
    const app = buildTestApp(client, users)

    const res = await request(app)
      .get('/api/v1/resource-router/recommendations?requiredUnits=4')
      .set('Authorization', 'Bearer hosp-tok')
      .expect(200)

    expect(res.body.advisoryOnly).toBe(true)
    expect(res.body.automaticAction).toBe('NONE')
    expect(res.body.requiresHumanApproval).toBe(true)
    expect(res.body.recommendations[0].distanceStatus).toBe('COMPUTED')
    expect(transferWrite).not.toHaveBeenCalled()
  })

  it('Scenario 8: Campaign consent, withdrawal and authorized attendance confirmation work end-to-end', async () => {
    const { client } = makeFakeClient()
    const app = buildTestApp(client, users)

    await request(app)
      .post(`/api/v1/campaigns/${CAMP_ID}/register`)
      .set('Authorization', 'Bearer patient-tok')
      .send({ consentGranted: false })
      .expect(400)

    const reg = await request(app)
      .post(`/api/v1/campaigns/${CAMP_ID}/register`)
      .set('Authorization', 'Bearer patient-tok')
      .send({ consentGranted: true })
      .expect(201)
    expect(reg.body.registration.consentGranted).toBe(true)

    const withdrawn = await request(app)
      .delete(`/api/v1/campaigns/${CAMP_ID}/register`)
      .set('Authorization', 'Bearer patient-tok')
      .expect(200)
    expect(withdrawn.body.registration.status).toBe('CANCELLED')

    const attended = await request(app)
      .patch(`/api/v1/campaigns/${CAMP_ID}/registrations/${REG_ID}`)
      .set('Authorization', 'Bearer hosp-tok')
      .send({ status: 'ATTENDED' })
      .expect(200)
    expect(attended.body.registration.status).toBe('ATTENDED')
  })

  it('Scenario 9: Command Center returns aggregate counts only and hides TrustGuard without flags.review', async () => {
    const { client } = makeFakeClient()
    const app = buildTestApp(client, users)

    const res = await request(app)
      .get('/api/v1/command-center/summary?horizonDays=7')
      .set('Authorization', 'Bearer hosp-tok')
      .expect(200)

    expect(res.body.scope).toBe('AUTHORIZED_FACILITIES')
    expect(res.body.trustGuard.restricted).toBe(true)
    expect(res.body.hospitals.total).toBe(1)
    expect(res.body.campaigns.confirmedDonations).toBe(0)
    // Verify no PII keys exist in payload
    const json = JSON.stringify(res.body)
    expect(json).not.toMatch(/patientName|contactPhone|email|passwordHash/i)
  })
})
