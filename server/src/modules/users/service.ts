import type { PrismaClient, UserStatus } from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import { writeAuditLog } from '../../services/auditLog.ts'
import { logger } from '../../lib/logger.ts'
import { toPublicUser, userSelect, type PublicUser } from './dto.ts'

export interface RequestMeta {
  ipHash: string | null
  userAgent: string | null
  traceId: string | null
}

export interface ActiveUser {
  id: string
  status: UserStatus
  deletedAt: Date | null
}

export async function findUserStatus(client: PrismaClient, userId: string): Promise<ActiveUser | null> {
  return client.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true, deletedAt: true },
  })
}

export async function getProfile(client: PrismaClient, userId: string): Promise<PublicUser> {
  const user = await client.user.findUnique({ where: { id: userId }, select: userSelect })
  if (!user || user.deletedAt) throw notFound('User not found')
  return toPublicUser(user)
}

export async function updateProfile(
  client: PrismaClient,
  userId: string,
  fullName: string,
  meta: RequestMeta,
): Promise<PublicUser> {
  const user = await client.user.update({
    where: { id: userId },
    data: { fullName },
    select: userSelect,
  })
  await safeAudit(client, {
    actorId: userId,
    action: 'PROFILE_UPDATED',
    entityType: 'User',
    entityId: userId,
    ...meta,
  })
  return toPublicUser(user)
}

export interface UserListResult {
  items: PublicUser[]
  nextCursor: string | null
}

export async function listUsers(
  client: PrismaClient,
  options: { limit: number; cursor?: string },
): Promise<UserListResult> {
  const rows = await client.user.findMany({
    where: { deletedAt: null },
    select: userSelect,
    orderBy: { id: 'desc' },
    take: options.limit + 1,
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > options.limit
  const page = hasMore ? rows.slice(0, options.limit) : rows
  return {
    items: page.map(toPublicUser),
    nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
  }
}

export type AdminSetStatus = 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'

export async function updateUserStatus(
  client: PrismaClient,
  actorId: string,
  targetId: string,
  status: AdminSetStatus,
  meta: RequestMeta,
): Promise<PublicUser> {
  if (actorId === targetId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'You cannot change your own account status.')
  }
  const target = await client.user.findUnique({
    where: { id: targetId },
    select: { id: true, status: true, deletedAt: true },
  })
  if (!target || target.deletedAt) throw notFound('User not found')

  const now = new Date()
  const user = await client.$transaction(async tx => {
    const updated = await tx.user.update({
      where: { id: targetId },
      data: {
        status,
        ...(status === 'ACTIVE' ? { emailVerifiedAt: target.status === 'PENDING_VERIFICATION' ? now : undefined } : {}),
      },
      select: userSelect,
    })
    // A suspended or deactivated account must not keep usable sessions.
    if (status !== 'ACTIVE') {
      await tx.refreshToken.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: now },
      })
    }
    return updated
  })

  await safeAudit(client, {
    actorId,
    action: 'ACCOUNT_STATUS_CHANGED',
    entityType: 'User',
    entityId: targetId,
    metadata: { from: target.status, to: status },
    ...meta,
  })
  return toPublicUser(user)
}

export async function updateUserRoles(
  client: PrismaClient,
  actorId: string,
  targetId: string,
  roleCodes: string[],
  meta: RequestMeta,
): Promise<PublicUser> {
  if (actorId === targetId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'You cannot change your own roles.')
  }
  const target = await client.user.findUnique({
    where: { id: targetId },
    select: { id: true, deletedAt: true, roles: { select: { role: { select: { id: true, code: true } } } } },
  })
  if (!target || target.deletedAt) throw notFound('User not found')

  const uniqueCodes = [...new Set(roleCodes)]
  const roles = await client.role.findMany({ where: { code: { in: uniqueCodes } }, select: { id: true, code: true } })
  if (roles.length !== uniqueCodes.length) {
    throw new AppError(400, 'VALIDATION_ERROR', 'One or more role codes are not valid.')
  }

  const roleIds = roles.map(role => role.id)
  const user = await client.$transaction(async tx => {
    await tx.userRole.deleteMany({ where: { userId: targetId, roleId: { notIn: roleIds } } })
    await tx.userRole.createMany({
      data: roles.map(role => ({ userId: targetId, roleId: role.id, assignedBy: actorId })),
      skipDuplicates: true,
    })
    return tx.user.findUniqueOrThrow({ where: { id: targetId }, select: userSelect })
  })

  await safeAudit(client, {
    actorId,
    action: 'ROLES_CHANGED',
    entityType: 'User',
    entityId: targetId,
    metadata: {
      from: target.roles.map(entry => entry.role.code).sort(),
      to: uniqueCodes.slice().sort(),
    },
    ...meta,
  })
  return toPublicUser(user)
}

/** Audit failures must never hide the main result, but they are logged safely. */
export async function safeAudit(
  client: PrismaClient,
  input: Parameters<typeof writeAuditLog>[0],
): Promise<void> {
  try {
    await writeAuditLog(input, client)
  } catch (error) {
    logger.warn(
      { action: input.action, reason: error instanceof Error ? error.message : 'unknown error' },
      'Audit log write failed',
    )
  }
}
