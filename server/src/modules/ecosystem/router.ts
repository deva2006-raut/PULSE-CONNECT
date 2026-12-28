import { Router, type Request, type RequestHandler } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import { createRateLimiter } from '../../middleware/rateLimit.ts'
import { env } from '../../config/env.ts'
import type { EcosystemActor } from './access.ts'
import {
  createCampaign,
  getCampaignDetail,
  listCampaigns,
  registerForCampaign,
  updateCampaignStatus,
  updateRegistrationStatus,
  withdrawCampaignRegistration,
} from './campaigns.ts'
import { getCommandCenterSummary } from './commandCenter.ts'
import {
  compareSimulations,
  getDigitalTwinOverview,
  getSimulationDetail,
  listSimulations,
  runAndMaybeSaveSimulation,
} from './digitalTwin.ts'
import { getResourceRecommendations } from './resourceRouter.ts'
import {
  campaignIdParamSchema,
  campaignRegistrationParamSchema,
  commandCenterQuerySchema,
  compareSimulationsSchema,
  createCampaignSchema,
  digitalTwinOverviewQuerySchema,
  listCampaignsQuerySchema,
  listSimulationsQuerySchema,
  registerCampaignSchema,
  resourceRecommendationQuerySchema,
  runSimulationSchema,
  simulationIdParamSchema,
  updateCampaignStatusSchema,
  updateRegistrationStatusSchema,
} from './schemas.ts'

export interface EcosystemRouterDeps {
  client: PrismaClient
  authenticate?: RequestHandler
  now?: () => Date
}

function actorOf(req: Request): EcosystemActor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return { userId: req.auth.userId, roles: req.auth.roles, permissions: req.auth.permissions }
}

/** Healthcare Digital Twin router (`/api/v1/digital-twin`). */
export function createDigitalTwinRouter(deps: EcosystemRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const now = () => deps.now?.() ?? new Date()

  router.use(authenticate)
  router.use(requirePermission('analytics.read'))

  router.get('/overview', async (req, res) => {
    const query = parseInput(digitalTwinOverviewQuerySchema, { ...req.query })
    res.json(await getDigitalTwinOverview(client, actorOf(req), query, now()))
  })

  router.get('/simulations', async (req, res) => {
    const query = parseInput(listSimulationsQuerySchema, { ...req.query })
    res.json(await listSimulations(client, actorOf(req), query))
  })

  router.get('/simulations/:id', async (req, res) => {
    const { id } = parseInput(simulationIdParamSchema, req.params)
    res.json(await getSimulationDetail(client, actorOf(req), id))
  })

  router.post(
    '/simulations',
    ...(env.NODE_ENV !== 'test'
      ? [
          createRateLimiter({
            windowMs: 60 * 60 * 1000,
            limit: 30,
            keyGenerator: req => req.auth?.userId ?? req.ip ?? 'anonymous',
          }),
        ]
      : []),
    async (req, res) => {
      const input = parseInput(runSimulationSchema, req.body)
      const result = await runAndMaybeSaveSimulation(client, actorOf(req), input, requestMeta(req), now())
      res.status(result.saved ? 201 : 200).json(result)
    },
  )

  router.post('/simulations/compare', async (req, res) => {
    const input = parseInput(compareSimulationsSchema, req.body)
    res.json(await compareSimulations(client, actorOf(req), input.simulationIds))
  })

  return router
}

/** Resource Router Intelligence router (`/api/v1/resource-router`). Advisory only. */
export function createResourceRouter(deps: EcosystemRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const now = () => deps.now?.() ?? new Date()

  router.use(authenticate)
  router.use(requirePermission('transfers.manage'))

  router.get('/recommendations', async (req, res) => {
    const query = parseInput(resourceRecommendationQuerySchema, { ...req.query })
    res.json(await getResourceRecommendations(client, actorOf(req), query, now()))
  })

  return router
}

/** Community Donation Campaigns router (`/api/v1/campaigns`). */
export function createCampaignsRouter(deps: EcosystemRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const now = () => deps.now?.() ?? new Date()

  router.use(authenticate)

  router.get('/', async (req, res) => {
    const query = parseInput(listCampaignsQuerySchema, { ...req.query })
    res.json(await listCampaigns(client, query))
  })

  router.get('/:id', async (req, res) => {
    const { id } = parseInput(campaignIdParamSchema, req.params)
    res.json(await getCampaignDetail(client, actorOf(req), id))
  })

  router.post(
    '/',
    requirePermission('donations.manage'),
    ...(env.NODE_ENV !== 'test'
      ? [
          createRateLimiter({
            windowMs: 60 * 60 * 1000,
            limit: 10,
            keyGenerator: req => req.auth?.userId ?? req.ip ?? 'anonymous',
          }),
        ]
      : []),
    async (req, res) => {
      const input = parseInput(createCampaignSchema, req.body)
      res.status(201).json(await createCampaign(client, actorOf(req), input, requestMeta(req)))
    },
  )

  router.patch('/:id/status', requirePermission('donations.manage'), async (req, res) => {
    const { id } = parseInput(campaignIdParamSchema, req.params)
    const input = parseInput(updateCampaignStatusSchema, req.body)
    res.json(await updateCampaignStatus(client, actorOf(req), id, input, requestMeta(req)))
  })

  router.post('/:id/register', async (req, res) => {
    const { id } = parseInput(campaignIdParamSchema, req.params)
    const input = parseInput(registerCampaignSchema, req.body)
    res.status(201).json(await registerForCampaign(client, actorOf(req), id, input, requestMeta(req), now()))
  })

  router.delete('/:id/register', async (req, res) => {
    const { id } = parseInput(campaignIdParamSchema, req.params)
    res.json(await withdrawCampaignRegistration(client, actorOf(req), id, requestMeta(req), now()))
  })

  router.patch('/:id/registrations/:registrationId', requirePermission('donations.manage'), async (req, res) => {
    const { id, registrationId } = parseInput(campaignRegistrationParamSchema, req.params)
    const input = parseInput(updateRegistrationStatusSchema, req.body)
    res.json(await updateRegistrationStatus(client, actorOf(req), id, registrationId, input, requestMeta(req), now()))
  })

  return router
}

/** Healthcare Command Center router (`/api/v1/command-center`). */
export function createCommandCenterRouter(deps: EcosystemRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const now = () => deps.now?.() ?? new Date()

  router.use(authenticate)
  router.use(requirePermission('analytics.read'))

  router.get('/summary', async (req, res) => {
    const query = parseInput(commandCenterQuerySchema, { ...req.query })
    res.json(await getCommandCenterSummary(client, actorOf(req), query, now()))
  })

  return router
}
