import type { PrismaClient } from '../../generated/prisma/client.ts'
import { AppError } from '../../lib/errors.ts'

export interface EcosystemActor {
  userId: string
  roles: string[]
  permissions: string[]
}

export function isAdminActor(actor: EcosystemActor): boolean {
  return (
    actor.roles.includes('ADMIN') ||
    actor.permissions.includes('requests.read.any') ||
    actor.permissions.includes('users.manage')
  )
}

export async function getActiveHospitalIdsForActor(client: PrismaClient, userId: string): Promise<string[]> {
  const rows = await client.hospitalStaff.findMany({
    where: { userId, isActive: true },
    select: { hospitalId: true },
  })
  return rows.map(row => row.hospitalId)
}

export async function getActiveBloodBankIdsForActor(client: PrismaClient, userId: string): Promise<string[]> {
  const rows = await client.bloodBankStaff.findMany({
    where: { userId, isActive: true },
    select: { bloodBankId: true },
  })
  return rows.map(row => row.bloodBankId)
}

export interface ResolvedFacilityScope {
  facilityKind: 'HOSPITAL' | 'BLOOD_BANK'
  facilityId: string
  hospitalId: string | null
  bloodBankId: string | null
  name: string
  city: string
  district: string
  state: string
  verificationStatus: string
  latitude: number | null
  longitude: number | null
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  if (typeof value === 'object' && value !== null && 'toNumber' in value && typeof (value as { toNumber: unknown }).toNumber === 'function') {
    const n = Number((value as { toNumber: () => number }).toNumber())
    return Number.isFinite(n) ? n : null
  }
  return null
}

export { toFiniteNumber }

/**
 * Resolves the authorized facility for a caller.
 * - Platform admins can specify hospitalId or bloodBankId, or default to the first verified facility.
 * - Hospital/blood bank staff are strictly limited to their active linked facilities.
 */
export async function resolveAuthorizedFacility(
  client: PrismaClient,
  actor: EcosystemActor,
  input: { facilityKind?: 'HOSPITAL' | 'BLOOD_BANK'; hospitalId?: string; bloodBankId?: string },
): Promise<ResolvedFacilityScope> {
  const admin = isAdminActor(actor)
  const [hospitalIds, bankIds] = admin
    ? [[], []]
    : await Promise.all([
        getActiveHospitalIdsForActor(client, actor.userId),
        getActiveBloodBankIdsForActor(client, actor.userId),
      ])

  if (input.hospitalId && input.bloodBankId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Specify either hospitalId or bloodBankId, not both.')
  }

  // Explicit hospital requested
  if (input.hospitalId || input.facilityKind === 'HOSPITAL') {
    const targetId = input.hospitalId ?? (admin ? undefined : hospitalIds[0])
    if (!admin && targetId && !hospitalIds.includes(targetId)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this hospital.')
    }
    if (!admin && !targetId) {
      throw new AppError(403, 'FORBIDDEN', 'No active hospital is linked to your account.')
    }
    const hospital = targetId
      ? await client.hospital.findUnique({
          where: { id: targetId },
          select: {
            id: true,
            name: true,
            city: true,
            district: true,
            state: true,
            verificationStatus: true,
            latitude: true,
            longitude: true,
          },
        })
      : await client.hospital.findFirst({
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            city: true,
            district: true,
            state: true,
            verificationStatus: true,
            latitude: true,
            longitude: true,
          },
        })
    if (!hospital) throw new AppError(404, 'NOT_FOUND', 'Hospital not found.')
    return {
      facilityKind: 'HOSPITAL',
      facilityId: hospital.id,
      hospitalId: hospital.id,
      bloodBankId: null,
      name: hospital.name,
      city: hospital.city,
      district: hospital.district,
      state: hospital.state,
      verificationStatus: hospital.verificationStatus,
      latitude: toFiniteNumber(hospital.latitude),
      longitude: toFiniteNumber(hospital.longitude),
    }
  }

  // Explicit blood bank requested
  if (input.bloodBankId || input.facilityKind === 'BLOOD_BANK') {
    const targetId = input.bloodBankId ?? (admin ? undefined : bankIds[0])
    if (!admin && targetId && !bankIds.includes(targetId)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this blood bank.')
    }
    if (!admin && !targetId) {
      throw new AppError(403, 'FORBIDDEN', 'No active blood bank is linked to your account.')
    }
    const bank = targetId
      ? await client.bloodBank.findUnique({
          where: { id: targetId },
          select: {
            id: true,
            name: true,
            city: true,
            district: true,
            state: true,
            verificationStatus: true,
            latitude: true,
            longitude: true,
          },
        })
      : await client.bloodBank.findFirst({
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            city: true,
            district: true,
            state: true,
            verificationStatus: true,
            latitude: true,
            longitude: true,
          },
        })
    if (!bank) throw new AppError(404, 'NOT_FOUND', 'Blood bank not found.')
    return {
      facilityKind: 'BLOOD_BANK',
      facilityId: bank.id,
      hospitalId: null,
      bloodBankId: bank.id,
      name: bank.name,
      city: bank.city,
      district: bank.district,
      state: bank.state,
      verificationStatus: bank.verificationStatus,
      latitude: toFiniteNumber(bank.latitude),
      longitude: toFiniteNumber(bank.longitude),
    }
  }

  // Auto-resolve caller's primary linked facility
  if (!admin) {
    if (bankIds.length > 0) {
      return resolveAuthorizedFacility(client, actor, { facilityKind: 'BLOOD_BANK', bloodBankId: bankIds[0] })
    }
    if (hospitalIds.length > 0) {
      return resolveAuthorizedFacility(client, actor, { facilityKind: 'HOSPITAL', hospitalId: hospitalIds[0] })
    }
    throw new AppError(403, 'FORBIDDEN', 'No active hospital or blood bank is linked to your account.')
  }

  // Admin default: first blood bank, else first hospital
  const bank = await client.bloodBank.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  if (bank) return resolveAuthorizedFacility(client, actor, { facilityKind: 'BLOOD_BANK', bloodBankId: bank.id })

  const hospital = await client.hospital.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  if (hospital) return resolveAuthorizedFacility(client, actor, { facilityKind: 'HOSPITAL', hospitalId: hospital.id })

  throw new AppError(404, 'NOT_FOUND', 'No facilities exist in the system yet.')
}

export async function assertSimulationAccess(
  client: PrismaClient,
  actor: EcosystemActor,
  row: { hospitalId: string | null; bloodBankId: string | null; createdById: string },
): Promise<void> {
  if (isAdminActor(actor)) return
  if (row.hospitalId) {
    const hospitalIds = await getActiveHospitalIdsForActor(client, actor.userId)
    if (hospitalIds.includes(row.hospitalId)) return
  }
  if (row.bloodBankId) {
    const bankIds = await getActiveBloodBankIdsForActor(client, actor.userId)
    if (bankIds.includes(row.bloodBankId)) return
  }
  throw new AppError(403, 'FORBIDDEN', 'You do not have access to this facility simulation.')
}
