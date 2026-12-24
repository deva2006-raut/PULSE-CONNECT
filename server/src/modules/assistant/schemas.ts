import { z } from 'zod'

const languageSchema = z.enum(['en', 'hi', 'mr'])

export const sendMessageSchema = z
  .object({
    message: z.string().trim().min(1, 'Message is required.').max(2000, 'Message is too long.'),
    language: languageSchema.optional(),
  })
  .strict()

export const createConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    language: languageSchema.optional(),
    workspace: z.string().trim().min(1).max(40).optional(),
  })
  .strict()

export const conversationIdParamSchema = z.object({ id: z.string().uuid('Invalid conversation id.') }).strict()

export const listConversationsQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(50).default(20) })
  .strict()
