import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import type { Actor } from '../facilities/service.ts'
import { publishRealtime } from '../realtime/publisher.ts'

type InventoryChange = 'ADDED' | 'SCREENING' | 'QUARANTINED' | 'DISCARDED' | 'ADJUSTED' | 'RESERVED' | 'RELEASED' | 'FULFILLED' | 'EXPIRED'
type ReservationStatus = 'ACTIVE' | 'FULFILLED' | 'RELEASED' | 'CANCELLED' | 'EXPIRED'

function publishInventoryChange(
  bankId: string,
  change: InventoryChange,
  unit?: { id: string; component: string; bloodGroup: string },
): void {
  publishRealtime({
    type: 'inventory.changed',
    data: { bankId, change, ...(unit ? { unitId: unit.id, component: unit.component, bloodGroup: unit.bloodGroup } : {}) },
    scopes: [{ kind: 'blood_bank', id: bankId }],
  })
}

function publishReservationChange(bankId: string, reservation: { id: string; status: string }): void {
  publishRealtime({
    type: 'reservation.updated',
    data: { bankId, reservationId: reservation.id, status: reservation.status as ReservationStatus },
    scopes: [{ kind: 'blood_bank', id: bankId }],
  })
}
import {
  addInventoryUnit,
  adjustUnit,
  discardUnit,
  expireOverdueUnits,
  fulfillReservation,
  getInventoryAlerts,
  getInventorySummary,
  getInventoryUnit,
  listInventory,
  listReservations,
  quarantineUnit,
  releaseReservation,
  reserveUnit,
  updateUnitScreening,
} from './service.ts'
import {
  addInventoryUnitSchema,
  adjustUnitSchema,
  alertsQuerySchema,
  bankIdParamSchema,
  inventoryListQuerySchema,
  reasonSchema,
  reservationListQuerySchema,
  reservationParamSchema,
  reserveUnitSchema,
  screeningUpdateSchema,
  unitParamSchema,
} from './schemas.ts'

export interface InventoryRouterDeps {
  client: PrismaClient
}

function currentActor(req: Express.Request): Actor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return req.auth
}

/** Mounted at /api/v1/blood-banks/:bankId/inventory (mergeParams: true). */
export function createInventoryRouter(deps: InventoryRouterDeps): Router {
  const { client } = deps
  const router = Router({ mergeParams: true })
  const authenticate = createAuthenticate(client)
  const canRead = requirePermission('inventory.read')
  const canManage = requirePermission('inventory.manage')

  router.get('/', authenticate, canRead, async (req, res) => {
    const { bankId } = parseInput(bankIdParamSchema, req.params)
    const query = parseInput(inventoryListQuerySchema, { ...req.query })
    const result = await listInventory(client, currentActor(req), bankId, query, requestMeta(req))
    res.json(result)
  })

  router.post('/', authenticate, canManage, async (req, res) => {
    const { bankId } = parseInput(bankIdParamSchema, req.params)
    const input = parseInput(addInventoryUnitSchema, req.body)
    const result = await addInventoryUnit(client, currentActor(req), bankId, input, requestMeta(req))
    publishInventoryChange(bankId, 'ADDED', result.unit)
    res.status(201).json(result)
  })

  router.get('/summary', authenticate, canRead, async (req, res) => {
    const { bankId } = parseInput(bankIdParamSchema, req.params)
    const result = await getInventorySummary(client, currentActor(req), bankId, requestMeta(req))
    res.json(result)
  })

  router.get('/alerts', authenticate, canRead, async (req, res) => {
    const { bankId } = parseInput(bankIdParamSchema, req.params)
    const query = parseInput(alertsQuerySchema, { ...req.query })
    const result = await getInventoryAlerts(client, currentActor(req), bankId, query, requestMeta(req))
    res.json(result)
  })

  // Marks overdue stock as EXPIRED and closes its active reservations.
  router.post('/expire', authenticate, canManage, async (req, res) => {
    const { bankId } = parseInput(bankIdParamSchema, req.params)
    const result = await expireOverdueUnits(client, currentActor(req), bankId, requestMeta(req))
    if (result.expiredUnits > 0) publishInventoryChange(bankId, 'EXPIRED')
    res.json(result)
  })

  router.get('/reservations', authenticate, canRead, async (req, res) => {
    const { bankId } = parseInput(bankIdParamSchema, req.params)
    const query = parseInput(reservationListQuerySchema, { ...req.query })
    const result = await listReservations(client, currentActor(req), bankId, query, requestMeta(req))
    res.json(result)
  })

  router.post('/reservations/:reservationId/release', authenticate, canManage, async (req, res) => {
    const { bankId, reservationId } = parseInput(reservationParamSchema, req.params)
    const result = await releaseReservation(client, currentActor(req), bankId, reservationId, requestMeta(req))
    publishInventoryChange(bankId, 'RELEASED')
    publishReservationChange(bankId, result.reservation)
    res.json(result)
  })

  router.post('/reservations/:reservationId/fulfill', authenticate, canManage, async (req, res) => {
    const { bankId, reservationId } = parseInput(reservationParamSchema, req.params)
    const result = await fulfillReservation(client, currentActor(req), bankId, reservationId, requestMeta(req))
    publishInventoryChange(bankId, 'FULFILLED')
    publishReservationChange(bankId, result.reservation)
    res.json(result)
  })

  router.get('/units/:unitId', authenticate, canRead, async (req, res) => {
    const { bankId, unitId } = parseInput(unitParamSchema, req.params)
    const result = await getInventoryUnit(client, currentActor(req), bankId, unitId, requestMeta(req))
    res.json(result)
  })

  router.post('/units/:unitId/screening', authenticate, canManage, async (req, res) => {
    const { bankId, unitId } = parseInput(unitParamSchema, req.params)
    const input = parseInput(screeningUpdateSchema, req.body)
    const result = await updateUnitScreening(client, currentActor(req), bankId, unitId, input, requestMeta(req))
    publishInventoryChange(bankId, 'SCREENING', result.unit)
    res.json(result)
  })

  router.post('/units/:unitId/quarantine', authenticate, canManage, async (req, res) => {
    const { bankId, unitId } = parseInput(unitParamSchema, req.params)
    const input = parseInput(reasonSchema, req.body)
    const result = await quarantineUnit(client, currentActor(req), bankId, unitId, input.reason, requestMeta(req))
    publishInventoryChange(bankId, 'QUARANTINED', result.unit)
    res.json(result)
  })

  router.post('/units/:unitId/discard', authenticate, canManage, async (req, res) => {
    const { bankId, unitId } = parseInput(unitParamSchema, req.params)
    const input = parseInput(reasonSchema, req.body)
    const result = await discardUnit(client, currentActor(req), bankId, unitId, input.reason, requestMeta(req))
    publishInventoryChange(bankId, 'DISCARDED', result.unit)
    res.json(result)
  })

  router.post('/units/:unitId/adjust', authenticate, canManage, async (req, res) => {
    const { bankId, unitId } = parseInput(unitParamSchema, req.params)
    const input = parseInput(adjustUnitSchema, req.body)
    const result = await adjustUnit(client, currentActor(req), bankId, unitId, input, requestMeta(req))
    publishInventoryChange(bankId, 'ADJUSTED', result.unit)
    res.json(result)
  })

  router.post('/units/:unitId/reserve', authenticate, canManage, async (req, res) => {
    const { bankId, unitId } = parseInput(unitParamSchema, req.params)
    const input = parseInput(reserveUnitSchema, req.body ?? {})
    const result = await reserveUnit(client, currentActor(req), bankId, unitId, input, requestMeta(req))
    publishInventoryChange(bankId, 'RESERVED', {
      id: result.reservation.inventoryUnitId,
      component: result.reservation.component,
      bloodGroup: result.reservation.bloodGroup,
    })
    publishReservationChange(bankId, result.reservation)
    res.status(201).json(result)
  })

  return router
}
