import { z } from 'zod'

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine(value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Enter a valid email address.')

const phoneSchema = z
  .string()
  .trim()
  .refine(value => /^\+[1-9]\d{7,14}$/.test(value), 'Enter a phone number in international format, for example +919876543210.')

// Strict objects reject unknown fields, so a client cannot inject `roles`, `status`,
// `permissions` or other server-managed fields into registration or profile updates.
export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    password: z.string().min(1, 'Password is required.').max(200),
    // Self-registration is limited to non-privileged roles.
    role: z.enum(['DONOR', 'PATIENT'], { message: 'Role must be DONOR or PATIENT.' }),
  })
  .strict()
  .refine(data => (data.email ? 1 : 0) + (data.phone ? 1 : 0) === 1, {
    message: 'Provide exactly one of email or phone.',
    path: ['email'],
  })

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(3, 'Enter your email or phone.').max(254),
    password: z.string().min(1, 'Password is required.').max(200),
  })
  .strict()

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  })
  .strict()

export const adminSetStatusSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']),
  })
  .strict()

export const adminSetRolesSchema = z
  .object({
    roles: z
      .array(z.string().trim().min(1).max(40))
      .min(1, 'Provide at least one role.')
      .max(10, 'Too many roles.'),
  })
  .strict()

export const adminListUsersQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().uuid('Cursor must be a user id.').optional(),
  })
  .strict()

export const idParamSchema = z.object({
  id: z.string().uuid('Invalid identifier.'),
})
