import { randomBytes } from 'node:crypto'
import type { BloodGroup, ComponentCode, Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { safeAudit } from '../users/service.ts'
import {
  actorRole,
  getActiveBankIds,
  getActiveHospitalIds,
  isPlatformAdmin,
  type Actor,
} from '../facilities/service.ts'
import { canTransferTransition, dateOnly, formatDateOnly, isScreeningCleared } from '../inventory/rules.ts'

const transferInclude = {
  fromBloodBank: { select: { id: true, name: true, state: true, district: true, city: true, verificationStatus: true } },
  toHospital: { select: { id: true, name: true, state: true, district: true, city: true, verificationStatus: true } },
  toBloodBank: { select: { id: true, name: true, state: true, district: true, city: true, verificationStatus: true } },
  requestedBy: { select: { id: true, fullName: true } },
  items: {
    orderBy: { id: 'asc' as const },
    include: {
      inventoryUnit: {
        select: {
          id: true,
          unitCode: true,
          bloodGroup: true,
          collectionDate: true,
          expiryDate: true,
          status: true,
          screeningStatus: true,
          component: { select: { code: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.TransferInclude

type TransferRow = Prisma.TransferGetPayload<{ include: typeof transferInclude }>

export interface TransferFacilityDto {
  id: string
  name: string
  state: string
  district: string
  city: string
}

export interface TransferItemDto {
  id: string
  inventoryUnitId: string
  unitCode: string
  component: string
  componentName: string
  bloodGroup: string
  collectionDate: string
  expiryDate: string
  unitStatus: string
  screeningStatus: string
  receivedAt: string | null
}

export interface TransferDto {
  id: string
  code: string
  status: string
  fromBloodBank: TransferFacilityDto
  toHospital: TransferFacilityDto | null
  toBloodBank: TransferFacilityDto | null
  requestedBy: { id: string; fullName: string }
  approvedById: string | null
  rejectedReason: string | null
  dispatchNote: string | null
  dispatchedAt: string | null
  receivedAt: string | null
  createdAt: string
  updatedAt: string
  items: TransferItemDto[]
}

const facility = (row: TransferFacilityDto | null): TransferFacilityDto | null =>
  row ? { id: row.id, name: row.name, state: row.state, district: row.district, city: row.city } : null

export function toTransferDto(row: TransferRow): TransferDto {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    fromBloodBank: { id: row.fromBloodBank.id, name: row.fromBloodBank.name, state: row.fromBloodBank.state, district: row.fromBloodBank.district, city: row.fromBloodBank.city },
    toHospital: facility(row.toHospital),
    toBloodBank: facility(row.toBloodBank),
    requestedBy: { id: row.requestedBy.id, fullName: row.requestedBy.fullName },
    approvedById: row.approvedById,
    rejectedReason: row.rejectedReason,
    dispatchNote: row.dispatchNote,
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
    receivedAt: row.receivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    items: row.items.map(item => ({
      id: item.id,
      inventoryUnitId: item.inventoryUnitId,
      unitCode: item.inventoryUnit.unitCode,
      component: item.inventoryUnit.component.code,
      componentName: item.inventoryUnit.component.name,
      bloodGroup: item.inventoryUnit.bloodGroup,
      collectionDate: formatDateOnly(item.inventoryUnit.collectionDate),
      expiryDate: formatDateOnly(item.inventoryUnit.expiryDate),
      unitStatus: item.inventoryUnit.status,
      screeningStatus: item.inventoryUnit.screeningStatus,
      receivedAt: item.receivedAt?.toISOString() ?? null,
    })),
  }
}

function todayUtc(now: Date = new Date()): Date {
  return dateOnly(now)
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}

function uniqueTarget(error: unknown): string {
  const target = (error as { meta?: { target?: unknown } })?.meta?.target
  if (Array.isArray(target)) return target.map(String).join(',')
  return typeof target === 'string' ? target : ''
}

async function audit(client: PrismaClient, input: Parameters<typeof safeAudit>[1]): Promise<void> {
  await safeAudit(client, input)
}

function validationError(path: string, message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [{ path, message }])
}

function generateTransferCode(now: Date): string {
  const yy = String(now.getUTCFullYear()).slice(-2)
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(now.getUTCDate()).padStart(2, '0')
  return `TR-${yy}${mm}${dd}-${randomBytes(3).toString('hex').toUpperCase()}`
}

interface PartyAccess {
  canSend: boolean
  canReceive: boolean
  canView: boolean
}

async function getPartyAccess(
  client: PrismaClient,
  actor: Actor,
  transfer: { fromBloodBankId: string; toBloodBankId: string | null; toHospitalId: string | null },
): Promise<PartyAccess> {
  if (isPlatformAdmin(actor)) return { canSend: true, canReceive: true, canView: true }
  const [bankIds, hospitalIds] = await Promise.all([
    getActiveBankIds(client, actor.userId),
    getActiveHospitalIds(client, actor.userId),
  ])
  const canSend = bankIds.includes(transfer.fromBloodBankId)
  const canReceive = Boolean(
    (transfer.toBloodBankId && bankIds.includes(transfer.toBloodBankId))
    || (transfer.toHospitalId && hospitalIds.includes(transfer.toHospitalId)),
  )
  return { canSend, canReceive, canView: canSend || canReceive }
}

async function loadScopedTransfer(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
): Promise<{ row: TransferRow; access: PartyAccess }> {
  const row = await client.transfer.findUnique({ where: { id: transferId }, include: transferInclude })
  if (!row) throw notFound('Transfer not found')
  const access = await getPartyAccess(client, actor, row)
  if (!access.canView) throw notFound('Transfer not found')
  return { row, access }
}

async function reloadTransfer(client: PrismaClient, transferId: string): Promise<TransferRow> {
  return client.transfer.findUniqueOrThrow({ where: { id: transferId }, include: transferInclude })
}

// ---------------------------------------------------------------------------
// Create transfer request
// ---------------------------------------------------------------------------

export interface CreateTransferInput {
  fromBloodBankId: string
  toHospitalId?: string
  toBloodBankId?: string
  unitIds: string[]
  note?: string
}

export async function createTransfer(
  client: PrismaClient,
  actor: Actor,
  input: CreateTransferInput,
  meta: RequestMeta,
): Promise<{ transfer: TransferDto }> {
  let authorized = isPlatformAdmin(actor)
  if (!authorized && input.toHospitalId) {
    authorized = (await getActiveHospitalIds(client, actor.userId)).includes(input.toHospitalId)
  }
  if (!authorized && input.toBloodBankId) {
    authorized = (await getActiveBankIds(client, actor.userId)).includes(input.toBloodBankId)
  }
  if (!authorized) {
    throw new AppError(403, 'FORBIDDEN', 'You can only request transfers for your own organisation.')
  }

  const fromBank = await client.bloodBank.findUnique({
    where: { id: input.fromBloodBankId },
    select: { id: true, name: true, verificationStatus: true },
  })
  if (!fromBank) throw notFound('Sending blood bank not found.')
  if (fromBank.verificationStatus !== 'VERIFIED') {
    throw new AppError(409, 'CONFLICT', 'Sending blood bank is not verified.')
  }

  if (input.toHospitalId) {
    const hospital = await client.hospital.findUnique({
      where: { id: input.toHospitalId },
      select: { id: true, verificationStatus: true },
    })
    if (!hospital) throw notFound('Receiving hospital not found.')
    if (hospital.verificationStatus !== 'VERIFIED') {
      throw new AppError(409, 'CONFLICT', 'Receiving hospital is not verified.')
    }
  }
  if (input.toBloodBankId) {
    if (input.toBloodBankId === fromBank.id) {
      throw validationError('toBloodBankId', 'Sending and receiving organisations must be the same only when requesting from a different branch.')
    }
    const bank = await client.bloodBank.findUnique({
      where: { id: input.toBloodBankId },
      select: { id: true, verificationStatus: true },
    })
    if (!bank) throw notFound('Receiving blood bank not found.')
    if (bank.verificationStatus !== 'VERIFIED') {
      throw new AppError(409, 'CONFLICT', 'Receiving blood bank is not verified.')
    }
  }

  const unitIds = [...input.unitIds].sort()
  const units = await client.inventoryUnit.findMany({
    where: { id: { in: unitIds } },
    select: {
      id: true,
      unitCode: true,
      bloodBankId: true,
      status: true,
      screeningStatus: true,
      expiryDate: true,
      transferItem: { select: { id: true } },
    },
  })
  if (units.length !== unitIds.length) {
    throw validationError('unitIds', 'One or more inventory units were not found.')
  }

  const today = todayUtc()
  for (const unit of units) {
    if (unit.bloodBankId !== fromBank.id) {
      throw validationError('unitIds', `Unit ${unit.unitCode} does not belong to the sending blood bank.`)
    }
    if (unit.status !== 'AVAILABLE') {
      throw new AppError(409, 'CONFLICT', `Unit ${unit.unitCode} is not available (current status: ${unit.status}).`)
    }
    if (!isScreeningCleared(unit.screeningStatus)) {
      throw new AppError(409, 'CONFLICT', `Unit ${unit.unitCode} has not passed screening.`)
    }
    if (unit.expiryDate.getTime() < today.getTime()) {
      throw new AppError(409, 'CONFLICT', `Unit ${unit.unitCode} is expired.`)
    }
    if (unit.transferItem) {
      throw new AppError(409, 'CONFLICT', `Unit ${unit.unitCode} is already linked to a transfer.`)
    }
  }

  const now = new Date()
  let transferId: string | null = null
  for (let attempt = 0; attempt < 5 && !transferId; attempt += 1) {
    try {
      const created = await client.transfer.create({
        data: {
          code: generateTransferCode(now),
          fromBloodBankId: fromBank.id,
          toHospitalId: input.toHospitalId ?? null,
          toBloodBankId: input.toBloodBankId ?? null,
          requestedById: actor.userId,
          status: 'REQUESTED',
          items: { create: unitIds.map(inventoryUnitId => ({ inventoryUnitId })) },
        },
        select: { id: true },
      })
      transferId = created.id
    } catch (error) {
      if (isUniqueViolation(error)) {
        if (uniqueTarget(error).includes('inventoryUnitId')) {
          throw new AppError(409, 'CONFLICT', 'One or more units are already linked to a transfer.')
        }
        if (attempt < 4) continue
        throw new AppError(409, 'CONFLICT', 'Transfer could not be created. Try again.')
      }
      throw error
    }
  }
  if (!transferId) throw new AppError(500, 'INTERNAL_ERROR', 'Transfer could not be created.')

  const row = await reloadTransfer(client, transferId)
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'TRANSFER_REQUESTED',
    entityType: 'Transfer',
    entityId: row.id,
    metadata: {
      code: row.code,
      fromBloodBankId: row.fromBloodBankId,
      toHospitalId: row.toHospitalId,
      toBloodBankId: row.toBloodBankId,
      unitIds,
      unitCount: unitIds.length,
      ...(input.note ? { note: input.note } : {}),
    },
    ...meta,
  })
  return { transfer: toTransferDto(row) }
}

// ---------------------------------------------------------------------------
// Read and history
// ---------------------------------------------------------------------------

export async function listTransfers(
  client: PrismaClient,
  actor: Actor,
  query: { status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'DISPATCHED' | 'RECEIVED' | 'CANCELLED'; limit: number; cursor?: string },
): Promise<{ items: TransferDto[]; nextCursor: string | null }> {
  const where: Prisma.TransferWhereInput = { ...(query.status ? { status: query.status } : {}) }
  if (!isPlatformAdmin(actor)) {
    const [bankIds, hospitalIds] = await Promise.all([
      getActiveBankIds(client, actor.userId),
      getActiveHospitalIds(client, actor.userId),
    ])
    if (bankIds.length === 0 && hospitalIds.length === 0) return { items: [], nextCursor: null }
    const scope: Prisma.TransferWhereInput[] = []
    if (bankIds.length) {
      scope.push({ fromBloodBankId: { in: bankIds } })
      scope.push({ toBloodBankId: { in: bankIds } })
    }
    if (hospitalIds.length) scope.push({ toHospitalId: { in: hospitalIds } })
    where.OR = scope
  }

  const rows = await client.transfer.findMany({
    where,
    include: transferInclude,
    orderBy: { id: 'desc' },
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  return {
    items: page.map(toTransferDto),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  }
}

export async function getTransfer(client: PrismaClient, actor: Actor, transferId: string): Promise<{ transfer: TransferDto }> {
  const { row } = await loadScopedTransfer(client, actor, transferId)
  return { transfer: toTransferDto(row) }
}

export interface TransferHistoryEntry {
  action: string
  actorId: string | null
  actorRole: string | null
  createdAt: string
  metadata: Prisma.JsonValue | null
}

export async function getTransferHistory(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
): Promise<{ items: TransferHistoryEntry[] }> {
  await loadScopedTransfer(client, actor, transferId)
  const rows = await client.auditLog.findMany({
    where: { entityType: 'Transfer', entityId: transferId, action: { startsWith: 'TRANSFER_' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { action: true, actorId: true, actorRole: true, createdAt: true, metadata: true },
  })
  return {
    items: rows.map(row => ({
      action: row.action,
      actorId: row.actorId,
      actorRole: row.actorRole,
      createdAt: row.createdAt.toISOString(),
      metadata: row.metadata ?? null,
    })),
  }
}

// ---------------------------------------------------------------------------
// Transfer workflow actions
// ---------------------------------------------------------------------------

export async function approveTransfer(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
  meta: RequestMeta,
): Promise<{ transfer: TransferDto }> {
  const { row, access } = await loadScopedTransfer(client, actor, transferId)
  if (!access.canSend) throw new AppError(403, 'FORBIDDEN', 'Only staff of the sending blood bank can approve this transfer.')
  if (row.status !== 'REQUESTED' || !canTransferTransition(row.status, 'APPROVED')) {
    throw new AppError(409, 'CONFLICT', `Transfer cannot be approved in status ${row.status}.`)
  }
  const unitIds = row.items.map(item => item.inventoryUnitId).sort()
  const today = todayUtc()

  await client.$transaction(async tx => {
    // Atomic conditional lock: clears the availability check and holds units together.
    const locked = await tx.inventoryUnit.updateMany({
      where: {
        id: { in: unitIds },
        bloodBankId: row.fromBloodBankId,
        status: 'AVAILABLE',
        screeningStatus: { in: ['PASSED', 'NOT_REQUIRED'] },
        expiryDate: { gte: today },
      },
      data: { status: 'RESERVED' },
    })
    if (locked.count !== unitIds.length) {
      throw new AppError(409, 'CONFLICT', 'One or more units are no longer available for transfer.')
    }
    const updated = await tx.transfer.updateMany({
      where: { id: row.id, status: 'REQUESTED' },
      data: { status: 'APPROVED', approvedById: actor.userId },
    })
    if (updated.count !== 1) throw new AppError(409, 'CONFLICT', 'Transfer status changed. Reload and try again.')
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'TRANSFER_APPROVED',
    entityType: 'Transfer',
    entityId: row.id,
    metadata: { code: row.code, unitIds },
    ...meta,
  })
  return { transfer: toTransferDto(await reloadTransfer(client, row.id)) }
}

export async function rejectTransfer(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
  reason: string,
  meta: RequestMeta,
): Promise<{ transfer: TransferDto }> {
  const { row, access } = await loadScopedTransfer(client, actor, transferId)
  if (!access.canSend) throw new AppError(403, 'FORBIDDEN', 'Only staff of the sending blood bank can reject this transfer.')
  if (row.status !== 'REQUESTED' || !canTransferTransition(row.status, 'REJECTED')) {
    throw new AppError(409, 'CONFLICT', `Transfer cannot be rejected in status ${row.status}.`)
  }
  const updated = await client.transfer.updateMany({
    where: { id: row.id, status: 'REQUESTED' },
    data: { status: 'REJECTED', rejectedReason: reason },
  })
  if (updated.count !== 1) throw new AppError(409, 'CONFLICT', 'Transfer status changed. Reload and try again.')

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'TRANSFER_REJECTED',
    entityType: 'Transfer',
    entityId: row.id,
    metadata: { code: row.code, reason },
    ...meta,
  })
  return { transfer: toTransferDto(await reloadTransfer(client, row.id)) }
}

export async function cancelTransfer(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
  reason: string | undefined,
  meta: RequestMeta,
): Promise<{ transfer: TransferDto }> {
  const { row, access } = await loadScopedTransfer(client, actor, transferId)
  if (row.status !== 'REQUESTED' && row.status !== 'APPROVED') {
    throw new AppError(409, 'CONFLICT', `Transfer cannot be cancelled in status ${row.status}.`)
  }
  if (row.status === 'APPROVED' && !access.canSend) {
    throw new AppError(403, 'FORBIDDEN', 'Only staff of the sending blood bank can cancel an approved transfer.')
  }
  if (!canTransferTransition(row.status, 'CANCELLED')) {
    throw new AppError(409, 'CONFLICT', `Transfer cannot be cancelled in status ${row.status}.`)
  }
  const unitIds = row.items.map(item => item.inventoryUnitId).sort()
  const previousStatus = row.status

  await client.$transaction(async tx => {
    if (previousStatus === 'APPROVED') {
      const released = await tx.inventoryUnit.updateMany({
        where: { id: { in: unitIds }, bloodBankId: row.fromBloodBankId, status: 'RESERVED' },
        data: { status: 'AVAILABLE' },
      })
      if (released.count !== unitIds.length) {
        throw new AppError(409, 'CONFLICT', 'One or more units are not reserved for this transfer and cannot be released.')
      }
    }
    const updated = await tx.transfer.updateMany({
      where: { id: row.id, status: previousStatus },
      data: { status: 'CANCELLED' },
    })
    if (updated.count !== 1) throw new AppError(409, 'CONFLICT', 'Transfer status changed. Reload and try again.')
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'TRANSFER_CANCELLED',
    entityType: 'Transfer',
    entityId: row.id,
    metadata: { code: row.code, previousStatus, ...(reason ? { reason } : {}) },
    ...meta,
  })
  return { transfer: toTransferDto(await reloadTransfer(client, row.id)) }
}

export async function dispatchTransfer(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
  note: string | undefined,
  meta: RequestMeta,
): Promise<{ transfer: TransferDto }> {
  const { row, access } = await loadScopedTransfer(client, actor, transferId)
  if (!access.canSend) throw new AppError(403, 'FORBIDDEN', 'Only staff of the sending blood bank can dispatch this transfer.')
  if (row.status !== 'APPROVED' || !canTransferTransition(row.status, 'DISPATCHED')) {
    throw new AppError(409, 'CONFLICT', `Transfer cannot be dispatched in status ${row.status}.`)
  }
  const unitIds = row.items.map(item => item.inventoryUnitId).sort()

  await client.$transaction(async tx => {
    const moved = await tx.inventoryUnit.updateMany({
      where: { id: { in: unitIds }, bloodBankId: row.fromBloodBankId, status: 'RESERVED' },
      data: { status: 'IN_TRANSIT' },
    })
    if (moved.count !== unitIds.length) {
      throw new AppError(409, 'CONFLICT', 'One or more units are not reserved for this transfer.')
    }
    const updated = await tx.transfer.updateMany({
      where: { id: row.id, status: 'APPROVED' },
      data: { status: 'DISPATCHED', dispatchedAt: new Date(), dispatchNote: note ?? null },
    })
    if (updated.count !== 1) throw new AppError(409, 'CONFLICT', 'Transfer status changed. Reload and try again.')
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'TRANSFER_DISPATCHED',
    entityType: 'Transfer',
    entityId: row.id,
    metadata: { code: row.code, unitIds, ...(note ? { note } : {}) },
    ...meta,
  })
  return { transfer: toTransferDto(await reloadTransfer(client, row.id)) }
}

export async function receiveTransfer(
  client: PrismaClient,
  actor: Actor,
  transferId: string,
  meta: RequestMeta,
): Promise<{ transfer: TransferDto }> {
  const { row, access } = await loadScopedTransfer(client, actor, transferId)
  if (!access.canReceive) {
    throw new AppError(403, 'FORBIDDEN', 'Only staff of the receiving organisation can confirm receipt of this transfer.')
  }
  if (row.status !== 'DISPATCHED' || !canTransferTransition(row.status, 'RECEIVED')) {
    throw new AppError(409, 'CONFLICT', `Transfer cannot be received in status ${row.status}.`)
  }
  const unitIds = row.items.map(item => item.inventoryUnitId).sort()
  const now = new Date()

  await client.$transaction(async tx => {
    const arrived = await tx.inventoryUnit.updateMany({
      where: { id: { in: unitIds }, bloodBankId: row.fromBloodBankId, status: 'IN_TRANSIT' },
      data: { status: 'TRANSFERRED' },
    })
    if (arrived.count !== unitIds.length) {
      throw new AppError(409, 'CONFLICT', 'One or more units are not in transit for this transfer.')
    }
    await tx.transferItem.updateMany({ where: { transferId: row.id }, data: { receivedAt: now } })
    const updated = await tx.transfer.updateMany({
      where: { id: row.id, status: 'DISPATCHED' },
      data: { status: 'RECEIVED', receivedAt: now },
    })
    if (updated.count !== 1) throw new AppError(409, 'CONFLICT', 'Transfer status changed. Reload and try again.')
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'TRANSFER_RECEIVED',
    entityType: 'Transfer',
    entityId: row.id,
    metadata: { code: row.code, unitIds },
    ...meta,
  })
  return { transfer: toTransferDto(await reloadTransfer(client, row.id)) }
}

// ---------------------------------------------------------------------------
// Verified network availability (aggregate counts only)
// ---------------------------------------------------------------------------

export interface NetworkAvailabilityEntry {
  component: string
  bloodGroup: string
  availableUnits: number
}

export interface NetworkFacilityDto {
  id: string
  kind: 'HOSPITAL' | 'BLOOD_BANK'
  name: string
  state: string
  district: string
  city: string
  hospitalId: string | null
  verificationStatus: string
  availableUnits: number
  availability: NetworkAvailabilityEntry[]
}

export async function getNetworkAvailability(
  client: PrismaClient,
  query: { state?: string; district?: string; kind?: 'HOSPITAL' | 'BLOOD_BANK'; component?: ComponentCode; bloodGroup?: BloodGroup; limit: number },
): Promise<{ items: NetworkFacilityDto[]; generatedAt: string }> {
  const today = todayUtc()
  const region = {
    ...(query.state ? { state: { equals: query.state, mode: 'insensitive' as const } } : {}),
    ...(query.district ? { district: { equals: query.district, mode: 'insensitive' as const } } : {}),
  }
  const items: NetworkFacilityDto[] = []

  if (query.kind !== 'HOSPITAL') {
    const banks = await client.bloodBank.findMany({
      where: { verificationStatus: 'VERIFIED', ...region },
      select: {
        id: true,
        name: true,
        state: true,
        district: true,
        city: true,
        hospitalId: true,
        inventoryUnits: {
          where: {
            status: 'AVAILABLE',
            screeningStatus: { in: ['PASSED', 'NOT_REQUIRED'] },
            expiryDate: { gte: today },
            ...(query.component ? { component: { code: query.component } } : {}),
            ...(query.bloodGroup ? { bloodGroup: query.bloodGroup } : {}),
          },
          select: { bloodGroup: true, component: { select: { code: true } } },
        },
      },
      orderBy: { name: 'asc' },
      take: query.limit,
    })
    for (const bank of banks) {
      const counts = new Map<string, NetworkAvailabilityEntry>()
      for (const unit of bank.inventoryUnits) {
        const key = `${unit.component.code}:${unit.bloodGroup}`
        const entry = counts.get(key)
        if (entry) entry.availableUnits += 1
        else counts.set(key, { component: unit.component.code, bloodGroup: unit.bloodGroup, availableUnits: 1 })
      }
      const availability = [...counts.values()].sort(
        (a, b) => a.component.localeCompare(b.component) || a.bloodGroup.localeCompare(b.bloodGroup),
      )
      items.push({
        id: bank.id,
        kind: 'BLOOD_BANK',
        name: bank.name,
        state: bank.state,
        district: bank.district,
        city: bank.city,
        hospitalId: bank.hospitalId,
        verificationStatus: 'VERIFIED',
        availableUnits: availability.reduce((sum, entry) => sum + entry.availableUnits, 0),
        availability,
      })
    }
  }

  if (query.kind !== 'BLOOD_BANK') {
    const hospitals = await client.hospital.findMany({
      where: { verificationStatus: 'VERIFIED', ...region },
      select: { id: true, name: true, state: true, district: true, city: true },
      orderBy: { name: 'asc' },
      take: query.limit,
    })
    for (const hospital of hospitals) {
      items.push({
        id: hospital.id,
        kind: 'HOSPITAL',
        name: hospital.name,
        state: hospital.state,
        district: hospital.district,
        city: hospital.city,
        hospitalId: hospital.id,
        verificationStatus: 'VERIFIED',
        availableUnits: 0,
        availability: [],
      })
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name))
  return { items: items.slice(0, query.limit), generatedAt: new Date().toISOString() }
}
