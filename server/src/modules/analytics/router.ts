import { Router, type Request, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import {
  analyticsForecastIdParamSchema,
  analyticsForecastQuerySchema,
  analyticsHistoryQuerySchema,
  analyticsOverviewQuerySchema,
  analyticsSnapshotSchema,
} from './schemas.ts'
import {
  createForecastSnapshot,
  getAnalyticsOverview,
  getBloodDemandForecast,
  getDonorAvailabilityTrend,
  getEmergencyDemandTrend,
  getForecastDetail,
  getHospitalDemandForecast,
  getInventoryForecast,
  listForecastHistory,
  type AnalyticsActor,
} from './service.ts'

export interface AnalyticsRouterDeps {
  client: PrismaClient
  authenticate?: RequestHandler
  now?: () => Date
}

function currentActor(req: Request): AnalyticsActor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return { userId: req.auth.userId, roles: req.auth.roles, permissions: req.auth.permissions }
}

/**
 * Predictive Intelligence API. Every route requires authentication and the existing
 * `analytics.read` permission. Hospital and blood bank staff are scoped to active linked
 * facilities. Forecasts are advisory; no route changes inventory, requests, donors or users.
 */
export function createAnalyticsRouter(deps: AnalyticsRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const now = () => deps.now?.() ?? new Date()

  router.use(authenticate)
  router.use(requirePermission('analytics.read'))

  router.get('/overview', async (req, res) => {
    const query = parseInput(analyticsOverviewQuerySchema, { ...req.query })
    res.json({ overview: await getAnalyticsOverview(client, currentActor(req), query, now()) })
  })

  router.get('/blood-demand', async (req, res) => {
    const query = parseInput(analyticsForecastQuerySchema, { ...req.query })
    res.json({ forecast: await getBloodDemandForecast(client, currentActor(req), query, now()) })
  })

  router.get('/inventory', async (req, res) => {
    const query = parseInput(analyticsForecastQuerySchema, { ...req.query })
    res.json({ forecast: await getInventoryForecast(client, currentActor(req), query, now()) })
  })

  router.get('/hospital-demand', async (req, res) => {
    const query = parseInput(analyticsForecastQuerySchema, { ...req.query })
    res.json({ forecast: await getHospitalDemandForecast(client, currentActor(req), query, now()) })
  })

  router.get('/donor-availability', async (req, res) => {
    const query = parseInput(analyticsForecastQuerySchema, { ...req.query })
    res.json({ forecast: await getDonorAvailabilityTrend(client, currentActor(req), query, now()) })
  })

  router.get('/emergency-demand', async (req, res) => {
    const query = parseInput(analyticsForecastQuerySchema, { ...req.query })
    res.json({ forecast: await getEmergencyDemandTrend(client, currentActor(req), query, now()) })
  })

  router.get('/history', async (req, res) => {
    const query = parseInput(analyticsHistoryQuerySchema, { ...req.query })
    res.json({ history: await listForecastHistory(client, currentActor(req), query, now()) })
  })

  router.get('/forecasts/:id', async (req, res) => {
    const { id } = parseInput(analyticsForecastIdParamSchema, req.params)
    res.json(await getForecastDetail(client, currentActor(req), id, now()))
  })

  router.post('/forecasts', async (req, res) => {
    const input = parseInput(analyticsSnapshotSchema, req.body)
    const result = await createForecastSnapshot(
      client,
      currentActor(req),
      input,
      requestMeta(req),
      now(),
    )
    res.status(201).json(result)
  })

  return router
}
