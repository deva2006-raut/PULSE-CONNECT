import { randomBytes } from 'node:crypto'
import type {
  BloodGroup,
  ComponentCode,
  InventoryStatus,
  Prisma,
  PrismaClient,
  ScreeningStatus,
} from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { safeAudit } from '../users/service.ts'
import {
  actorRole,
  getActiveBankIds,
  isPlatformAdmin,
  toBloodBankOwnerDto,
  type Actor,
  type BloodBankOwnerDto,
} from '../facilities/service.ts'
import {
  addDays,
  computeLowStockAlerts,
  computeNearExpiryAlerts,
  dateOnly,
  daysToExpiry,
  DEFAULT_RESERVATION_HOURS,
  effectiveInventoryStatus,
  formatDateOnly,
  isExpired,
  isScreeningCleared,
  LOW_STOCK_THRESHOLDS,
  MAX_RESERVATION_DAYS,
  parseDateOnly,
  stockStatusForScreening,
  type LowStockAlert,
  type NearExpiryAlert,
} from './rules.ts'

const CLOSED_REQUEST_STATUSES = ['FULFILLED', 'CANCELLED', 'EXPIRED'] as const
const EXPIRABLE_STOCK_STATUSES: InventoryStatus[] = ['AVAILABLE', 'RESERVED', 'QUARANTINED']

const unitInclude = {
  component: { select: { code: true, name: true } },
  reservations: { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 },
} satisfies Prisma.InventoryUnitInclude

type UnitRow = Prisma.InventoryUnitGetPayload<{ include: typeof unitInclude }>

const reservationInclude = {
  inventoryUnit: {
    include: { component: { select: { code: true, name: true } } },
  },
} satisfies Prisma.ReservationInclude

type ReservationRow = Prisma.ReservationGetPayload<{ include: typeof reservationInclude }>

function todayUtc(now: Date = new Date()): Date {
  return dateOnly(now)
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}

async function audit(client: PrismaClient, input: Parameters<typeof safeAudit>[1]): Promise<void> {
  await safeAudit(client, input)
}

function validationError(path: string, message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [{ path, message }])
}

function parseDateField(value: string, path: string): Date {
  try {
    return parseDateOnly(value)
  } catch {
    throw validationError(path, 'Enter a valid calendar date (YYYY-MM-DD).')
  }
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface InventoryUnitDto {
  id: string
  unitCode: string
  bloodBankId: string
  component: string
  componentName: string
  bloodGroup: string
  collectionDate: string
  expiryDate: string
  status: string
  rawStatus: string
  screeningStatus: string
  storageLocation: string | null
  reservedForRequestId: string | null
  activeReservationId: string | null
  isExpired: boolean
  daysToExpiry: number
  createdAt: string
  updatedAt: string
}

export function toUnitDto(row: UnitRow, now: Date = new Date()): InventoryUnitDto {
  const effective = effectiveInventoryStatus({ status: row.status, expiryDate: row.expiryDate }, now)
  return {
    id: row.id,
    unitCode: row.unitCode,
    bloodBankId: row.bloodBankId,
    component: row.component.code,
    componentName: row.component.name,
    bloodGroup: row.bloodGroup,
    collectionDate: formatDateOnly(row.collectionDate),
    expiryDate: formatDateOnly(row.expiryDate),
    status: effective,
    rawStatus: row.status,
    screeningStatus: row.screeningStatus,
    storageLocation: row.storageLocation,
    reservedForRequestId: row.reservedForRequestId,
    activeReservationId: row.reservations[0]?.id ?? null,
    isExpired: isExpired(row.expiryDate, now),
    daysToExpiry: daysToExpiry(row.expiryDate, now),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export interface ReservationDto {
  id: string
  inventoryUnitId: string
  unitCode: string
  component: string
  componentName: string
  bloodGroup: string
  expiryDate: string
  unitStatus: string
  requestId: string | null
  bloodBankId: string
  reservedById: string
  status: string
  expiresAt: string
  releasedAt: string | null
  fulfilledAt: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export function toReservationDto(row: ReservationRow): ReservationDto {
  return {
    id: row.id,
    inventoryUnitId: row.inventoryUnitId,
    unitCode: row.inventoryUnit.unitCode,
    component: row.inventoryUnit.component.code,
    componentName: row.inventoryUnit.component.name,
    bloodGroup: row.inventoryUnit.bloodGroup,
    expiryDate: formatDateOnly(row.inventoryUnit.expiryDate),
    unitStatus: row.inventoryUnit.status,
    requestId: row.requestId,
    bloodBankId: row.bloodBankId,
    reservedById: row.reservedById,
    status: row.status,
    expiresAt: row.expiresAt.toISOString(),
    releasedAt: row.releasedAt?.toISOString() ?? null,
    fulfilledAt: row.fulfilledAt?.toISOString() ?? null,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Access and expiry sweep
// ---------------------------------------------------------------------------

export async function assertBankAccess(client: PrismaClient, actor: Actor, bankId: string): Promise<void> {
  const bank = await client.bloodBank.findUnique({ where: { id: bankId }, select: { id: true } })
  if (!bank) throw notFound('Blood bank not found')
  if (isPlatformAdmin(actor)) return
  const bankIds = await getActiveBankIds(client, actor.userId)
  if (!bankIds.includes(bankId)) {
    throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this blood bank.')
  }
}

/**
 * Lazy expiry sweep: marks unexpired-status stock past its expiry date as EXPIRED
 * and closes any ACTIVE reservations on those units. Safe to call repeatedly.
 */
async function sweepExpiredUnits(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  meta: RequestMeta,
): Promise<{ expiredUnits: number; expiredReservations: number; expiredUnitCodes: string[] }> {
  const today = todayUtc()
  const overdue = await client.inventoryUnit.findMany({
    where: { bloodBankId: bankId, status: { in: EXPIRABLE_STOCK_STATUSES }, expiryDate: { lt: today } },
    select: { id: true, unitCode: true },
  })
  if (overdue.length === 0) return { expiredUnits: 0, expiredReservations: 0, expiredUnitCodes: [] }
  const ids = overdue.map(unit => unit.id)

  const result = await client.$transaction(async tx => {
    const reservations = await tx.reservation.updateMany({
      where: { inventoryUnitId: { in: ids }, status: 'ACTIVE' },
      data: { status: 'EXPIRED' },
    })
    const units = await tx.inventoryUnit.updateMany({
      where: { id: { in: ids }, status: { in: EXPIRABLE_STOCK_STATUSES } },
      data: { status: 'EXPIRED', reservedForRequestId: null },
    })
    return { reservations: reservations.count, units: units.count }
  })

  if (result.units > 0) {
    await audit(client, {
      actorId: actor.userId,
      actorRole: actorRole(actor),
      action: 'INVENTORY_EXPIRED',
      entityType: 'BloodBank',
      entityId: bankId,
      metadata: {
        expiredUnits: result.units,
        expiredReservations: result.reservations,
        unitCodes: overdue.map(unit => unit.unitCode),
      },
      ...meta,
    })
  }
  return {
    expiredUnits: result.units,
    expiredReservations: result.reservations,
    expiredUnitCodes: overdue.map(unit => unit.unitCode),
  }
}

export async function expireOverdueUnits(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  meta: RequestMeta,
): Promise<{ expiredUnits: number; expiredReservations: number; expiredUnitCodes: string[] }> {
  await assertBankAccess(client, actor, bankId)
  return sweepExpiredUnits(client, actor, bankId, meta)
}

async function componentRowByCode(client: PrismaClient, code: ComponentCode) {
  const row = await client.bloodComponent.findUnique({
    where: { code },
    select: { id: true, code: true, name: true, shelfLifeDays: true },
  })
  if (!row) throw new AppError(500, 'INTERNAL_ERROR', 'Blood component reference data is missing. Run the database seed.')
  return row
}

// ---------------------------------------------------------------------------
// Stock addition and unit operations
// ---------------------------------------------------------------------------

export interface AddInventoryUnitInput {
  unitCode?: string
  component: ComponentCode
  bloodGroup: BloodGroup
  collectionDate: string
  expiryDate?: string
  screeningStatus: ScreeningStatus
  storageLocation?: string
  note?: string
}

export async function addInventoryUnit(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  input: AddInventoryUnitInput,
  meta: RequestMeta,
): Promise<{ unit: InventoryUnitDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)

  const today = todayUtc()
  const collection = parseDateField(input.collectionDate, 'collectionDate')
  if (collection.getTime() > today.getTime()) {
    throw validationError('collectionDate', 'Collection date cannot be in the future.')
  }
  const component = await componentRowByCode(client, input.component)
  const expiry = input.expiryDate
    ? parseDateField(input.expiryDate, 'expiryDate')
    : addDays(collection, component.shelfLifeDays)
  if (expiry.getTime() <= collection.getTime()) {
    throw validationError('expiryDate', 'Expiry date must be after the collection date.')
  }
  if (expiry.getTime() < today.getTime()) {
    throw validationError('expiryDate', 'Cannot add an inventory unit that is already expired.')
  }

  const status = stockStatusForScreening(input.screeningStatus)
  let createdId: string | null = null
  for (let attempt = 0; attempt < 5 && !createdId; attempt += 1) {
    const unitCode = input.unitCode ?? `U-${randomBytes(4).toString('hex').toUpperCase()}`
    try {
      const created = await client.inventoryUnit.create({
        data: {
          unitCode,
          bloodBankId: bankId,
          componentId: component.id,
          bloodGroup: input.bloodGroup,
          collectionDate: collection,
          expiryDate: expiry,
          status,
          screeningStatus: input.screeningStatus,
          storageLocation: input.storageLocation ?? null,
          createdById: actor.userId,
        },
        select: { id: true },
      })
      createdId = created.id
    } catch (error) {
      if (isUniqueViolation(error)) {
        if (input.unitCode) throw new AppError(409, 'CONFLICT', 'An inventory unit with this unit code already exists.')
        continue
      }
      throw error
    }
  }
  if (!createdId) throw new AppError(409, 'CONFLICT', 'Could not allocate a unique unit code. Try again.')

  const row = await client.inventoryUnit.findUniqueOrThrow({ where: { id: createdId }, include: unitInclude })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_UNIT_ADDED',
    entityType: 'InventoryUnit',
    entityId: row.id,
    metadata: {
      unitCode: row.unitCode,
      bloodBankId: bankId,
      component: row.component.code,
      bloodGroup: row.bloodGroup,
      collectionDate: formatDateOnly(collection),
      expiryDate: formatDateOnly(expiry),
      status: row.status,
      screeningStatus: row.screeningStatus,
      ...(input.note ? { note: input.note } : {}),
    },
    ...meta,
  })
  return { unit: toUnitDto(row) }
}

export interface InventoryListQuery {
  component?: ComponentCode
  bloodGroup?: BloodGroup
  state?: InventoryStatus
  expiringWithinDays?: number
  limit: number
  cursor?: string
}

export async function listInventory(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  query: InventoryListQuery,
  meta: RequestMeta,
): Promise<{ items: InventoryUnitDto[]; nextCursor: string | null }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)

  const now = new Date()
  const today = todayUtc(now)
  const where: Prisma.InventoryUnitWhereInput = { bloodBankId: bankId }
  const conditions: Prisma.InventoryUnitWhereInput[] = []

  if (query.component) {
    const component = await componentRowByCode(client, query.component)
    where.componentId = component.id
  }
  if (query.bloodGroup) where.bloodGroup = query.bloodGroup
  if (query.state) {
    where.status = query.state
    if (query.state === 'AVAILABLE' || query.state === 'QUARANTINED' || query.state === 'RESERVED') {
      where.expiryDate = { gte: today }
    }
  }
  if (query.expiringWithinDays !== undefined) {
    conditions.push({
      status: { in: ['AVAILABLE', 'RESERVED'] },
      expiryDate: { gte: today, lte: addDays(today, query.expiringWithinDays) },
    })
  }
  if (conditions.length) where.AND = conditions

  const rows = await client.inventoryUnit.findMany({
    where,
    include: unitInclude,
    orderBy: { id: 'desc' },
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  return {
    items: page.map(row => toUnitDto(row, now)),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  }
}

export async function getInventoryUnit(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  unitId: string,
  meta: RequestMeta,
): Promise<{ unit: InventoryUnitDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const row = await client.inventoryUnit.findFirst({ where: { id: unitId, bloodBankId: bankId }, include: unitInclude })
  if (!row) throw notFound('Inventory unit not found')
  return { unit: toUnitDto(row) }
}

export async function updateUnitScreening(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  unitId: string,
  input: { screeningStatus: 'PASSED' | 'FAILED' | 'NOT_REQUIRED'; note?: string },
  meta: RequestMeta,
): Promise<{ unit: InventoryUnitDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const unit = await client.inventoryUnit.findFirst({ where: { id: unitId, bloodBankId: bankId } })
  if (!unit) throw notFound('Inventory unit not found')
  if (unit.status !== 'QUARANTINED') {
    throw new AppError(409, 'CONFLICT', `Screening can only be changed while a unit is quarantined (current status: ${unit.status}).`)
  }
  if (input.screeningStatus !== 'FAILED' && isExpired(unit.expiryDate)) {
    throw new AppError(409, 'CONFLICT', 'Unit is expired and cannot be released to available stock.')
  }
  const nextStatus = input.screeningStatus === 'FAILED' ? 'QUARANTINED' : 'AVAILABLE'
  const updated = await client.$transaction(async tx => {
    const changed = await tx.inventoryUnit.updateMany({
      where: { id: unit.id, bloodBankId: bankId, status: 'QUARANTINED' },
      data: { screeningStatus: input.screeningStatus, status: nextStatus },
    })
    if (changed.count !== 1) throw new AppError(409, 'CONFLICT', 'Unit status changed. Reload and try again.')
    return tx.inventoryUnit.findUniqueOrThrow({ where: { id: unit.id }, include: unitInclude })
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_SCREENING_UPDATED',
    entityType: 'InventoryUnit',
    entityId: unit.id,
    metadata: {
      unitCode: unit.unitCode,
      bloodBankId: bankId,
      from: { status: unit.status, screeningStatus: unit.screeningStatus },
      to: { status: nextStatus, screeningStatus: input.screeningStatus },
      ...(input.note ? { note: input.note } : {}),
    },
    ...meta,
  })
  return { unit: toUnitDto(updated) }
}

export async function quarantineUnit(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  unitId: string,
  reason: string,
  meta: RequestMeta,
): Promise<{ unit: InventoryUnitDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const unit = await client.inventoryUnit.findFirst({ where: { id: unitId, bloodBankId: bankId } })
  if (!unit) throw notFound('Inventory unit not found')
  const today = todayUtc()
  const changed = await client.inventoryUnit.updateMany({
    where: { id: unit.id, bloodBankId: bankId, status: 'AVAILABLE', expiryDate: { gte: today } },
    data: { status: 'QUARANTINED' },
  })
  if (changed.count !== 1) {
    throw new AppError(409, 'CONFLICT', `Only available, unexpired units can be quarantined (current status: ${unit.status}).`)
  }
  const row = await client.inventoryUnit.findUniqueOrThrow({ where: { id: unit.id }, include: unitInclude })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_UNIT_QUARANTINED',
    entityType: 'InventoryUnit',
    entityId: unit.id,
    metadata: { unitCode: unit.unitCode, bloodBankId: bankId, reason },
    ...meta,
  })
  return { unit: toUnitDto(row) }
}

export async function discardUnit(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  unitId: string,
  reason: string,
  meta: RequestMeta,
): Promise<{ unit: InventoryUnitDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const unit = await client.inventoryUnit.findFirst({ where: { id: unitId, bloodBankId: bankId } })
  if (!unit) throw notFound('Inventory unit not found')
  if (unit.status !== 'QUARANTINED' && unit.status !== 'EXPIRED') {
    throw new AppError(409, 'CONFLICT', `Only quarantined or expired units can be discarded (current status: ${unit.status}).`)
  }
  const changed = await client.inventoryUnit.updateMany({
    where: { id: unit.id, bloodBankId: bankId, status: { in: ['QUARANTINED', 'EXPIRED'] } },
    data: { status: 'DISCARDED', reservedForRequestId: null },
  })
  if (changed.count !== 1) throw new AppError(409, 'CONFLICT', 'Unit status changed. Reload and try again.')
  const row = await client.inventoryUnit.findUniqueOrThrow({ where: { id: unit.id }, include: unitInclude })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_UNIT_DISCARDED',
    entityType: 'InventoryUnit',
    entityId: unit.id,
    metadata: { unitCode: unit.unitCode, bloodBankId: bankId, previousStatus: unit.status, reason },
    ...meta,
  })
  return { unit: toUnitDto(row) }
}

export async function adjustUnit(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  unitId: string,
  input: { expiryDate?: string; storageLocation?: string; reason: string },
  meta: RequestMeta,
): Promise<{ unit: InventoryUnitDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const unit = await client.inventoryUnit.findFirst({ where: { id: unitId, bloodBankId: bankId } })
  if (!unit) throw notFound('Inventory unit not found')
  if (unit.status !== 'AVAILABLE' && unit.status !== 'QUARANTINED') {
    throw new AppError(409, 'CONFLICT', `Only available or quarantined units can be adjusted (current status: ${unit.status}).`)
  }

  const data: Prisma.InventoryUnitUpdateInput = {}
  const changes: Record<string, { from: string | null; to: string | null }> = {}
  if (input.expiryDate !== undefined) {
    const nextExpiry = parseDateField(input.expiryDate, 'expiryDate')
    const today = todayUtc()
    if (nextExpiry.getTime() < today.getTime() || nextExpiry.getTime() <= dateOnly(unit.collectionDate).getTime()) {
      throw validationError('expiryDate', 'Expiry date must be after the collection date and not in the past.')
    }
    if (formatDateOnly(nextExpiry) !== formatDateOnly(unit.expiryDate)) {
      data.expiryDate = nextExpiry
      changes.expiryDate = { from: formatDateOnly(unit.expiryDate), to: formatDateOnly(nextExpiry) }
    }
  }
  if (input.storageLocation !== undefined && input.storageLocation !== unit.storageLocation) {
    data.storageLocation = input.storageLocation
    changes.storageLocation = { from: unit.storageLocation, to: input.storageLocation }
  }
  if (Object.keys(data).length === 0) throw new AppError(409, 'CONFLICT', 'No inventory changes to apply.')

  const row = await client.inventoryUnit.update({ where: { id: unit.id }, data, include: unitInclude })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_UNIT_ADJUSTED',
    entityType: 'InventoryUnit',
    entityId: unit.id,
    metadata: { unitCode: unit.unitCode, bloodBankId: bankId, reason: input.reason, changes },
    ...meta,
  })
  return { unit: toUnitDto(row) }
}

// ---------------------------------------------------------------------------
// Reservations
// ---------------------------------------------------------------------------

export interface ReserveUnitInput {
  requestId?: string
  expiresAt?: string
  notes?: string
}

export async function reserveUnit(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  unitId: string,
  input: ReserveUnitInput,
  meta: RequestMeta,
): Promise<{ reservation: ReservationDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)

  const unit = await client.inventoryUnit.findFirst({ where: { id: unitId, bloodBankId: bankId } })
  if (!unit) throw notFound('Inventory unit not found')
  if (unit.status !== 'AVAILABLE') {
    throw new AppError(409, 'CONFLICT', `Unit is not available for reservation (current status: ${unit.status}).`)
  }
  if (!isScreeningCleared(unit.screeningStatus)) {
    throw new AppError(409, 'CONFLICT', 'Unit has not passed screening and cannot be reserved.')
  }
  if (isExpired(unit.expiryDate)) {
    throw new AppError(409, 'CONFLICT', 'Unit is expired and cannot be reserved.')
  }

  if (input.requestId) {
    const requestRow = await client.bloodRequest.findUnique({
      where: { id: input.requestId },
      select: { id: true, status: true },
    })
    if (!requestRow || CLOSED_REQUEST_STATUSES.includes(requestRow.status as (typeof CLOSED_REQUEST_STATUSES)[number])) {
      throw validationError('requestId', 'Request not found or already closed.')
    }
  }

  const now = new Date()
  const maxExpiry = new Date(now.getTime() + MAX_RESERVATION_DAYS * 24 * 60 * 60 * 1000)
  let expiresAt = new Date(now.getTime() + DEFAULT_RESERVATION_HOURS * 60 * 60 * 1000)
  if (input.expiresAt) {
    expiresAt = new Date(input.expiresAt)
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw validationError('expiresAt', 'expiresAt must be in the future.')
    }
    if (expiresAt.getTime() > maxExpiry.getTime()) {
      throw validationError('expiresAt', `expiresAt must be within ${MAX_RESERVATION_DAYS} days.`)
    }
  }

  const today = todayUtc(now)
  const reservation = await client.$transaction(async tx => {
    // Atomic conditional update: only one concurrent reservation can flip the unit.
    const locked = await tx.inventoryUnit.updateMany({
      where: {
        id: unit.id,
        bloodBankId: bankId,
        status: 'AVAILABLE',
        screeningStatus: { in: ['PASSED', 'NOT_REQUIRED'] },
        expiryDate: { gte: today },
      },
      data: { status: 'RESERVED', reservedForRequestId: input.requestId ?? null },
    })
    if (locked.count !== 1) throw new AppError(409, 'CONFLICT', 'Unit is no longer available for reservation.')
    return tx.reservation.create({
      data: {
        inventoryUnitId: unit.id,
        requestId: input.requestId ?? null,
        bloodBankId: bankId,
        reservedById: actor.userId,
        status: 'ACTIVE',
        expiresAt,
        notes: input.notes ?? null,
      },
      include: reservationInclude,
    })
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_RESERVED',
    entityType: 'Reservation',
    entityId: reservation.id,
    metadata: {
      reservationId: reservation.id,
      unitId: unit.id,
      unitCode: unit.unitCode,
      bloodBankId: bankId,
      requestId: input.requestId ?? null,
      expiresAt: expiresAt.toISOString(),
    },
    ...meta,
  })
  return { reservation: toReservationDto(reservation) }
}

export async function listReservations(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  query: { status?: 'ACTIVE' | 'FULFILLED' | 'RELEASED' | 'CANCELLED' | 'EXPIRED'; limit: number },
  meta: RequestMeta,
): Promise<{ items: ReservationDto[] }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const rows = await client.reservation.findMany({
    where: { bloodBankId: bankId, ...(query.status ? { status: query.status } : {}) },
    include: reservationInclude,
    orderBy: { createdAt: 'desc' },
    take: query.limit,
  })
  return { items: rows.map(toReservationDto) }
}

export async function releaseReservation(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  reservationId: string,
  meta: RequestMeta,
): Promise<{ reservation: ReservationDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const reservation = await client.reservation.findFirst({
    where: { id: reservationId, bloodBankId: bankId },
    include: reservationInclude,
  })
  if (!reservation) throw notFound('Reservation not found')
  if (reservation.status !== 'ACTIVE') {
    throw new AppError(409, 'CONFLICT', `Reservation is not active (current status: ${reservation.status}).`)
  }

  const released = await client.$transaction(async tx => {
    const unitUpdate = await tx.inventoryUnit.updateMany({
      where: { id: reservation.inventoryUnitId, bloodBankId: bankId, status: 'RESERVED' },
      data: { status: 'AVAILABLE', reservedForRequestId: null },
    })
    if (unitUpdate.count !== 1) throw new AppError(409, 'CONFLICT', 'Unit is not in a reserved state and cannot be released.')
    const changed = await tx.reservation.updateMany({
      where: { id: reservation.id, status: 'ACTIVE' },
      data: { status: 'RELEASED', releasedAt: new Date() },
    })
    if (changed.count !== 1) throw new AppError(409, 'CONFLICT', 'Reservation is no longer active.')
    return tx.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationInclude })
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_RESERVATION_RELEASED',
    entityType: 'Reservation',
    entityId: reservation.id,
    metadata: { reservationId: reservation.id, unitId: reservation.inventoryUnitId, unitCode: reservation.inventoryUnit.unitCode, bloodBankId: bankId },
    ...meta,
  })
  return { reservation: toReservationDto(released) }
}

export async function fulfillReservation(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  reservationId: string,
  meta: RequestMeta,
): Promise<{ reservation: ReservationDto }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const reservation = await client.reservation.findFirst({
    where: { id: reservationId, bloodBankId: bankId },
    include: reservationInclude,
  })
  if (!reservation) throw notFound('Reservation not found')
  if (reservation.status !== 'ACTIVE') {
    throw new AppError(409, 'CONFLICT', `Reservation is not active (current status: ${reservation.status}).`)
  }

  const fulfilled = await client.$transaction(async tx => {
    const unitUpdate = await tx.inventoryUnit.updateMany({
      where: { id: reservation.inventoryUnitId, bloodBankId: bankId, status: 'RESERVED' },
      data: { status: 'ISSUED' },
    })
    if (unitUpdate.count !== 1) throw new AppError(409, 'CONFLICT', 'Unit is not in a reserved state and cannot be issued.')
    const changed = await tx.reservation.updateMany({
      where: { id: reservation.id, status: 'ACTIVE' },
      data: { status: 'FULFILLED', fulfilledAt: new Date() },
    })
    if (changed.count !== 1) throw new AppError(409, 'CONFLICT', 'Reservation is no longer active.')
    return tx.reservation.findUniqueOrThrow({ where: { id: reservation.id }, include: reservationInclude })
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'INVENTORY_RESERVATION_FULFILLED',
    entityType: 'Reservation',
    entityId: reservation.id,
    metadata: { reservationId: reservation.id, unitId: reservation.inventoryUnitId, unitCode: reservation.inventoryUnit.unitCode, bloodBankId: bankId },
    ...meta,
  })
  return { reservation: toReservationDto(fulfilled) }
}

// ---------------------------------------------------------------------------
// Summary, alerts and dashboard
// ---------------------------------------------------------------------------

export interface InventorySummaryRow {
  component: string
  componentName: string
  bloodGroup: string
  available: number
  reserved: number
  quarantined: number
  expired: number
  other: number
  total: number
}

export interface InventorySnapshot {
  summary: {
    items: InventorySummaryRow[]
    totals: { units: number; available: number; reserved: number; quarantined: number; expired: number; other: number }
    thresholds: Record<ComponentCode, number>
  }
  lowStock: LowStockAlert[]
  nearExpiry: NearExpiryAlert[]
}

const COMPONENT_ORDER: Record<string, number> = {
  WHOLE_BLOOD: 1, PACKED_RBC: 2, PLATELETS: 3, PLASMA: 4, CRYOPRECIPITATE: 5,
}

async function buildInventorySnapshot(client: PrismaClient, bankId: string, now: Date, withinDays: number): Promise<InventorySnapshot> {
  const units = await client.inventoryUnit.findMany({
    where: { bloodBankId: bankId },
    select: {
      id: true,
      unitCode: true,
      bloodGroup: true,
      status: true,
      screeningStatus: true,
      expiryDate: true,
      component: { select: { code: true, name: true } },
    },
    orderBy: { id: 'asc' },
  })

  const rows = new Map<string, InventorySummaryRow>()
  const availableCounts: Partial<Record<ComponentCode, number>> = {}
  const totals = { units: units.length, available: 0, reserved: 0, quarantined: 0, expired: 0, other: 0 }

  for (const unit of units) {
    const effective = effectiveInventoryStatus({ status: unit.status, expiryDate: unit.expiryDate }, now)
    const code = unit.component.code
    const key = `${code}:${unit.bloodGroup}`
    let row = rows.get(key)
    if (!row) {
      row = { component: code, componentName: unit.component.name, bloodGroup: unit.bloodGroup, available: 0, reserved: 0, quarantined: 0, expired: 0, other: 0, total: 0 }
      rows.set(key, row)
    }
    row.total += 1
    if (effective === 'AVAILABLE') {
      row.available += 1
      totals.available += 1
      availableCounts[code] = (availableCounts[code] ?? 0) + 1
    } else if (effective === 'RESERVED') {
      row.reserved += 1
      totals.reserved += 1
    } else if (effective === 'QUARANTINED') {
      row.quarantined += 1
      totals.quarantined += 1
    } else if (effective === 'EXPIRED') {
      row.expired += 1
      totals.expired += 1
    } else {
      row.other += 1
      totals.other += 1
    }
  }

  const items = [...rows.values()].sort(
    (a, b) => (COMPONENT_ORDER[a.component] ?? 99) - (COMPONENT_ORDER[b.component] ?? 99)
      || a.bloodGroup.localeCompare(b.bloodGroup),
  )

  const nearExpiry = computeNearExpiryAlerts(
    units.map(unit => ({
      id: unit.id,
      unitCode: unit.unitCode,
      component: unit.component.code,
      bloodGroup: unit.bloodGroup,
      status: unit.status,
      expiryDate: unit.expiryDate,
    })),
    now,
    withinDays,
  )

  return {
    summary: { items, totals, thresholds: LOW_STOCK_THRESHOLDS },
    lowStock: computeLowStockAlerts(availableCounts),
    nearExpiry,
  }
}

export async function getInventorySummary(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  meta: RequestMeta,
): Promise<InventorySnapshot['summary'] & { lowStock: LowStockAlert[]; nearExpiry: NearExpiryAlert[] }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const snapshot = await buildInventorySnapshot(client, bankId, new Date(), 3)
  return { ...snapshot.summary, lowStock: snapshot.lowStock, nearExpiry: snapshot.nearExpiry }
}

export async function getInventoryAlerts(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  query: { withinDays: number },
  meta: RequestMeta,
): Promise<{ lowStock: LowStockAlert[]; nearExpiry: NearExpiryAlert[]; thresholds: Record<ComponentCode, number>; withinDays: number }> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const snapshot = await buildInventorySnapshot(client, bankId, new Date(), query.withinDays)
  return { lowStock: snapshot.lowStock, nearExpiry: snapshot.nearExpiry, thresholds: LOW_STOCK_THRESHOLDS, withinDays: query.withinDays }
}

export async function getBloodBankDashboard(
  client: PrismaClient,
  actor: Actor,
  bankId: string,
  meta: RequestMeta,
): Promise<{
  bloodBank: BloodBankOwnerDto
  inventory: { summary: InventorySnapshot['summary']; alerts: { lowStock: LowStockAlert[]; nearExpiry: NearExpiryAlert[] } }
  reservations: { active: number }
  transfers: { outgoingOpen: number; incomingOpen: number }
}> {
  await assertBankAccess(client, actor, bankId)
  await sweepExpiredUnits(client, actor, bankId, meta)
  const bank = await client.bloodBank.findUnique({ where: { id: bankId } })
  if (!bank) throw notFound('Blood bank not found')
  const now = new Date()
  const snapshot = await buildInventorySnapshot(client, bankId, now, 3)
  const [activeReservations, outgoingOpen, incomingOpen] = await Promise.all([
    client.reservation.count({ where: { bloodBankId: bankId, status: 'ACTIVE' } }),
    client.transfer.count({ where: { fromBloodBankId: bankId, status: { in: ['REQUESTED', 'APPROVED', 'DISPATCHED'] } } }),
    client.transfer.count({ where: { toBloodBankId: bankId, status: { in: ['REQUESTED', 'APPROVED', 'DISPATCHED'] } } }),
  ])

  return {
    bloodBank: toBloodBankOwnerDto(bank),
    inventory: {
      summary: snapshot.summary,
      alerts: { lowStock: snapshot.lowStock, nearExpiry: snapshot.nearExpiry },
    },
    reservations: { active: activeReservations },
    transfers: { outgoingOpen, incomingOpen },
  }
}
