import { z } from 'zod'

const uuidSchema = z.string().uuid('Invalid identifier.')

export const bloodGroupEnum = z.enum([
  'A_POS',
  'A_NEG',
  'B_POS',
  'B_NEG',
  'AB_POS',
  'AB_NEG',
  'O_POS',
  'O_NEG',
  'BOMBAY_HH',
  'RH_NULL',
  'RARE_PHENOTYPE',
  'UNKNOWN',
])

export const componentEnum = z.enum([
  'WHOLE_BLOOD',
  'PACKED_RBC',
  'PLATELETS',
  'PLASMA',
  'CRYOPRECIPITATE',
])

export const facilityKindEnum = z.enum(['HOSPITAL', 'BLOOD_BANK'])

// ---------------------------------------------------------------------------
// Digital Twin
// ---------------------------------------------------------------------------

export const digitalTwinOverviewQuerySchema = z
  .object({
    facilityKind: facilityKindEnum.optional(),
    hospitalId: uuidSchema.optional(),
    bloodBankId: uuidSchema.optional(),
  })
  .strict()

export const runSimulationSchema = z
  .object({
    name: z.string().trim().min(3).max(140),
    description: z.string().trim().max(500).optional(),
    facilityKind: facilityKindEnum.optional(),
    hospitalId: uuidSchema.optional(),
    bloodBankId: uuidSchema.optional(),
    dataMode: z.enum(['HISTORICAL', 'SYNTHETIC']).default('SYNTHETIC'),
    horizonDays: z.coerce.number().int().min(1).max(30).default(7),
    demandMultiplier: z.coerce.number().min(0.25).max(5).default(1.2),
    dailyInflowUnits: z.coerce.number().int().min(0).max(500).default(0),
    expiryShockPercent: z.coerce.number().min(0).max(80).default(0),
    syntheticBaseUnits: z.coerce.number().int().min(0).max(5000).optional(),
    syntheticDailyDemand: z.coerce.number().min(0).max(500).optional(),
    component: componentEnum.optional(),
    bloodGroup: bloodGroupEnum.optional(),
    save: z.boolean().default(true),
  })
  .strict()

export const listSimulationsQuerySchema = z
  .object({
    facilityKind: facilityKindEnum.optional(),
    hospitalId: uuidSchema.optional(),
    bloodBankId: uuidSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()

export const simulationIdParamSchema = z.object({ id: uuidSchema }).strict()

export const compareSimulationsSchema = z
  .object({
    simulationIds: z.array(uuidSchema).min(2).max(4),
  })
  .strict()

// ---------------------------------------------------------------------------
// Resource Router Intelligence
// ---------------------------------------------------------------------------

export const resourceRecommendationQuerySchema = z
  .object({
    targetHospitalId: uuidSchema.optional(),
    targetBloodBankId: uuidSchema.optional(),
    bloodGroup: bloodGroupEnum.optional(),
    component: componentEnum.optional(),
    requiredUnits: z.coerce.number().int().min(1).max(500).default(4),
    maxResults: z.coerce.number().int().min(1).max(20).default(8),
  })
  .strict()

// ---------------------------------------------------------------------------
// Community Donation Campaigns
// ---------------------------------------------------------------------------

export const campaignStatusEnum = z.enum(['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'])

export const listCampaignsQuerySchema = z
  .object({
    state: z.string().trim().min(1).max(80).optional(),
    district: z.string().trim().min(1).max(80).optional(),
    status: campaignStatusEnum.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict()

export const campaignIdParamSchema = z.object({ id: uuidSchema }).strict()

export const createCampaignSchema = z
  .object({
    title: z.string().trim().min(4).max(140),
    description: z.string().trim().max(2000).optional(),
    organizerHospitalId: uuidSchema.optional(),
    organizerBloodBankId: uuidSchema.optional(),
    state: z.string().trim().min(2).max(80),
    district: z.string().trim().min(2).max(80),
    city: z.string().trim().min(2).max(80),
    venue: z.string().trim().min(3).max(160),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    targetUnits: z.coerce.number().int().min(1).max(10000),
  })
  .strict()

export const updateCampaignStatusSchema = z
  .object({
    status: campaignStatusEnum,
    reason: z.string().trim().max(300).optional(),
  })
  .strict()

export const registerCampaignSchema = z
  .object({
    consentGranted: z.literal(true, {
      message: 'Explicit participation consent is required to register for a campaign.',
    }),
    consentVersion: z.string().trim().min(1).max(40).default('campaign-participation-v1'),
    notes: z.string().trim().max(300).optional(),
  })
  .strict()

export const updateRegistrationStatusSchema = z
  .object({
    status: z.enum(['ATTENDED', 'CANCELLED', 'NO_SHOW']),
    notes: z.string().trim().max(300).optional(),
  })
  .strict()

export const campaignRegistrationParamSchema = z
  .object({
    id: uuidSchema,
    registrationId: uuidSchema,
  })
  .strict()

// ---------------------------------------------------------------------------
// Healthcare Command Center
// ---------------------------------------------------------------------------

export const commandCenterQuerySchema = z
  .object({
    horizonDays: z.coerce.number().int().min(1).max(30).default(7),
  })
  .strict()
