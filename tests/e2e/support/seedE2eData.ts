// Runs inside the server toolchain via tsx. It resets and seeds ONLY the
// dedicated pulse_connect_test schema, then prepares synthetic login accounts.
import { seedDatabase } from '../../../server/src/db/seed.ts'
import { prisma } from '../../../server/src/lib/prisma.ts'
import { hashPassword } from '../../../server/src/lib/password.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../../../server/tests/helpers/testDatabase.ts'
import {
  DEMO_BLOOD_BANK_LICENSE,
  DEMO_HOSPITAL_REGISTRATION,
  E2E_PASSWORD,
  E2E_USERS,
} from './config.ts'

async function ensureSyntheticUser(email: string, fullName: string, roleCode: string, passwordHash: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode }, select: { id: true } })
  const user = await prisma.user.upsert({
    where: { email },
    update: {
      fullName,
      passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      failedLoginCount: 0,
      lockedUntil: null,
      deletedAt: null,
    },
    create: {
      email,
      fullName,
      passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  })
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    update: {},
    create: { userId: user.id, roleId: role.id },
  })
  return user
}

async function main() {
  // Fail closed before any write if the target is not the local test schema.
  resolveTestDatabaseUrl()
  if (!process.env.DATABASE_URL || new URL(process.env.DATABASE_URL).searchParams.get('schema') !== 'pulse_connect_test') {
    throw new Error('E2E fixture setup requires DATABASE_URL to select pulse_connect_test.')
  }

  await resetTestDatabase(prisma)
  await seedDatabase(prisma, { mode: 'demo' })

  const passwordHash = await hashPassword(E2E_PASSWORD)

  // Demo accounts cannot log in until a password is set. These are synthetic
  // fixtures in the test schema only.
  for (const email of [E2E_USERS.admin.email, E2E_USERS.patient.email, E2E_USERS.donor.email]) {
    await prisma.user.update({
      where: { email },
      data: {
        passwordHash,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    })
  }

  const hospitalUser = await ensureSyntheticUser(
    E2E_USERS.hospital.email,
    E2E_USERS.hospital.fullName,
    'HOSPITAL_ADMIN',
    passwordHash,
  )
  const bloodBankUser = await ensureSyntheticUser(
    E2E_USERS.bloodbank.email,
    E2E_USERS.bloodbank.fullName,
    'BLOOD_BANK_ADMIN',
    passwordHash,
  )

  const hospital = await prisma.hospital.findUniqueOrThrow({
    where: { registrationNumber: DEMO_HOSPITAL_REGISTRATION },
    select: { id: true },
  })
  await prisma.hospitalStaff.upsert({
    where: { userId_hospitalId: { userId: hospitalUser.id, hospitalId: hospital.id } },
    update: { staffRole: 'ADMIN', isActive: true },
    create: { userId: hospitalUser.id, hospitalId: hospital.id, staffRole: 'ADMIN', isActive: true },
  })

  const bloodBank = await prisma.bloodBank.findUniqueOrThrow({
    where: { licenseNumber: DEMO_BLOOD_BANK_LICENSE },
    select: { id: true },
  })
  await prisma.bloodBankStaff.upsert({
    where: { userId_bloodBankId: { userId: bloodBankUser.id, bloodBankId: bloodBank.id } },
    update: { staffRole: 'ADMIN', isActive: true },
    create: { userId: bloodBankUser.id, bloodBankId: bloodBank.id, staffRole: 'ADMIN', isActive: true },
  })

  console.log('E2E fixtures ready: synthetic demo data on pulse_connect_test.')
}

main()
  .catch(error => {
    console.error('E2E fixture setup failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
