import { z } from 'zod'

export const availabilityUpdateSchema = z
  .object({
    availability: z.enum(['AVAILABLE', 'UNAVAILABLE', 'DO_NOT_DISTURB']),
  })
  .strict()

export const consentTypeEnum = z.enum(['DATA_PROCESSING', 'LOCATION_SHARING', 'NOTIFICATIONS', 'EMERGENCY_CONTACT'])

export const consentUpdateSchema = z
  .object({
    type: consentTypeEnum,
    granted: z.boolean(),
    version: z.string().trim().min(1).max(20).optional(),
  })
  .strict()

export const donationListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
