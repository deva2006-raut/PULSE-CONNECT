import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { seedDatabase, SYNTHETIC_EMAIL_DOMAIN, SYNTHETIC_NAME_PREFIX } from '../../src/db/seed.ts'
import { createDatabaseCheck } from '../../src/lib/health.ts'
import { createPrismaClient } from '../../src/lib/prisma.ts'
import { writeAuditLog } from '../../src/services/auditLog.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../helpers/testDatabase.ts'

// All 42 Prisma models and their PostgreSQL table names (only BloodComponent has @@map).
const MODEL_DELEGATES = [
  'user', 'role', 'permission', 'rolePermission', 'userRole', 'refreshToken', 'otpCode',
  'verificationRecord', 'donor', 'consentRecord', 'patient', 'hospital', 'hospitalStaff',
  'bloodBank', 'bloodBankStaff', 'bloodRequest', 'requestTimelineEntry', 'donorMatch',
  'donorResponse', 'notification', 'pushDevice', 'bloodComponent', 'inventoryUnit',
  'reservation', 'transfer', 'transferItem', 'trustFlag', 'auditLog', 'donationRecord',
  'donationCampaign', 'campaignRegistration', 'prediction', 'aiConversation', 'aiMessage',
  'medicalDocument', 'documentVersion', 'documentExtraction', 'documentShare', 'documentAccessLog',
  'notificationPreference', 'backgroundJob', 'digitalTwinSimulation',
] as const

const MODEL_TABLES = [
  'User', 'Role', 'Permission', 'RolePermission', 'UserRole', 'RefreshToken', 'OtpCode',
  'VerificationRecord', 'Donor', 'ConsentRecord', 'Patient', 'Hospital', 'HospitalStaff',
  'BloodBank', 'BloodBankStaff', 'BloodRequest', 'RequestTimelineEntry', 'DonorMatch',
  'DonorResponse', 'Notification', 'PushDevice', 'blood_components', 'InventoryUnit',
  'Reservation', 'Transfer', 'TransferItem', 'TrustFlag', 'AuditLog', 'DonationRecord',
  'DonationCampaign', 'CampaignRegistration', 'Prediction', 'AiConversation', 'AiMessage',
  'MedicalDocument', 'DocumentVersion', 'DocumentExtraction', 'DocumentShare', 'DocumentAccessLog',
  'NotificationPreference', 'BackgroundJob', 'DigitalTwinSimulation',
] as const

const testClient = createPrismaClient(resolveTestDatabaseUrl())

beforeEach(async () => {
  await resetTestDatabase(testClient)
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('database migration', () => {
  it('creates all 42 model tables in the test schema', async () => {
    const rows = await testClient.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = current_schema()
        AND table_type = 'BASE TABLE'
        AND table_name <> '_prisma_migrations'
      ORDER BY table_name
    `
    const tables = rows.map(row => row.table_name)
    expect(MODEL_TABLES).toHaveLength(42)
    expect(tables).toEqual([...MODEL_TABLES].sort())

    // Guard: tests must run in the dedicated schema, never in `public`.
    const [schemaRow] = await testClient.$queryRaw<Array<{ schema: string }>>`SELECT current_schema() AS schema`
    expect(schemaRow?.schema).toBe('pulse_connect_test')
  })

  it('exposes a Prisma client delegate for all 42 models', () => {
    expect(MODEL_DELEGATES).toHaveLength(42)
    for (const delegate of MODEL_DELEGATES) {
      expect(testClient[delegate], `delegate ${delegate}`).toBeDefined()
    }
  })

  it('enforces foreign keys and cascades user-owned rows', async () => {
    await seedDatabase(testClient, { mode: 'demo' })
    const donor = await testClient.donor.findFirstOrThrow({
      where: { user: { email: `donor1@${SYNTHETIC_EMAIL_DOMAIN}` } },
      include: { consents: true, user: true },
    })
    expect(donor.consents.length).toBeGreaterThan(0)

    await testClient.user.delete({ where: { id: donor.userId } })
    expect(await testClient.donor.findUnique({ where: { id: donor.id } })).toBeNull()
    expect(await testClient.consentRecord.count({ where: { donorId: donor.id } })).toBe(0)

    await expect(
      testClient.inventoryUnit.create({
        data: {
          unitCode: 'FK-TEST-0001',
          bloodBankId: '01900000-0000-7000-8000-999999999999',
          componentId: 1,
          bloodGroup: 'O_POS',
          collectionDate: new Date('2026-01-01'),
          expiryDate: new Date('2026-02-01'),
        },
      }),
    ).rejects.toThrow()
  })
})

describe('seed', () => {
  it('seeds reference and synthetic demo data and is idempotent', async () => {
    const first = await seedDatabase(testClient, { mode: 'demo' })
    expect(first.skippedDemoData).toBe(false)
    expect(first.reference).toEqual({ permissions: 22, roles: 7, rolePermissions: 70, bloodComponents: 5 })
    expect(first.demo).toMatchObject({
      users: 4,
      donors: 2,
      patients: 1,
      hospitals: 1,
      bloodBanks: 1,
      requestCode: 'DEMO-REQ-0001',
      donorMatches: 1,
    })

    const snapshot = async () => ({
      users: await testClient.user.count(),
      roles: await testClient.role.count(),
      permissions: await testClient.permission.count(),
      rolePermissions: await testClient.rolePermission.count(),
      userRoles: await testClient.userRole.count(),
      components: await testClient.bloodComponent.count(),
      hospitals: await testClient.hospital.count(),
      bloodBanks: await testClient.bloodBank.count(),
      donors: await testClient.donor.count(),
      consents: await testClient.consentRecord.count(),
      patients: await testClient.patient.count(),
      requests: await testClient.bloodRequest.count(),
      matches: await testClient.donorMatch.count(),
      timeline: await testClient.requestTimelineEntry.count(),
      auditLogs: await testClient.auditLog.count(),
    })

    const before = await snapshot()
    const second = await seedDatabase(testClient, { mode: 'demo' })
    expect(second).toEqual(first)
    expect(await snapshot()).toEqual(before)
  })

  it('uses clearly marked synthetic records only', async () => {
    await seedDatabase(testClient, { mode: 'demo' })
    const users = await testClient.user.findMany()
    expect(users).toHaveLength(4)
    for (const user of users) {
      expect(user.email?.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)).toBe(true)
      expect(user.fullName.startsWith(SYNTHETIC_NAME_PREFIX)).toBe(true)
      expect(user.phone).toBeNull()
      expect(user.passwordHash).toBeNull()
    }
    const request = await testClient.bloodRequest.findUniqueOrThrow({
      where: { code: 'DEMO-REQ-0001' },
      include: { patient: true, hospital: true },
    })
    expect(request.patientName.startsWith(SYNTHETIC_NAME_PREFIX)).toBe(true)
    expect(request.hospital?.name.startsWith(SYNTHETIC_NAME_PREFIX)).toBe(true)
    expect(request.patient?.fullName.startsWith(SYNTHETIC_NAME_PREFIX)).toBe(true)
  })

  it('creates reference data only in reference mode', async () => {
    const summary = await seedDatabase(testClient, { mode: 'reference' })
    expect(summary.mode).toBe('reference')
    expect(summary.skippedDemoData).toBe(true)
    expect(summary.demo).toBeNull()
    expect(summary.reference).toEqual({ permissions: 22, roles: 7, rolePermissions: 70, bloodComponents: 5 })
    expect(await testClient.user.count()).toBe(0)
    expect(await testClient.hospital.count()).toBe(0)
    expect(await testClient.bloodRequest.count()).toBe(0)
  })

  it('wires seeded relationships across tables', async () => {
    await seedDatabase(testClient, { mode: 'demo' })
    const request = await testClient.bloodRequest.findUniqueOrThrow({
      where: { code: 'DEMO-REQ-0001' },
      include: {
        requestedBy: true,
        hospital: { include: { bloodBanks: true } },
        matches: { include: { donor: { include: { user: true } } } },
        timeline: true,
      },
    })
    expect(request.requestedBy.email).toBe(`patient@${SYNTHETIC_EMAIL_DOMAIN}`)
    expect(request.hospital?.bloodBanks).toHaveLength(1)
    expect(request.matches).toHaveLength(1)
    expect(request.matches[0]?.donor.user.fullName).toContain('Synthetic Donor Two')
    expect(request.timeline).toHaveLength(1)

    const adminRole = await testClient.role.findUniqueOrThrow({
      where: { code: 'ADMIN' },
      include: { permissions: true, users: true },
    })
    expect(adminRole.permissions).toHaveLength(22)
    expect(adminRole.users).toHaveLength(1)
  })
})

describe('audit log service', () => {
  it('writes an audit row that can be read back', async () => {
    const entry = await writeAuditLog(
      {
        action: 'TEST_ACTION',
        entityType: 'TestEntity',
        entityId: 'test-1',
        traceId: 'trace-1',
        metadata: { synthetic: true, step: 1 },
      },
      testClient,
    )
    const saved = await testClient.auditLog.findUniqueOrThrow({ where: { id: entry.id } })
    expect(saved.action).toBe('TEST_ACTION')
    expect(saved.metadata).toEqual({ synthetic: true, step: 1 })
  })
})

describe('readiness with a real database connection', () => {
  it('returns 200 and database up for the migrated test database', async () => {
    const app = createApp({ checkDatabase: createDatabaseCheck(testClient) })
    const response = await request(app).get('/api/v1/health/ready').expect(200)
    expect(response.body).toMatchObject({
      status: 'ready',
      checks: { database: { status: 'up' } },
    })
  })

  it('returns 503 and database down when PostgreSQL cannot be reached', async () => {
    const unreachable = createPrismaClient('postgresql://pulse:bad@127.0.0.1:59999/pulse_connect')
    try {
      const app = createApp({ checkDatabase: createDatabaseCheck(unreachable, 700) })
      const response = await request(app).get('/api/v1/health/ready').expect(503)
      expect(response.body).toMatchObject({
        status: 'not_ready',
        checks: { database: { status: 'down' } },
      })
    } finally {
      await unreachable.$disconnect().catch(() => undefined)
    }
  })
})

