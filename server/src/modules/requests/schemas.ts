import { z } from 'zod'

const bloodGroupEnum = z.enum([
  'A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG',
  'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN',
])

const componentEnum = z.enum(['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'])

const isoDateLike = z
  .string()
  .trim()
  .min(1)
  .refine(value => !Number.isNaN(Date.parse(value)), 'Enter a valid date-time (ISO 8601).')

// Strict objects reject unknown fields such as status, requestedById, unitsFulfilled,
// matches or roles so clients can only supply the documented request fields.
export const createRequestSchema = z
  .object({
    type: z.enum(['SOS', 'STANDARD']).default('SOS'),
    priority: z.enum(['NORMAL', 'URGENT', 'CRITICAL']).default('URGENT'),
    bloodGroup: bloodGroupEnum,
    component: componentEnum,
    unitsRequired: z.number().int().min(1, 'At least 1 unit is required.').max(10, 'At most 10 units per request.'),
    patientName: z.string().trim().min(2, 'Patient name is required.').max(120),
    patientAge: z.number().int().min(0).max(120).optional(),
    patientGender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']).optional(),
    hospitalId: z.string().uuid('Invalid hospital id.').optional(),
    // Free-text hospital name when the hospital is not in the verified directory.
    hospitalName: z.string().trim().min(2).max(160).optional(),
    state: z.string().trim().min(2, 'State is required.').max(80),
    district: z.string().trim().min(2, 'District is required.').max(80),
    city: z.string().trim().min(1).max(80).optional(),
    area: z.string().trim().min(1).max(120).optional(),
    // Optional approximate coordinates for distance-band ranking. Never returned by the API.
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    searchRadiusKm: z.number().int().min(1).max(100).default(10),
    neededBy: isoDateLike.optional(),
    // Optional contact number. Stored encrypted at rest and never returned by the API.
    contactPhone: z
      .string()
      .trim()
      .refine(value => /^\+[1-9]\d{7,14}$/.test(value), 'Enter a phone number in international format, for example +919876543210.')
      .optional(),
  })
  .strict()
  .refine(data => Boolean(data.hospitalId || data.hospitalName), {
    message: 'Provide hospitalId or hospitalName.',
    path: ['hospitalId'],
  })
  .refine(data => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Provide both latitude and longitude, or neither.',
    path: ['latitude'],
  })

export const declineMatchSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict()

export const cancelRequestSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict()

export const fulfillRequestSchema = z
  .object({
    unitsFulfilled: z.number().int().min(1, 'Record at least 1 fulfilled unit.').max(10),
  })
  .strict()

// The expire endpoint takes no body. This schema accepts an empty object only.
export const expireRequestSchema = z.object({}).strict()

export const requestListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().uuid('Cursor must be a request id.').optional(),
  })
  .strict()

export const hospitalListQuerySchema = z
  .object({
    state: z.string().trim().min(1).max(80).optional(),
    district: z.string().trim().min(1).max(80).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(50),
  })
  .strict()

export const linkStaffSchema = z
  .object({
    userId: z.string().uuid('Invalid user id.'),
    staffRole: z.string().trim().min(1).max(60).default('COORDINATOR'),
  })
  .strict()

export const idParamSchema = z.object({
  id: z.string().uuid('Invalid identifier.'),
})

export const idempotencyKeySchema = z
  .object({
    key: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Idempotency-Key header must be 8-64 characters: letters, digits, _ or -.'),
  })
  .strict()
