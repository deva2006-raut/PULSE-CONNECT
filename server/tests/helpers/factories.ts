import request from 'supertest'
import type { Express } from 'express'
import type {
  BloodBank,
  BloodGroup,
  ComponentCode,
  Hospital,
  InventoryStatus,
  PrismaClient,
  ScreeningStatus,
  UserStatus,
} from '../../src/generated/prisma/client.ts'
import { addDays, dateOnly } from '../../src/modules/inventory/rules.ts'

export type RoleCode =
  | 'DONOR'
  | 'PATIENT'
  | 'HOSPITAL_STAFF'
  | 'HOSPITAL_ADMIN'
  | 'BLOOD_BANK_STAFF'
  | 'BLOOD_BANK_ADMIN'
  | 'ADMIN'

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

let seq = 0
export function uniq(): number {
  seq += 1
  return seq
}

export async function createUser(
  client: PrismaClient,
  options: { email: string; role: RoleCode; passwordHash: string; fullName?: string; status?: UserStatus },
): Promise<{ id: string; email: string }> {
  const roleRow = await client.role.findUniqueOrThrow({ where: { code: options.role }, select: { id: true } })
  return client.user.create({
    data: {
      email: options.email,
      fullName: options.fullName ?? 'Test User',
      passwordHash: options.passwordHash,
      status: options.status ?? 'ACTIVE',
      emailVerifiedAt: new Date(),
      roles: { create: { roleId: roleRow.id } },
    },
    select: { id: true, email: true },
  })
}

export async function login(app: Express, email: string, password: string): Promise<string> {
  const response = await request(app).post('/api/v1/auth/login').send({ identifier: email, password }).expect(200)
  return response.body.accessToken as string
}

export async function createHospitalRow(
  client: PrismaClient,
  options: {
    name?: string
    state?: string
    district?: string
    city?: string
    verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED'
  } = {},
): Promise<Hospital> {
  const n = uniq()
  return client.hospital.create({
    data: {
      name: options.name ?? `[DEMO] Test Hospital ${n}`,
      registrationNumber: `TEST-HOSP-${n}`,
      type: 'HOSPITAL',
      phone: '+910000000001',
      email: `hospital${n}@demo.pulse-connect.example`,
      state: options.state ?? 'Maharashtra',
      district: options.district ?? 'Nagpur',
      city: options.city ?? 'Nagpur',
      verificationStatus: options.verificationStatus ?? 'VERIFIED',
      verifiedAt: options.verificationStatus === 'PENDING' || options.verificationStatus === 'REJECTED' ? null : new Date(),
    },
  })
}

export async function createBankRow(
  client: PrismaClient,
  options: {
    name?: string
    hospitalId?: string | null
    state?: string
    district?: string
    city?: string
    verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED'
  } = {},
): Promise<BloodBank> {
  const n = uniq()
  return client.bloodBank.create({
    data: {
      name: options.name ?? `[DEMO] Test Blood Bank ${n}`,
      licenseNumber: `TEST-BB-${n}`,
      hospitalId: options.hospitalId ?? null,
      phone: '+910000000002',
      email: `bank${n}@demo.pulse-connect.example`,
      state: options.state ?? 'Maharashtra',
      district: options.district ?? 'Nagpur',
      city: options.city ?? 'Nagpur',
      verificationStatus: options.verificationStatus ?? 'VERIFIED',
      verifiedAt: options.verificationStatus === 'PENDING' || options.verificationStatus === 'REJECTED' ? null : new Date(),
    },
  })
}

export async function addHospitalStaff(
  client: PrismaClient,
  userId: string,
  hospitalId: string,
  staffRole = 'COORDINATOR',
): Promise<void> {
  await client.hospitalStaff.create({ data: { userId, hospitalId, staffRole, isActive: true } })
}

export async function addBankStaff(
  client: PrismaClient,
  userId: string,
  bloodBankId: string,
  staffRole = 'COORDINATOR',
): Promise<void> {
  await client.bloodBankStaff.create({ data: { userId, bloodBankId, staffRole, isActive: true } })
}

export interface CreateUnitOptions {
  component?: ComponentCode
  bloodGroup?: BloodGroup
  collectionDate?: Date
  expiryDate?: Date
  status?: InventoryStatus
  screeningStatus?: ScreeningStatus
  unitCode?: string
  storageLocation?: string
}

export async function createUnitRow(client: PrismaClient, bankId: string, options: CreateUnitOptions = {}) {
  const n = uniq()
  const component = await client.bloodComponent.findUniqueOrThrow({
    where: { code: options.component ?? 'PACKED_RBC' },
    select: { id: true },
  })
  const today = dateOnly(new Date())
  const expiryDate = options.expiryDate ?? addDays(today, 20)
  const collectionDate = options.collectionDate ?? addDays(expiryDate, -30)
  return client.inventoryUnit.create({
    data: {
      unitCode: options.unitCode ?? `TEST-U-${n}`,
      bloodBankId: bankId,
      componentId: component.id,
      bloodGroup: options.bloodGroup ?? 'O_NEG',
      collectionDate,
      expiryDate,
      status: options.status ?? 'AVAILABLE',
      screeningStatus: options.screeningStatus ?? 'PASSED',
      storageLocation: options.storageLocation ?? 'Fridge A',
    },
  })
}

/** Returns YYYY-MM-DD for today plus an offset in days. */
export function dateOffset(days: number): string {
  return addDays(dateOnly(new Date()), days).toISOString().slice(0, 10)
}
