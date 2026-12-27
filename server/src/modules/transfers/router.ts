import { Router } from 'express'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate, requirePermission } from '../../middleware/auth.ts'
import type { Actor } from '../facilities/service.ts'
import { publishRealtime } from '../realtime/publisher.ts'
import { idParamSchema } from '../requests/schemas.ts'
import {
  approveTransfer,
  cancelTransfer,
  createTransfer,
  dispatchTransfer,
  getTransfer,
  getTransferHistory,
  listTransfers,
  receiveTransfer,
  rejectTransfer,
} from './service.ts'
import {
  cancelTransferSchema,
  createTransferSchema,
  dispatchTransferSchema,
  emptyTransferActionSchema,
  rejectTransferSchema,
  transferListQuerySchema,
} from './schemas.ts'

export interface TransfersRouterDeps {
  client: PrismaClient
}

function publishTransferUpdated(transfer: {
  id: string
  code: string
  status: string
  fromBloodBank: { id: string }
  toBloodBank: { id: string } | null
  toHospital: { id: string } | null
  items: unknown[]
}): void {
  publishRealtime({
    type: 'transfer.updated',
    data: {
      transferId: transfer.id,
      code: transfer.code,
      status: transfer.status as 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'DISPATCHED' | 'RECEIVED' | 'CANCELLED',
      unitCount: transfer.items.length,
    },
    scopes: [
      { kind: 'blood_bank', id: transfer.fromBloodBank.id },
      ...(transfer.toBloodBank ? [{ kind: 'blood_bank' as const, id: transfer.toBloodBank.id }] : []),
      ...(transfer.toHospital ? [{ kind: 'hospital' as const, id: transfer.toHospital.id }] : []),
      { kind: 'admin' },
    ],
  })
}

function currentActor(req: Express.Request): Actor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return req.auth
}

export function createTransfersRouter(deps: TransfersRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = createAuthenticate(client)
  router.use(authenticate, requirePermission('transfers.manage'))

  router.post('/', async (req, res) => {
    const input = parseInput(createTransferSchema, req.body)
    const result = await createTransfer(client, currentActor(req), input, requestMeta(req))
    publishTransferUpdated(result.transfer)
    res.status(201).json(result)
  })

  router.get('/', async (req, res) => {
    const query = parseInput(transferListQuerySchema, { ...req.query })
    const result = await listTransfers(client, currentActor(req), query)
    res.json(result)
  })

  router.get('/:id', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const result = await getTransfer(client, currentActor(req), id)
    res.json(result)
  })

  router.get('/:id/history', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const result = await getTransferHistory(client, currentActor(req), id)
    res.json(result)
  })

  router.post('/:id/approve', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const result = await approveTransfer(client, currentActor(req), id, requestMeta(req))
    publishTransferUpdated(result.transfer)
    res.json(result)
  })

  router.post('/:id/reject', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(rejectTransferSchema, req.body)
    const result = await rejectTransfer(client, currentActor(req), id, input.reason, requestMeta(req))
    publishTransferUpdated(result.transfer)
    res.json(result)
  })

  router.post('/:id/dispatch', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(dispatchTransferSchema, req.body ?? {})
    const result = await dispatchTransfer(client, currentActor(req), id, input.note, requestMeta(req))
    publishTransferUpdated(result.transfer)
    res.json(result)
  })

  router.post('/:id/receive', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    parseInput(emptyTransferActionSchema, req.body ?? {})
    const result = await receiveTransfer(client, currentActor(req), id, requestMeta(req))
    publishTransferUpdated(result.transfer)
    res.json(result)
  })

  router.post('/:id/cancel', async (req, res) => {
    const { id } = parseInput(idParamSchema, req.params)
    const input = parseInput(cancelTransferSchema, req.body ?? {})
    const result = await cancelTransfer(client, currentActor(req), id, input.reason, requestMeta(req))
    publishTransferUpdated(result.transfer)
    res.json(result)
  })

  return router
}
