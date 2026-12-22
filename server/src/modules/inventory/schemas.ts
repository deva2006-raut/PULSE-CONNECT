import { z } from 'zod'

export const inventoryBloodGroupEnum = z.enum([
  'A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG',
  'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE',
])

export const componentEnum = z.enum(['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'])

export const inventoryStateEnum = z.enum([
  'AVAILABLE', 'RESERVED', 'QUARANTINED', 'EXPIRED', 'ISSUED', 'IN_TRANSIT', 'TRANSFERRED', 'DISCARDED',
])

export const dateOnlyString = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD.')
  .refine(
    value => !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value,
    'Enter a valid calendar date.',
  )

const isoDateLike = z
  .string()
  .trim()
  .min(1)
  .refine(value => !Number.isNaN(Date.parse(value)), 'Enter a valid date-time (ISO 8601).')

export const addInventoryUnitSchema = z
  .object({
    unitCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{4,40}$/, 'Unit code must be 4-40 letters, digits, _ or -.')
      .optional(),
    component: componentEnum,
    bloodGroup: inventoryBloodGroupEnum,
    collectionDate: dateOnlyString,
    expiryDate: dateOnlyString.optional(),
    screeningStatus: z.enum(['PENDING', 'PASSED', 'FAILED', 'NOT_REQUIRED']).default('PENDING'),
    storageLocation: z.string().trim().min(1).max(80).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict()

export const screeningUpdateSchema = z
  .object({
    screeningStatus: z.enum(['PASSED', 'FAILED', 'NOT_REQUIRED']),
    note: z.string().trim().max(300).optional(),
  })
  .strict()

export const reasonSchema = z
  .object({
    reason: z.string().trim().min(2, 'A short reason is required.').max(300),
  })
  .strict()

export const adjustUnitSchema = z
  .object({
    expiryDate: dateOnlyString.optional(),
    storageLocation: z.string().trim().min(1).max(80).optional(),
    reason: z.string().trim().min(2, 'A short reason is required for an adjustment.').max(300),
  })
  .strict()
  .refine(data => data.expiryDate !== undefined || data.storageLocation !== undefined, {
    message: 'Provide expiryDate or storageLocation to adjust.',
    path: ['expiryDate'],
  })

export const reserveUnitSchema = z
  .object({
    requestId: z.string().uuid('Invalid request id.').optional(),
    expiresAt: isoDateLike.optional(),
    notes: z.string().trim().max(300).optional(),
  })
  .strict()

export const inventoryListQuerySchema = z
  .object({
    component: componentEnum.optional(),
    bloodGroup: inventoryBloodGroupEnum.optional(),
    state: inventoryStateEnum.optional(),
    expiringWithinDays: z.coerce.number().int().min(1).max(30).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().uuid('Cursor must be an inventory unit id.').optional(),
  })
  .strict()

export const alertsQuerySchema = z
  .object({
    withinDays: z.coerce.number().int().min(1).max(30).default(3),
  })
  .strict()

export const reservationListQuerySchema = z
  .object({
    status: z.enum(['ACTIVE', 'FULFILLED', 'RELEASED', 'CANCELLED', 'EXPIRED']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()

export const inventoryEmptyBodySchema = z.object({}).strict()

export const bankIdParamSchema = z.object({
  bankId: z.string().uuid('Invalid blood bank id.'),
})

export const unitParamSchema = z.object({
  bankId: z.string().uuid('Invalid blood bank id.'),
  unitId: z.string().uuid('Invalid inventory unit id.'),
})

export const reservationParamSchema = z.object({
  bankId: z.string().uuid('Invalid blood bank id.'),
  reservationId: z.string().uuid('Invalid reservation id.'),
})
