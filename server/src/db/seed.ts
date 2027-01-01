import type { BloodGroup, ComponentCode, Prisma, PrismaClient } from '../generated/prisma/client.ts'

/**
 * Safe reference and demo seed for PULSE CONNECT.
 *
 * - Reference data (roles, permissions, blood components) is seeded in every mode.
 * - `reference` and `production` modes seed reference data only.
 * - Demo records (accounts, organisations, donors, patient, one request, one match)
 *   are created ONLY when mode is `demo` and the environment allows demo mode.
 *   Every demo row uses the reserved `.example` email domain, a `[DEMO]` name
 *   prefix and a fixed synthetic ID.
 * - No real patient, donor or organisation data exists here.
 * - Every write is an upsert with a stable key, so running the seed again does
 *   not duplicate rows and does not delete existing data.
 * - The seed never removes existing role-permission mappings.
 */

export const SEED_VERSION = 1
export const SYNTHETIC_EMAIL_DOMAIN = 'demo.pulse-connect.example'
export const SYNTHETIC_NAME_PREFIX = '[DEMO]'

// Deterministic UUIDs (version 7 layout) so repeated seeds update the same rows.
function demoId(sequence: number): string {
  return `01900000-0000-7000-8000-${sequence.toString().padStart(12, '0')}`
}

const SYNTHETIC_DATE = new Date('2026-01-01T00:00:00.000Z')

const PERMISSIONS: ReadonlyArray<{ code: string; description: string }> = [
  { code: 'users.manage', description: 'List users and change account status.' },
  { code: 'verifications.review', description: 'Review hospital, blood bank and donor verification requests.' },
  { code: 'requests.create', description: 'Create a blood request or SOS.' },
  { code: 'requests.cancel.own', description: 'Cancel a request created by the same account.' },
  { code: 'requests.read.any', description: 'Read requests outside the account scope (admin oversight).' },
  { code: 'donors.manage.self', description: 'Manage own donor profile, availability and consents.' },
  { code: 'hospitals.manage.own', description: 'Manage own hospital profile and staff.' },
  { code: 'bloodbanks.manage.own', description: 'Manage own blood bank profile and staff.' },
  { code: 'inventory.read', description: 'Read blood bank inventory.' },
  { code: 'inventory.manage', description: 'Add, reserve, release and issue inventory units.' },
  { code: 'transfers.manage', description: 'Request, approve, dispatch and receive transfers.' },
  { code: 'flags.review', description: 'Review TrustGuard flags.' },
  { code: 'audit.read', description: 'Read the audit log.' },
  { code: 'donations.manage', description: 'Record and verify donations and campaigns.' },
  { code: 'analytics.read', description: 'Read analytics and predictions.' },
  { code: 'documents.manage.own', description: 'Upload, manage, share and delete own healthcare documents.' },
  { code: 'documents.read', description: 'Read healthcare documents explicitly shared with the account or linked facility.' },
  { code: 'hospital_staff.manage', description: 'Invite, deactivate and list staff of the own hospital.' },
  { code: 'bloodbank_staff.manage', description: 'Invite, deactivate and list staff of the own blood bank.' },
  { code: 'matches.respond', description: 'Accept or decline a donor match offered to the own donor profile.' },
  { code: 'requests.verify', description: 'Verify a hospital-linked blood request before matching starts.' },
  { code: 'requests.coordinate', description: 'Start matching, escalate, confirm, fulfil, expire or cancel requests for the own hospital.' },
] as const

const ROLES: ReadonlyArray<{
  code: string
  name: string
  description: string
  permissions: readonly string[]
}> = [
  {
    code: 'DONOR',
    name: 'Donor',
    description: 'Volunteer donor who can manage their own profile and respond to matches.',
    permissions: ['donors.manage.self', 'matches.respond', 'documents.manage.own', 'documents.read'],
  },
  {
    code: 'PATIENT',
    name: 'Patient / Attendant',
    description: 'Creates blood requests for themselves or a patient they attend.',
    permissions: ['requests.create', 'requests.cancel.own', 'documents.manage.own', 'documents.read'],
  },
  {
    code: 'HOSPITAL_STAFF',
    name: 'Hospital Staff',
    description: 'Hospital coordinator who creates requests and manages hospital data.',
    permissions: [
      'requests.create',
      'requests.cancel.own',
      'requests.verify',
      'requests.coordinate',
      'hospitals.manage.own',
      'inventory.read',
      'transfers.manage',
      'donations.manage',
      'analytics.read',
      'documents.manage.own',
      'documents.read',
    ],
  },
  {
    code: 'HOSPITAL_ADMIN',
    name: 'Hospital Admin',
    description: 'Hospital administrator who manages hospital data and staff.',
    permissions: [
      'requests.create',
      'requests.cancel.own',
      'requests.verify',
      'requests.coordinate',
      'hospitals.manage.own',
      'hospital_staff.manage',
      'inventory.read',
      'transfers.manage',
      'donations.manage',
      'analytics.read',
      'documents.manage.own',
      'documents.read',
    ],
  },
  {
    code: 'BLOOD_BANK_STAFF',
    name: 'Blood Bank Staff',
    description: 'Blood bank coordinator who manages inventory and transfers.',
    permissions: [
      'bloodbanks.manage.own',
      'inventory.read',
      'inventory.manage',
      'transfers.manage',
      'donations.manage',
      'analytics.read',
      'documents.manage.own',
      'documents.read',
    ],
  },
  {
    code: 'BLOOD_BANK_ADMIN',
    name: 'Blood Bank Admin',
    description: 'Blood bank administrator who manages bank data, staff, inventory and transfers.',
    permissions: [
      'bloodbanks.manage.own',
      'bloodbank_staff.manage',
      'inventory.read',
      'inventory.manage',
      'transfers.manage',
      'donations.manage',
      'analytics.read',
      'documents.manage.own',
      'documents.read',
    ],
  },
  {
    code: 'ADMIN',
    name: 'Super Admin',
    description: 'Platform super administrator with oversight and review permissions.',
    permissions: PERMISSIONS.map(permission => permission.code),
  },
] as const

const BLOOD_COMPONENTS: ReadonlyArray<{
  code: ComponentCode
  name: string
  description: string
  shelfLifeDays: number
  storageNote: string
}> = [
  {
    code: 'WHOLE_BLOOD',
    name: 'Whole Blood',
    description: 'Unseparated blood for general transfusion support.',
    shelfLifeDays: 35,
    storageNote: '2-6 C in approved blood bank refrigerator',
  },
  {
    code: 'PACKED_RBC',
    name: 'Packed Red Blood Cells',
    description: 'Concentrated red cells for anaemia and blood loss.',
    shelfLifeDays: 42,
    storageNote: '2-6 C in approved blood bank refrigerator',
  },
  {
    code: 'PLATELETS',
    name: 'Platelets',
    description: 'Platelet concentrate for low platelet count or bleeding.',
    shelfLifeDays: 5,
    storageNote: '20-24 C with continuous agitation',
  },
  {
    code: 'PLASMA',
    name: 'Fresh Frozen Plasma',
    description: 'Plasma with clotting factors, frozen for storage.',
    shelfLifeDays: 365,
    storageNote: 'At or below -25 C',
  },
  {
    code: 'CRYOPRECIPITATE',
    name: 'Cryoprecipitate',
    description: 'Concentrated clotting factors from frozen plasma.',
    shelfLifeDays: 365,
    storageNote: 'At or below -25 C',
  },
] as const

export type SeedMode = 'reference' | 'demo' | 'production'

export interface SeedOptions {
  mode: SeedMode
}

export interface SeedSummary {
  mode: SeedMode
  seedVersion: number
  skippedDemoData: boolean
  reference: {
    permissions: number
    roles: number
    rolePermissions: number
    bloodComponents: number
  }
  demo: {
    users: number
    donors: number
    patients: number
    hospitals: number
    bloodBanks: number
    requestCode: string
    donorMatches: number
    auditEntries: number
  } | null
}

const SEED_MODES: ReadonlySet<string> = new Set(['reference', 'demo', 'production'])
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/**
 * Checks the seed target without printing connection details or credentials.
 * Non-production runs must target a loopback database. Demo mode always
 * requires a loopback host. Production reference seeding must run with
 * NODE_ENV=production and APP_MODE=production (enforced by env and the CLI).
 */
export function assertSafeSeedTarget(
  databaseUrl: string | undefined,
  options: { mode: SeedMode; nodeEnv?: string },
): void {
  if (!databaseUrl) throw new Error('DATABASE_URL is required for seeding.')
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL URL.')
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgres or postgresql protocol.')
  }
  const host = url.hostname.toLowerCase()
  if (!host) throw new Error('DATABASE_URL must include a database host.')
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
  if (!database || database.includes('/')) {
    throw new Error('DATABASE_URL must include a database name.')
  }
  const schema = url.searchParams.get('schema') ?? 'public'
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(schema)) {
    throw new Error('DATABASE_URL contains an invalid schema name.')
  }
  const isLocal = LOOPBACK_HOSTS.has(host)
  if (options.nodeEnv !== 'production' && !isLocal) {
    throw new Error(
      'Refusing to seed a non-local database outside production. Use NODE_ENV=production and APP_MODE=production for a production reference seed.',
    )
  }
  if (options.mode === 'demo' && !isLocal) {
    throw new Error('Demo seeding is allowed only on a local database.')
  }
}

type DemoIdentity = {
  admin: { id: string; email: string }
  patient: { id: string; email: string }
  donorOne: { id: string; email: string; donorId: string }
  donorTwo: { id: string; email: string; donorId: string }
  hospitalId: string
  bloodBankId: string
  patientProfileId: string
  requestId: string
  requestCode: string
}

function demoIdentities(): DemoIdentity {
  return {
    admin: { id: demoId(101), email: `admin@${SYNTHETIC_EMAIL_DOMAIN}` },
    patient: { id: demoId(102), email: `patient@${SYNTHETIC_EMAIL_DOMAIN}` },
    donorOne: { id: demoId(103), email: `donor1@${SYNTHETIC_EMAIL_DOMAIN}`, donorId: demoId(301) },
    donorTwo: { id: demoId(104), email: `donor2@${SYNTHETIC_EMAIL_DOMAIN}`, donorId: demoId(302) },
    hospitalId: demoId(201),
    bloodBankId: demoId(202),
    patientProfileId: demoId(501),
    requestId: demoId(601),
    requestCode: 'DEMO-REQ-0001',
  }
}

async function seedReference(client: PrismaClient): Promise<SeedSummary['reference']> {
  for (const permission of PERMISSIONS) {
    await client.permission.upsert({
      where: { code: permission.code },
      update: { description: permission.description },
      create: { code: permission.code, description: permission.description },
    })
  }

  let rolePermissions = 0
  for (const role of ROLES) {
    const savedRole = await client.role.upsert({
      where: { code: role.code },
      update: { name: role.name, description: role.description },
      create: { code: role.code, name: role.name, description: role.description },
      select: { id: true },
    })
    for (const permissionCode of role.permissions) {
      const permission = await client.permission.findUniqueOrThrow({
        where: { code: permissionCode },
        select: { id: true },
      })
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: savedRole.id, permissionId: permission.id } },
        update: {},
        create: { roleId: savedRole.id, permissionId: permission.id },
      })
      rolePermissions += 1
    }
  }

  for (const component of BLOOD_COMPONENTS) {
    await client.bloodComponent.upsert({
      where: { code: component.code },
      update: {
        name: component.name,
        description: component.description,
        shelfLifeDays: component.shelfLifeDays,
        storageNote: component.storageNote,
        isActive: true,
      },
      create: {
        code: component.code,
        name: component.name,
        description: component.description,
        shelfLifeDays: component.shelfLifeDays,
        storageNote: component.storageNote,
      },
    })
  }

  // Marker row so admins can see when reference data was last refreshed.
  const referenceMetadata: Prisma.InputJsonValue = {
    synthetic: true,
    seedVersion: SEED_VERSION,
    kind: 'reference',
  }
  await client.auditLog.upsert({
    where: { id: demoId(900) },
    update: { metadata: referenceMetadata },
    create: {
      id: demoId(900),
      actorRole: 'SYSTEM',
      action: 'SEED_REFERENCE_DATA',
      entityType: 'Seed',
      metadata: referenceMetadata,
    },
  })

  return {
    permissions: await client.permission.count(),
    roles: await client.role.count(),
    rolePermissions: await client.rolePermission.count(),
    bloodComponents: await client.bloodComponent.count(),
  }
}

async function seedDemoData(client: PrismaClient, ids: DemoIdentity): Promise<NonNullable<SeedSummary['demo']>> {
  const users = [
    { id: ids.admin.id, email: ids.admin.email, fullName: `${SYNTHETIC_NAME_PREFIX} Platform Admin`, roleCode: 'ADMIN' },
    { id: ids.patient.id, email: ids.patient.email, fullName: `${SYNTHETIC_NAME_PREFIX} Synthetic Patient`, roleCode: 'PATIENT' },
    { id: ids.donorOne.id, email: ids.donorOne.email, fullName: `${SYNTHETIC_NAME_PREFIX} Synthetic Donor One`, roleCode: 'DONOR' },
    { id: ids.donorTwo.id, email: ids.donorTwo.email, fullName: `${SYNTHETIC_NAME_PREFIX} Synthetic Donor Two`, roleCode: 'DONOR' },
  ]

  for (const user of users) {
    // No password hash is seeded. Demo accounts cannot log in until Phase 3 auth is built.
    await client.user.upsert({
      where: { email: user.email },
      update: { fullName: user.fullName, status: 'ACTIVE' },
      create: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        status: 'ACTIVE',
        emailVerifiedAt: SYNTHETIC_DATE,
      },
    })
    const role = await client.role.findUniqueOrThrow({ where: { code: user.roleCode }, select: { id: true } })
    await client.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      update: {},
      create: { userId: user.id, roleId: role.id, assignedBy: ids.admin.id },
    })
  }

  await client.hospital.upsert({
    where: { registrationNumber: 'DEMO-HOSP-0001' },
    update: { name: `${SYNTHETIC_NAME_PREFIX} Nagpur Central Hospital`, verificationStatus: 'VERIFIED' },
    create: {
      id: ids.hospitalId,
      name: `${SYNTHETIC_NAME_PREFIX} Nagpur Central Hospital`,
      registrationNumber: 'DEMO-HOSP-0001',
      type: 'HOSPITAL',
      phone: '+910000000001',
      email: `hospital@${SYNTHETIC_EMAIL_DOMAIN}`,
      state: 'Maharashtra',
      district: 'Nagpur',
      city: 'Nagpur',
      area: 'Demo Area',
      verificationStatus: 'VERIFIED',
      verifiedAt: SYNTHETIC_DATE,
      verifiedById: ids.admin.id,
      createdById: ids.admin.id,
    },
  })

  await client.bloodBank.upsert({
    where: { licenseNumber: 'DEMO-BB-0001' },
    update: { name: `${SYNTHETIC_NAME_PREFIX} Nagpur Central Blood Bank`, verificationStatus: 'VERIFIED' },
    create: {
      id: ids.bloodBankId,
      name: `${SYNTHETIC_NAME_PREFIX} Nagpur Central Blood Bank`,
      licenseNumber: 'DEMO-BB-0001',
      hospitalId: ids.hospitalId,
      phone: '+910000000002',
      email: `bloodbank@${SYNTHETIC_EMAIL_DOMAIN}`,
      state: 'Maharashtra',
      district: 'Nagpur',
      city: 'Nagpur',
      area: 'Demo Area',
      verificationStatus: 'VERIFIED',
      verifiedAt: SYNTHETIC_DATE,
      verifiedById: ids.admin.id,
      createdById: ids.admin.id,
    },
  })

  const donors: ReadonlyArray<{
    userId: string
    donorId: string
    bloodGroup: BloodGroup
    availability: 'AVAILABLE' | 'UNAVAILABLE'
    consentId: string
    locationConsentId: string
  }> = [
    { userId: ids.donorOne.id, donorId: ids.donorOne.donorId, bloodGroup: 'O_NEG', availability: 'AVAILABLE', consentId: demoId(401), locationConsentId: demoId(403) },
    { userId: ids.donorTwo.id, donorId: ids.donorTwo.donorId, bloodGroup: 'B_POS', availability: 'AVAILABLE', consentId: demoId(402), locationConsentId: demoId(404) },
  ]

  for (const donor of donors) {
    await client.donor.upsert({
      where: { userId: donor.userId },
      update: {
        bloodGroup: donor.bloodGroup,
        availability: donor.availability,
        verificationStatus: 'VERIFIED',
      },
      create: {
        id: donor.donorId,
        userId: donor.userId,
        bloodGroup: donor.bloodGroup,
        dateOfBirth: new Date('1995-01-01T00:00:00.000Z'),
        weightKg: 65,
        availability: donor.availability,
        selfDeclaredHealthy: true,
        state: 'Maharashtra',
        district: 'Nagpur',
        approxArea: 'Demo Area',
        verificationStatus: 'VERIFIED',
      },
    })
    await client.consentRecord.upsert({
      where: { id: donor.consentId },
      update: { granted: true },
      create: {
        id: donor.consentId,
        donorId: donor.donorId,
        type: 'DATA_PROCESSING',
        version: 'v1',
        granted: true,
      },
    })
    await client.consentRecord.upsert({
      where: { id: donor.locationConsentId },
      update: { granted: true },
      create: {
        id: donor.locationConsentId,
        donorId: donor.donorId,
        type: 'LOCATION_SHARING',
        version: 'v1',
        granted: true,
      },
    })
  }

  await client.patient.upsert({
    where: { userId: ids.patient.id },
    update: { fullName: `${SYNTHETIC_NAME_PREFIX} Synthetic Patient`, bloodGroup: 'B_POS' },
    create: {
      id: ids.patientProfileId,
      userId: ids.patient.id,
      fullName: `${SYNTHETIC_NAME_PREFIX} Synthetic Patient`,
      bloodGroup: 'B_POS',
    },
  })

  await client.bloodRequest.upsert({
    where: { code: ids.requestCode },
    update: { status: 'SUBMITTED' },
    create: {
      id: ids.requestId,
      code: ids.requestCode,
      type: 'STANDARD',
      priority: 'URGENT',
      status: 'SUBMITTED',
      bloodGroup: 'B_POS',
      component: 'PACKED_RBC',
      unitsRequired: 2,
      patientName: `${SYNTHETIC_NAME_PREFIX} Synthetic Patient`,
      patientAge: 34,
      patientGender: 'FEMALE',
      hospitalId: ids.hospitalId,
      requestedById: ids.patient.id,
      patientId: ids.patientProfileId,
      state: 'Maharashtra',
      district: 'Nagpur',
      city: 'Nagpur',
      area: 'Demo Area',
      searchRadiusKm: 10,
    },
  })

  await client.donorMatch.upsert({
    where: { requestId_donorId: { requestId: ids.requestId, donorId: ids.donorTwo.donorId } },
    update: { wave: 1, rank: 1, score: 0.9, distanceKm: 3.5, compatibilityNote: 'Synthetic demo match' },
    create: {
      id: demoId(701),
      requestId: ids.requestId,
      donorId: ids.donorTwo.donorId,
      wave: 1,
      rank: 1,
      score: 0.9,
      distanceKm: 3.5,
      compatibilityNote: 'Synthetic demo match',
      status: 'CANDIDATE',
    },
  })

  await client.requestTimelineEntry.upsert({
    where: { id: demoId(801) },
    update: {},
    create: {
      id: demoId(801),
      requestId: ids.requestId,
      type: 'SUBMITTED',
      message: `${SYNTHETIC_NAME_PREFIX} Synthetic request created by seed.`,
      actorId: ids.patient.id,
      actorRole: 'PATIENT',
    },
  })

  const demoMetadata: Prisma.InputJsonValue = {
    synthetic: true,
    seedVersion: SEED_VERSION,
    kind: 'demo',
  }
  await client.auditLog.upsert({
    where: { id: demoId(901) },
    update: { metadata: demoMetadata },
    create: {
      id: demoId(901),
      actorRole: 'SYSTEM',
      action: 'SEED_DEMO_DATA',
      entityType: 'Seed',
      entityId: ids.requestId,
      metadata: demoMetadata,
    },
  })

  return {
    users: await client.user.count({ where: { email: { endsWith: `@${SYNTHETIC_EMAIL_DOMAIN}` } } }),
    donors: await client.donor.count({ where: { id: { in: [ids.donorOne.donorId, ids.donorTwo.donorId] } } }),
    patients: await client.patient.count({ where: { id: ids.patientProfileId } }),
    hospitals: await client.hospital.count({ where: { id: ids.hospitalId } }),
    bloodBanks: await client.bloodBank.count({ where: { id: ids.bloodBankId } }),
    requestCode: ids.requestCode,
    donorMatches: await client.donorMatch.count({ where: { requestId: ids.requestId } }),
    auditEntries: await client.auditLog.count({ where: { entityType: 'Seed', action: { in: ['SEED_REFERENCE_DATA', 'SEED_DEMO_DATA'] } } }),
  }
}

export async function seedDatabase(client: PrismaClient, options: SeedOptions): Promise<SeedSummary> {
  if (!options || !SEED_MODES.has(options.mode)) {
    throw new Error('A valid seed mode is required: reference or demo.')
  }
  if (options.mode === 'demo') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Demo seeding is disabled when NODE_ENV=production.')
    }
    if (process.env.APP_MODE === 'production') {
      throw new Error('Demo seeding is disabled when APP_MODE=production.')
    }
  }

  const reference = await seedReference(client)

  if (options.mode !== 'demo') {
    // Reference-only modes never create demo records.
    return {
      mode: options.mode,
      seedVersion: SEED_VERSION,
      skippedDemoData: true,
      reference,
      demo: null,
    }
  }

  const demo = await seedDemoData(client, demoIdentities())
  return {
    mode: options.mode,
    seedVersion: SEED_VERSION,
    skippedDemoData: false,
    reference,
    demo,
  }
}
