import type { Prisma } from '../../generated/prisma/client.ts'

/**
 * Explicit allow-list of user fields that may leave the API.
 * Never add passwordHash, failedLoginCount, lockedUntil or deletedAt here.
 */
export const userSelect = {
  id: true,
  email: true,
  phone: true,
  fullName: true,
  status: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
  deletedAt: true,
  roles: {
    select: {
      role: {
        select: {
          code: true,
          name: true,
          permissions: { select: { permission: { select: { code: true } } } },
        },
      },
    },
  },
} satisfies Prisma.UserSelect

export type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>

export interface PublicUser {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  status: string
  emailVerifiedAt: string | null
  phoneVerifiedAt: string | null
  lastLoginAt: string | null
  createdAt: string
  roles: string[]
  permissions: string[]
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null)

export function toPublicUser(user: UserRow): PublicUser {
  const roles = user.roles.map(entry => entry.role)
  const permissions = new Set<string>()
  for (const role of roles) {
    for (const entry of role.permissions) permissions.add(entry.permission.code)
  }
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    status: user.status,
    emailVerifiedAt: iso(user.emailVerifiedAt),
    phoneVerifiedAt: iso(user.phoneVerifiedAt),
    lastLoginAt: iso(user.lastLoginAt),
    createdAt: user.createdAt.toISOString(),
    roles: roles.map(role => role.code),
    permissions: [...permissions].sort(),
  }
}
