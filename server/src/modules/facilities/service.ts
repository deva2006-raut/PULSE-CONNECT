import type { BloodBank, Hospital, Prisma, PrismaClient, RequestStatus, VerificationStatus } from '../../generated/prisma/client.ts'
import { decryptField, encryptField } from '../../lib/encryption.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { safeAudit } from '../users/service.ts'
import { requestInclude, toLifecycleStatus, toRequestDto, type LifecycleStatus, type RequestDto } from '../requests/dto.ts'
import { publishRealtime } from '../realtime/publisher.ts'

export interface Actor {
  userId: string
  roles: string[]
  permissions: string[]
}

type FacilityKind = 'HOSPITAL' | 'BLOOD_BANK'

const OPEN_REQUEST_STATUSES: RequestStatus[] = [
  'SUBMITTED', 'VALIDATED', 'MATCHING', 'DONORS_NOTIFIED', 'DONOR_RESPONDED', 'ESCALATED', 'HOSPITAL_CONFIRMED',
]

const LIFECYCLE_TO_DB: Record<LifecycleStatus, RequestStatus[]> = {
  PENDING: ['SUBMITTED'],
  VERIFIED: ['VALIDATED'],
  MATCHING: ['MATCHING', 'DONORS_NOTIFIED', 'ESCALATED'],
  MATCHED: ['DONOR_RESPONDED'],
  IN_PROGRESS: ['HOSPITAL_CONFIRMED'],
  FULFILLED: ['FULFILLED'],
  CANCELLED: ['CANCELLED'],
  EXPIRED: ['EXPIRED'],
}

const VERIFICATION_TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  UNVERIFIED: ['VERIFIED', 'REJECTED'],
  PENDING: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['EXPIRED'],
  REJECTED: ['VERIFIED'],
  EXPIRED: ['VERIFIED'],
}

const PLATFORM_ADMIN_PERMISSION = 'requests.read.any'

export function isPlatformAdmin(actor: Actor): boolean {
  return actor.permissions.includes(PLATFORM_ADMIN_PERMISSION)
}

export function actorRole(actor: Actor): string | null {
  return actor.roles[0] ?? null
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}

async function audit(client: PrismaClient, input: Parameters<typeof safeAudit>[1]): Promise<void> {
  await safeAudit(client, input)
}

export async function getActiveHospitalIds(client: PrismaClient, userId: string): Promise<string[]> {
  const links = await client.hospitalStaff.findMany({ where: { userId, isActive: true }, select: { hospitalId: true } })
  return links.map(link => link.hospitalId)
}

export async function getActiveBankIds(client: PrismaClient, userId: string): Promise<string[]> {
  const links = await client.bloodBankStaff.findMany({ where: { userId, isActive: true }, select: { bloodBankId: true } })
  return links.map(link => link.bloodBankId)
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface HospitalPublicDto {
  id: string
  name: string
  type: string
  state: string
  district: string
  city: string
  verificationStatus: string
}

export interface HospitalOwnerDto extends HospitalPublicDto {
  registrationNumber: string
  phone: string
  email: string | null
  area: string | null
  address: string | null
  latitude: number | null
  longitude: number | null
  verifiedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface BloodBankPublicDto {
  id: string
  name: string
  state: string
  district: string
  city: string
  hospitalId: string | null
  verificationStatus: string
}

export interface BloodBankOwnerDto extends BloodBankPublicDto {
  licenseNumber: string
  phone: string
  email: string | null
  area: string | null
  address: string | null
  latitude: number | null
  longitude: number | null
  verifiedAt: string | null
  createdAt: string
  updatedAt: string
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null)
const num = (value: Prisma.Decimal | null): number | null => (value === null ? null : Number(value))

function safeDecrypt(value: string | null): string | null {
  if (!value) return null
  try {
    return decryptField(value)
  } catch {
    return null
  }
}

export function toHospitalPublicDto(row: Hospital): HospitalPublicDto {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    state: row.state,
    district: row.district,
    city: row.city,
    verificationStatus: row.verificationStatus,
  }
}

export function toHospitalOwnerDto(row: Hospital): HospitalOwnerDto {
  return {
    ...toHospitalPublicDto(row),
    registrationNumber: row.registrationNumber,
    phone: row.phone,
    email: row.email,
    area: row.area,
    address: safeDecrypt(row.addressEncrypted),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    verifiedAt: iso(row.verifiedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function toBloodBankPublicDto(row: BloodBank): BloodBankPublicDto {
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    district: row.district,
    city: row.city,
    hospitalId: row.hospitalId,
    verificationStatus: row.verificationStatus,
  }
}

export function toBloodBankOwnerDto(row: BloodBank): BloodBankOwnerDto {
  return {
    ...toBloodBankPublicDto(row),
    licenseNumber: row.licenseNumber,
    phone: row.phone,
    email: row.email,
    area: row.area,
    address: safeDecrypt(row.addressEncrypted),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    verifiedAt: iso(row.verifiedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function loadOwnerHospital(client: PrismaClient, hospitalId: string): Promise<HospitalOwnerDto> {
  const row = await client.hospital.findUnique({ where: { id: hospitalId } })
  if (!row) throw notFound('Hospital not found')
  return toHospitalOwnerDto(row)
}

async function loadOwnerBloodBank(client: PrismaClient, bloodBankId: string): Promise<BloodBankOwnerDto> {
  const row = await client.bloodBank.findUnique({ where: { id: bloodBankId } })
  if (!row) throw notFound('Blood bank not found')
  return toBloodBankOwnerDto(row)
}

export async function getOwnedHospitalDto(client: PrismaClient, hospitalId: string): Promise<HospitalOwnerDto> {
  return loadOwnerHospital(client, hospitalId)
}

export async function getOwnedBloodBankDto(client: PrismaClient, bloodBankId: string): Promise<BloodBankOwnerDto> {
  return loadOwnerBloodBank(client, bloodBankId)
}

// ---------------------------------------------------------------------------
// Scope checks
// ---------------------------------------------------------------------------

async function isActiveHospitalStaff(client: PrismaClient, userId: string, hospitalId: string): Promise<boolean> {
  const link = await client.hospitalStaff.findUnique({
    where: { userId_hospitalId: { userId, hospitalId } },
    select: { isActive: true },
  })
  return Boolean(link?.isActive)
}

async function isActiveBankStaff(client: PrismaClient, userId: string, bloodBankId: string): Promise<boolean> {
  const link = await client.bloodBankStaff.findUnique({
    where: { userId_bloodBankId: { userId, bloodBankId } },
    select: { isActive: true },
  })
  return Boolean(link?.isActive)
}

async function assertHospitalManager(client: PrismaClient, actor: Actor, hospitalId: string): Promise<void> {
  if (isPlatformAdmin(actor)) return
  if (await isActiveHospitalStaff(client, actor.userId, hospitalId)) return
  throw new AppError(403, 'FORBIDDEN', 'You are not authorized to manage this hospital.')
}

async function assertBankManager(client: PrismaClient, actor: Actor, bloodBankId: string): Promise<void> {
  if (isPlatformAdmin(actor)) return
  if (await isActiveBankStaff(client, actor.userId, bloodBankId)) return
  throw new AppError(403, 'FORBIDDEN', 'You are not authorized to manage this blood bank.')
}

// ---------------------------------------------------------------------------
// Hospital registration, profile and dashboard
// ---------------------------------------------------------------------------

export interface RegisterHospitalInput {
  name: string
  registrationNumber: string
  type: string
  phone: string
  email?: string
  state: string
  district: string
  city: string
  area?: string
  address?: string
  latitude?: number
  longitude?: number
  documentType?: string
}

export async function registerHospital(
  client: PrismaClient,
  actor: Actor,
  input: RegisterHospitalInput,
  meta: RequestMeta,
): Promise<{ hospital: HospitalOwnerDto }> {
  const duplicate = await client.hospital.findUnique({
    where: { registrationNumber: input.registrationNumber },
    select: { id: true },
  })
  if (duplicate) throw new AppError(409, 'CONFLICT', 'A hospital with this registration number already exists.')

  const ownerRole = await client.role.findUnique({ where: { code: 'HOSPITAL_ADMIN' }, select: { id: true } })
  if (!ownerRole) throw new AppError(500, 'INTERNAL_ERROR', 'Role reference data is missing. Run the database seed.')

  let hospitalId: string
  try {
    hospitalId = await client.$transaction(async tx => {
      const hospital = await tx.hospital.create({
        data: {
          name: input.name,
          registrationNumber: input.registrationNumber,
          type: input.type,
          phone: input.phone,
          email: input.email ?? null,
          state: input.state,
          district: input.district,
          city: input.city,
          area: input.area ?? null,
          addressEncrypted: input.address ? encryptField(input.address) : null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          verificationStatus: 'PENDING',
          createdById: actor.userId,
        },
        select: { id: true },
      })
      await tx.verificationRecord.create({
        data: {
          subjectType: 'HOSPITAL',
          subjectId: hospital.id,
          status: 'PENDING',
          documentType: input.documentType ?? null,
          submittedById: actor.userId,
        },
      })
      await tx.userRole.upsert({
        where: { userId_roleId: { userId: actor.userId, roleId: ownerRole.id } },
        update: {},
        create: { userId: actor.userId, roleId: ownerRole.id, assignedBy: actor.userId },
      })
      await tx.hospitalStaff.upsert({
        where: { userId_hospitalId: { userId: actor.userId, hospitalId: hospital.id } },
        update: { isActive: true, staffRole: 'ADMIN' },
        create: { userId: actor.userId, hospitalId: hospital.id, staffRole: 'ADMIN' },
      })
      return hospital.id
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, 'CONFLICT', 'A hospital with this registration number already exists.')
    throw error
  }

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'HOSPITAL_REGISTERED',
    entityType: 'Hospital',
    entityId: hospitalId,
    metadata: { verificationStatus: 'PENDING' },
    ...meta,
  })
  return { hospital: await loadOwnerHospital(client, hospitalId) }
}

export async function getHospitalProfile(
  client: PrismaClient,
  actor: Actor,
  hospitalId: string,
): Promise<{ hospital: HospitalPublicDto | HospitalOwnerDto; view: 'public' | 'owner' }> {
  const row = await client.hospital.findUnique({ where: { id: hospitalId } })
  if (!row) throw notFound('Hospital not found')
  if (isPlatformAdmin(actor) || (await isActiveHospitalStaff(client, actor.userId, hospitalId))) {
    return { hospital: toHospitalOwnerDto(row), view: 'owner' }
  }
  if (row.verificationStatus === 'VERIFIED') {
    return { hospital: toHospitalPublicDto(row), view: 'public' }
  }
  throw notFound('Hospital not found')
}

export interface UpdateHospitalInput {
  name?: string
  type?: string
  phone?: string
  email?: string
  state?: string
  district?: string
  city?: string
  area?: string
  address?: string
  latitude?: number
  longitude?: number
}

export async function updateHospitalProfile(
  client: PrismaClient,
  actor: Actor,
  hospitalId: string,
  input: UpdateHospitalInput,
  meta: RequestMeta,
): Promise<{ hospital: HospitalOwnerDto }> {
  const row = await client.hospital.findUnique({ where: { id: hospitalId }, select: { id: true } })
  if (!row) throw notFound('Hospital not found')
  await assertHospitalManager(client, actor, hospitalId)

  const data: Prisma.HospitalUpdateInput = {}
  if (input.name !== undefined) data.name = input.name
  if (input.type !== undefined) data.type = input.type
  if (input.phone !== undefined) data.phone = input.phone
  if (input.email !== undefined) data.email = input.email
  if (input.state !== undefined) data.state = input.state
  if (input.district !== undefined) data.district = input.district
  if (input.city !== undefined) data.city = input.city
  if (input.area !== undefined) data.area = input.area
  if (input.address !== undefined) data.addressEncrypted = encryptField(input.address)
  if (input.latitude !== undefined) data.latitude = input.latitude
  if (input.longitude !== undefined) data.longitude = input.longitude

  await client.hospital.update({ where: { id: hospitalId }, data })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'HOSPITAL_PROFILE_UPDATED',
    entityType: 'Hospital',
    entityId: hospitalId,
    metadata: { fields: Object.keys(input).sort() },
    ...meta,
  })
  return { hospital: await loadOwnerHospital(client, hospitalId) }
}

export async function listMyHospitals(client: PrismaClient, actor: Actor): Promise<{ items: HospitalOwnerDto[] }> {
  const rows = await client.hospital.findMany({
    where: { staff: { some: { userId: actor.userId, isActive: true } } },
    orderBy: { name: 'asc' },
  })
  return { items: rows.map(toHospitalOwnerDto) }
}

export async function getHospitalDashboard(
  client: PrismaClient,
  actor: Actor,
  hospitalId: string,
): Promise<{
  hospital: HospitalOwnerDto
  requests: {
    total: number
    open: number
    byStatus: Array<{ dbStatus: string; status: LifecycleStatus; count: number }>
    recent: RequestDto[]
  }
  staff: { total: number; active: number }
  bloodBanks: Array<{ id: string; name: string; verificationStatus: string }>
}> {
  const hospital = await client.hospital.findUnique({ where: { id: hospitalId } })
  if (!hospital) throw notFound('Hospital not found')
  await assertHospitalManager(client, actor, hospitalId)

  const [grouped, recent, staffTotal, staffActive, bloodBanks] = await Promise.all([
    client.bloodRequest.groupBy({ by: ['status'], where: { hospitalId }, _count: { _all: true } }),
    client.bloodRequest.findMany({
      where: { hospitalId },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    client.hospitalStaff.count({ where: { hospitalId } }),
    client.hospitalStaff.count({ where: { hospitalId, isActive: true } }),
    client.bloodBank.findMany({
      where: { hospitalId },
      select: { id: true, name: true, verificationStatus: true },
      orderBy: { name: 'asc' },
    }),
  ])

  const byStatus = grouped.map(entry => ({
    dbStatus: entry.status,
    status: toLifecycleStatus(entry.status),
    count: entry._count._all,
  }))
  const total = byStatus.reduce((sum, entry) => sum + entry.count, 0)
  const open = grouped
    .filter(entry => OPEN_REQUEST_STATUSES.includes(entry.status))
    .reduce((sum, entry) => sum + entry._count._all, 0)

  return {
    hospital: toHospitalOwnerDto(hospital),
    requests: {
      total,
      open,
      byStatus,
      recent: recent.map(row => toRequestDto(row)),
    },
    staff: { total: staffTotal, active: staffActive },
    bloodBanks,
  }
}

export async function listHospitalRequests(
  client: PrismaClient,
  actor: Actor,
  hospitalId: string,
  query: { status?: LifecycleStatus; limit: number; cursor?: string },
): Promise<{ items: RequestDto[]; nextCursor: string | null }> {
  const hospital = await client.hospital.findUnique({ where: { id: hospitalId }, select: { id: true } })
  if (!hospital) throw notFound('Hospital not found')
  await assertHospitalManager(client, actor, hospitalId)

  const where: Prisma.BloodRequestWhereInput = {
    hospitalId,
    ...(query.status ? { status: { in: LIFECYCLE_TO_DB[query.status] } } : {}),
  }
  const rows = await client.bloodRequest.findMany({
    where,
    include: requestInclude,
    orderBy: { id: 'desc' },
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  return {
    items: page.map(row => toRequestDto(row)),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  }
}

// ---------------------------------------------------------------------------
// Blood bank registration and profile
// ---------------------------------------------------------------------------

export interface RegisterBloodBankInput {
  name: string
  licenseNumber: string
  hospitalId?: string
  phone: string
  email?: string
  state: string
  district: string
  city: string
  area?: string
  address?: string
  latitude?: number
  longitude?: number
  documentType?: string
}

export async function registerBloodBank(
  client: PrismaClient,
  actor: Actor,
  input: RegisterBloodBankInput,
  meta: RequestMeta,
): Promise<{ bloodBank: BloodBankOwnerDto }> {
  const duplicate = await client.bloodBank.findUnique({
    where: { licenseNumber: input.licenseNumber },
    select: { id: true },
  })
  if (duplicate) throw new AppError(409, 'CONFLICT', 'A blood bank with this license number already exists.')

  if (input.hospitalId) {
    const hospital = await client.hospital.findUnique({ where: { id: input.hospitalId }, select: { id: true } })
    if (!hospital) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
        { path: 'hospitalId', message: 'Hospital not found.' },
      ])
    }
  }

  const ownerRole = await client.role.findUnique({ where: { code: 'BLOOD_BANK_ADMIN' }, select: { id: true } })
  if (!ownerRole) throw new AppError(500, 'INTERNAL_ERROR', 'Role reference data is missing. Run the database seed.')

  let bloodBankId: string
  try {
    bloodBankId = await client.$transaction(async tx => {
      const bank = await tx.bloodBank.create({
        data: {
          name: input.name,
          licenseNumber: input.licenseNumber,
          hospitalId: input.hospitalId ?? null,
          phone: input.phone,
          email: input.email ?? null,
          state: input.state,
          district: input.district,
          city: input.city,
          area: input.area ?? null,
          addressEncrypted: input.address ? encryptField(input.address) : null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          verificationStatus: 'PENDING',
          createdById: actor.userId,
        },
        select: { id: true },
      })
      await tx.verificationRecord.create({
        data: {
          subjectType: 'BLOOD_BANK',
          subjectId: bank.id,
          status: 'PENDING',
          documentType: input.documentType ?? null,
          submittedById: actor.userId,
        },
      })
      await tx.userRole.upsert({
        where: { userId_roleId: { userId: actor.userId, roleId: ownerRole.id } },
        update: {},
        create: { userId: actor.userId, roleId: ownerRole.id, assignedBy: actor.userId },
      })
      await tx.bloodBankStaff.upsert({
        where: { userId_bloodBankId: { userId: actor.userId, bloodBankId: bank.id } },
        update: { isActive: true, staffRole: 'ADMIN' },
        create: { userId: actor.userId, bloodBankId: bank.id, staffRole: 'ADMIN' },
      })
      return bank.id
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, 'CONFLICT', 'A blood bank with this license number already exists.')
    throw error
  }

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'BLOOD_BANK_REGISTERED',
    entityType: 'BloodBank',
    entityId: bloodBankId,
    metadata: { verificationStatus: 'PENDING' },
    ...meta,
  })
  return { bloodBank: await loadOwnerBloodBank(client, bloodBankId) }
}

export async function getBloodBankProfile(
  client: PrismaClient,
  actor: Actor,
  bloodBankId: string,
): Promise<{ bloodBank: BloodBankPublicDto | BloodBankOwnerDto; view: 'public' | 'owner' }> {
  const row = await client.bloodBank.findUnique({ where: { id: bloodBankId } })
  if (!row) throw notFound('Blood bank not found')
  if (isPlatformAdmin(actor) || (await isActiveBankStaff(client, actor.userId, bloodBankId))) {
    return { bloodBank: toBloodBankOwnerDto(row), view: 'owner' }
  }
  if (row.verificationStatus === 'VERIFIED') {
    return { bloodBank: toBloodBankPublicDto(row), view: 'public' }
  }
  throw notFound('Blood bank not found')
}

export interface UpdateBloodBankInput {
  name?: string
  hospitalId?: string
  phone?: string
  email?: string
  state?: string
  district?: string
  city?: string
  area?: string
  address?: string
  latitude?: number
  longitude?: number
}

export async function updateBloodBankProfile(
  client: PrismaClient,
  actor: Actor,
  bloodBankId: string,
  input: UpdateBloodBankInput,
  meta: RequestMeta,
): Promise<{ bloodBank: BloodBankOwnerDto }> {
  const row = await client.bloodBank.findUnique({ where: { id: bloodBankId }, select: { id: true } })
  if (!row) throw notFound('Blood bank not found')
  await assertBankManager(client, actor, bloodBankId)

  if (input.hospitalId) {
    const hospital = await client.hospital.findUnique({ where: { id: input.hospitalId }, select: { id: true } })
    if (!hospital) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
        { path: 'hospitalId', message: 'Hospital not found.' },
      ])
    }
  }

  const data: Prisma.BloodBankUpdateInput = {}
  if (input.name !== undefined) data.name = input.name
  if (input.hospitalId !== undefined) data.hospital = { connect: { id: input.hospitalId } }
  if (input.phone !== undefined) data.phone = input.phone
  if (input.email !== undefined) data.email = input.email
  if (input.state !== undefined) data.state = input.state
  if (input.district !== undefined) data.district = input.district
  if (input.city !== undefined) data.city = input.city
  if (input.area !== undefined) data.area = input.area
  if (input.address !== undefined) data.addressEncrypted = encryptField(input.address)
  if (input.latitude !== undefined) data.latitude = input.latitude
  if (input.longitude !== undefined) data.longitude = input.longitude

  await client.bloodBank.update({ where: { id: bloodBankId }, data })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'BLOOD_BANK_PROFILE_UPDATED',
    entityType: 'BloodBank',
    entityId: bloodBankId,
    metadata: { fields: Object.keys(input).sort() },
    ...meta,
  })
  return { bloodBank: await loadOwnerBloodBank(client, bloodBankId) }
}

export async function listMyBloodBanks(client: PrismaClient, actor: Actor): Promise<{ items: BloodBankOwnerDto[] }> {
  const rows = await client.bloodBank.findMany({
    where: { staff: { some: { userId: actor.userId, isActive: true } } },
    orderBy: { name: 'asc' },
  })
  return { items: rows.map(toBloodBankOwnerDto) }
}

// ---------------------------------------------------------------------------
// Staff linking and role management
// ---------------------------------------------------------------------------

const STAFF_SELECT = { id: true, userId: true, staffRole: true, isActive: true } as const

export interface LinkStaffInput {
  userId: string
  staffRole: string
}

async function assertOrgExists(client: PrismaClient, kind: FacilityKind, orgId: string): Promise<void> {
  const exists = kind === 'HOSPITAL'
    ? await client.hospital.findUnique({ where: { id: orgId }, select: { id: true } })
    : await client.bloodBank.findUnique({ where: { id: orgId }, select: { id: true } })
  if (!exists) throw notFound(kind === 'HOSPITAL' ? 'Hospital not found' : 'Blood bank not found')
}

export async function listOrgStaff(
  client: PrismaClient,
  actor: Actor,
  kind: FacilityKind,
  orgId: string,
): Promise<{ items: Array<{ id: string; userId: string; fullName: string; staffRole: string; isActive: boolean; createdAt: string }> }> {
  await assertOrgExists(client, kind, orgId)
  if (kind === 'HOSPITAL') await assertHospitalManager(client, actor, orgId)
  else await assertBankManager(client, actor, orgId)

  if (kind === 'HOSPITAL') {
    const rows = await client.hospitalStaff.findMany({
      where: { hospitalId: orgId },
      select: { id: true, userId: true, staffRole: true, isActive: true, createdAt: true, user: { select: { fullName: true } } },
      orderBy: { createdAt: 'asc' },
    })
    return { items: rows.map(row => ({ id: row.id, userId: row.userId, fullName: row.user.fullName, staffRole: row.staffRole, isActive: row.isActive, createdAt: row.createdAt.toISOString() })) }
  }
  const rows = await client.bloodBankStaff.findMany({
    where: { bloodBankId: orgId },
    select: { id: true, userId: true, staffRole: true, isActive: true, createdAt: true, user: { select: { fullName: true } } },
    orderBy: { createdAt: 'asc' },
  })
  return { items: rows.map(row => ({ id: row.id, userId: row.userId, fullName: row.user.fullName, staffRole: row.staffRole, isActive: row.isActive, createdAt: row.createdAt.toISOString() })) }
}

export async function linkOrgStaff(
  client: PrismaClient,
  actor: Actor,
  kind: FacilityKind,
  orgId: string,
  input: LinkStaffInput,
  meta: RequestMeta,
): Promise<{ staff: { id: string; userId: string; hospitalId?: string; bloodBankId?: string; staffRole: string; isActive: boolean } }> {
  await assertOrgExists(client, kind, orgId)
  if (kind === 'HOSPITAL') await assertHospitalManager(client, actor, orgId)
  else await assertBankManager(client, actor, orgId)

  const user = await client.user.findUnique({ where: { id: input.userId }, select: { id: true, deletedAt: true } })
  if (!user || user.deletedAt) throw notFound('User not found')

  const isAdminRole = input.staffRole.trim().toUpperCase() === 'ADMIN'
  const roleCode = kind === 'HOSPITAL'
    ? (isAdminRole ? 'HOSPITAL_ADMIN' : 'HOSPITAL_STAFF')
    : (isAdminRole ? 'BLOOD_BANK_ADMIN' : 'BLOOD_BANK_STAFF')
  const roleRow = await client.role.findUnique({ where: { code: roleCode }, select: { id: true } })
  if (!roleRow) throw new AppError(500, 'INTERNAL_ERROR', 'Role reference data is missing. Run the database seed.')

  const staff = await client.$transaction(async tx => {
    await tx.userRole.upsert({
      where: { userId_roleId: { userId: input.userId, roleId: roleRow.id } },
      update: {},
      create: { userId: input.userId, roleId: roleRow.id, assignedBy: actor.userId },
    })
    if (kind === 'HOSPITAL') {
      return tx.hospitalStaff.upsert({
        where: { userId_hospitalId: { userId: input.userId, hospitalId: orgId } },
        update: { isActive: true, staffRole: input.staffRole },
        create: { userId: input.userId, hospitalId: orgId, staffRole: input.staffRole },
        select: STAFF_SELECT,
      })
    }
    return tx.bloodBankStaff.upsert({
      where: { userId_bloodBankId: { userId: input.userId, bloodBankId: orgId } },
      update: { isActive: true, staffRole: input.staffRole },
      create: { userId: input.userId, bloodBankId: orgId, staffRole: input.staffRole },
      select: STAFF_SELECT,
    })
  })

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: kind === 'HOSPITAL' ? 'HOSPITAL_STAFF_LINKED' : 'BLOOD_BANK_STAFF_LINKED',
    entityType: kind === 'HOSPITAL' ? 'HospitalStaff' : 'BloodBankStaff',
    entityId: staff.id,
    metadata: {
      ...(kind === 'HOSPITAL' ? { hospitalId: orgId } : { bloodBankId: orgId }),
      userId: input.userId,
      staffRole: input.staffRole,
      assignedRole: roleCode,
    },
    ...meta,
  })

  return {
    staff: kind === 'HOSPITAL'
      ? { ...staff, hospitalId: orgId }
      : { ...staff, bloodBankId: orgId },
  }
}

export async function updateOrgStaff(
  client: PrismaClient,
  actor: Actor,
  kind: FacilityKind,
  orgId: string,
  staffId: string,
  input: { staffRole?: string; isActive?: boolean },
  meta: RequestMeta,
): Promise<{ staff: { id: string; userId: string; hospitalId?: string; bloodBankId?: string; staffRole: string; isActive: boolean } }> {
  await assertOrgExists(client, kind, orgId)
  if (kind === 'HOSPITAL') await assertHospitalManager(client, actor, orgId)
  else await assertBankManager(client, actor, orgId)

  if (kind === 'HOSPITAL') {
    const row = await client.hospitalStaff.findFirst({ where: { id: staffId, hospitalId: orgId }, select: { id: true, userId: true } })
    if (!row) throw notFound('Staff link not found')
    if (input.isActive === false && row.userId === actor.userId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
        { path: 'isActive', message: 'You cannot deactivate your own staff link.' },
      ])
    }
    const staff = await client.hospitalStaff.update({
      where: { id: staffId },
      data: { ...(input.staffRole !== undefined ? { staffRole: input.staffRole } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}) },
      select: STAFF_SELECT,
    })
    await audit(client, {
      actorId: actor.userId,
      actorRole: actorRole(actor),
      action: 'HOSPITAL_STAFF_UPDATED',
      entityType: 'HospitalStaff',
      entityId: staffId,
      metadata: { hospitalId: orgId, userId: row.userId, ...(input.staffRole !== undefined ? { staffRole: input.staffRole } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}) },
      ...meta,
    })
    return { staff: { ...staff, hospitalId: orgId } }
  }

  const row = await client.bloodBankStaff.findFirst({ where: { id: staffId, bloodBankId: orgId }, select: { id: true, userId: true } })
  if (!row) throw notFound('Staff link not found')
  if (input.isActive === false && row.userId === actor.userId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
      { path: 'isActive', message: 'You cannot deactivate your own staff link.' },
    ])
  }
  const staff = await client.bloodBankStaff.update({
    where: { id: staffId },
    data: { ...(input.staffRole !== undefined ? { staffRole: input.staffRole } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}) },
    select: STAFF_SELECT,
  })
  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action: 'BLOOD_BANK_STAFF_UPDATED',
    entityType: 'BloodBankStaff',
    entityId: staffId,
    metadata: { bloodBankId: orgId, userId: row.userId, ...(input.staffRole !== undefined ? { staffRole: input.staffRole } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}) },
    ...meta,
  })
  return { staff: { ...staff, bloodBankId: orgId } }
}

// ---------------------------------------------------------------------------
// Admin verification workflow
// ---------------------------------------------------------------------------

export interface VerifyFacilityInput {
  decision: 'VERIFIED' | 'REJECTED' | 'EXPIRED'
  notes?: string
}

export async function reviewFacilityVerification(
  client: PrismaClient,
  actor: Actor,
  kind: FacilityKind,
  orgId: string,
  input: VerifyFacilityInput,
  meta: RequestMeta,
): Promise<{ hospital?: HospitalOwnerDto; bloodBank?: BloodBankOwnerDto }> {
  const current = kind === 'HOSPITAL'
    ? await client.hospital.findUnique({ where: { id: orgId }, select: { id: true, verificationStatus: true, verifiedAt: true, verifiedById: true } })
    : await client.bloodBank.findUnique({ where: { id: orgId }, select: { id: true, verificationStatus: true, verifiedAt: true, verifiedById: true } })
  if (!current) throw notFound(kind === 'HOSPITAL' ? 'Hospital not found' : 'Blood bank not found')

  const allowed = VERIFICATION_TRANSITIONS[current.verificationStatus]
  if (!allowed.includes(input.decision)) {
    throw new AppError(409, 'CONFLICT', `Verification cannot move from ${current.verificationStatus} to ${input.decision}.`)
  }

  const now = new Date()
  const verifiedAt = input.decision === 'VERIFIED' ? now : input.decision === 'REJECTED' ? null : current.verifiedAt
  const verifiedById = input.decision === 'REJECTED' ? null : input.decision === 'VERIFIED' ? actor.userId : current.verifiedById
  const subjectType = kind === 'HOSPITAL' ? 'HOSPITAL' : 'BLOOD_BANK'

  await client.$transaction(async tx => {
    if (kind === 'HOSPITAL') {
      await tx.hospital.update({ where: { id: orgId }, data: { verificationStatus: input.decision, verifiedAt, verifiedById } })
    } else {
      await tx.bloodBank.update({ where: { id: orgId }, data: { verificationStatus: input.decision, verifiedAt, verifiedById } })
    }
    const latest = await tx.verificationRecord.findFirst({
      where: { subjectType, subjectId: orgId },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })
    if (latest) {
      await tx.verificationRecord.update({
        where: { id: latest.id },
        data: { status: input.decision, reviewedById: actor.userId, reviewedAt: now, reviewNotes: input.notes ?? null },
      })
    } else {
      await tx.verificationRecord.create({
        data: {
          subjectType,
          subjectId: orgId,
          status: input.decision,
          submittedById: null,
          reviewedById: actor.userId,
          reviewedAt: now,
          reviewNotes: input.notes ?? null,
        },
      })
    }
  })

  const action = kind === 'HOSPITAL'
    ? ({ VERIFIED: 'HOSPITAL_VERIFIED', REJECTED: 'HOSPITAL_REJECTED', EXPIRED: 'HOSPITAL_VERIFICATION_EXPIRED' } as const)[input.decision]
    : ({ VERIFIED: 'BLOOD_BANK_VERIFIED', REJECTED: 'BLOOD_BANK_REJECTED', EXPIRED: 'BLOOD_BANK_VERIFICATION_EXPIRED' } as const)[input.decision]

  await audit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor),
    action,
    entityType: kind === 'HOSPITAL' ? 'Hospital' : 'BloodBank',
    entityId: orgId,
    metadata: { from: current.verificationStatus, to: input.decision },
    ...meta,
  })

  publishRealtime({
    type: 'facility.verification_changed',
    data: { facilityKind: kind, facilityId: orgId, verificationStatus: input.decision },
    scopes: [
      { kind: 'admin' },
      kind === 'HOSPITAL' ? { kind: 'hospital', id: orgId } : { kind: 'blood_bank', id: orgId },
    ],
  })

  if (kind === 'HOSPITAL') return { hospital: await loadOwnerHospital(client, orgId) }
  return { bloodBank: await loadOwnerBloodBank(client, orgId) }
}

export async function listAdminFacilities(
  client: PrismaClient,
  kind: FacilityKind,
  query: { verificationStatus?: VerificationStatus; limit: number; cursor?: string },
): Promise<{ items: Array<HospitalOwnerDto | BloodBankOwnerDto>; nextCursor: string | null }> {
  const where = query.verificationStatus ? { verificationStatus: query.verificationStatus } : {}
  const pagination = {
    orderBy: { id: 'desc' as const },
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  }
  if (kind === 'HOSPITAL') {
    const rows = await client.hospital.findMany({ where, ...pagination })
    const hasMore = rows.length > query.limit
    const page = hasMore ? rows.slice(0, query.limit) : rows
    return { items: page.map(toHospitalOwnerDto), nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null }
  }
  const rows = await client.bloodBank.findMany({ where, ...pagination })
  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  return { items: page.map(toBloodBankOwnerDto), nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null }
}
