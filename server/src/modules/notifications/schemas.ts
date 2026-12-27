import { z } from 'zod'

export const notificationIdParamSchema = z.object({ id: z.string().uuid('Invalid notification id.') })

export const deviceIdParamSchema = z.object({ id: z.string().uuid('Invalid device id.') })

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().uuid().optional(),
  unreadOnly: z.enum(['true', 'false']).optional(),
  status: z.enum(['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'READ']).optional(),
})

export const notificationPreferencesSchema = z
  .object({
    inAppEnabled: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    smsEnabled: z.boolean().optional(),
    operationalAlerts: z.boolean().optional(),
  })
  .strict()
  .refine(value => Object.keys(value).length > 0, { message: 'Provide at least one preference.' })

export const pushDeviceSchema = z
  .object({
    token: z.string().trim().min(16).max(255),
    platform: z.enum(['ANDROID', 'IOS', 'WEB']),
  })
  .strict()
