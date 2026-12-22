import type { PrismaClient } from '../../generated/prisma/client.ts'
import { authConfig } from '../../config/env.ts'
import { AppError } from '../../lib/errors.ts'
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../../lib/password.ts'
import {
  generateRefreshToken,
  hashRefreshToken,
  newTokenFamilyId,
  signAccessToken,
} from '../../lib/tokens.ts'
import { toPublicUser, userSelect, type PublicUser, type UserRow } from '../users/dto.ts'
import { safeAudit, type RequestMeta } from '../users/service.ts'

export const MAX_FAILED_LOGINS = 5
export const LOCKOUT_MINUTES = 15
const LOCKOUT_MS = LOCKOUT_MINUTES * 60 * 1000

export const SELF_REGISTER_ROLES = ['DONOR', 'PATIENT'] as const
export type SelfRegisterRole = (typeof SELF_REGISTER_ROLES)[number]

export interface RegisterInput {
  fullName: string
  email?: string
  phone?: string
  password: string
  role: SelfRegisterRole
}

export interface AuthTokens {
  accessToken: string
  expiresIn: number
  refreshToken: string
  refreshExpiresAt: Date
  user: PublicUser
}

export interface LoginInput {
  identifier: string
  password: string
}

export interface SessionInfo {
  id: string
  userAgent: string | null
  createdAt: string
  expiresAt: string
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}

// A fixed dummy hash keeps the timing of unknown-account logins close to real ones.
let dummyHashPromise: Promise<string> | null = null
function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword('timing-only-dummy-password-1')
  return dummyHashPromise
}

function assertPasswordPolicy(password: string): void {
  const problem = checkPasswordPolicy(password)
  if (problem) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [
      { path: 'password', message: problem },
    ])
  }
}

function roleCodes(user: UserRow): string[] {
  return user.roles.map(entry => entry.role.code)
}

export async function registerUser(
  client: PrismaClient,
  input: RegisterInput,
  meta: RequestMeta,
): Promise<{ user: PublicUser; message: string }> {
  assertPasswordPolicy(input.password)

  const email = input.email?.trim().toLowerCase() ?? null
  const phone = input.phone?.trim() ?? null

  const existing = await client.user.findFirst({
    where: {
      OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])],
    },
    select: { id: true },
  })
  if (existing) {
    // Generic message: do not confirm which contact detail is already registered.
    throw new AppError(409, 'CONFLICT', 'Registration could not be completed with these details.')
  }

  const role = await client.role.findUnique({ where: { code: input.role }, select: { id: true, code: true } })
  if (!role) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Role reference data is missing. Run the database seed.')
  }

  const passwordHash = await hashPassword(input.password)

  let created: UserRow
  try {
    created = await client.$transaction(async tx => {
      const user = await tx.user.create({
        data: {
          email,
          phone,
          passwordHash,
          fullName: input.fullName.trim(),
          status: 'PENDING_VERIFICATION',
          roles: { create: { roleId: role.id } },
        },
        select: userSelect,
      })
      if (input.role === 'DONOR') {
        await tx.donor.create({ data: { userId: user.id } })
      } else {
        await tx.patient.create({ data: { userId: user.id, fullName: input.fullName.trim() } })
      }
      return user
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError(409, 'CONFLICT', 'Registration could not be completed with these details.')
    }
    throw error
  }

  await safeAudit(client, {
    actorId: created.id,
    actorRole: role.code,
    action: 'REGISTER',
    entityType: 'User',
    entityId: created.id,
    metadata: { selfRegisteredRole: role.code },
    ...meta,
  })

  return {
    user: toPublicUser(created),
    message: 'Registration received. An administrator must activate the account before login.',
  }
}

function normalizeIdentifier(identifier: string): { email: string } | { phone: string } {
  const value = identifier.trim()
  return value.includes('@') ? { email: value.toLowerCase() } : { phone: value }
}

export async function loginUser(
  client: PrismaClient,
  input: LoginInput,
  meta: RequestMeta,
): Promise<AuthTokens> {
  const where = normalizeIdentifier(input.identifier)
  const user = await client.user.findUnique({
    where,
    select: { ...userSelect, passwordHash: true, failedLoginCount: true, lockedUntil: true },
  })

  if (!user || user.deletedAt) {
    await verifyPassword(await getDummyHash(), input.password)
    await safeAudit(client, {
      action: 'LOGIN_FAILED',
      entityType: 'User',
      entityId: user?.id ?? null,
      metadata: { reason: 'invalid_credentials' },
      ...meta,
    })
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials.')
  }

  const now = new Date()
  if (user.lockedUntil && user.lockedUntil > now) {
    await safeAudit(client, {
      actorId: user.id,
      action: 'LOGIN_FAILED',
      entityType: 'User',
      entityId: user.id,
      metadata: { reason: 'account_locked' },
      ...meta,
    })
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Account is temporarily locked. Try again later.')
  }

  const passwordOk = user.passwordHash ? await verifyPassword(user.passwordHash, input.password) : false
  if (!passwordOk) {
    const nextCount = user.failedLoginCount + 1
    const shouldLock = nextCount >= MAX_FAILED_LOGINS
    await client.user.update({
      where: { id: user.id },
      data: shouldLock
        ? { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + LOCKOUT_MS) }
        : { failedLoginCount: nextCount },
    })
    await safeAudit(client, {
      actorId: user.id,
      action: 'LOGIN_FAILED',
      entityType: 'User',
      entityId: user.id,
      metadata: { reason: shouldLock ? 'lockout_started' : 'invalid_credentials' },
      ...meta,
    })
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials.')
  }

  if (user.status === 'PENDING_VERIFICATION') {
    await safeAudit(client, {
      actorId: user.id,
      action: 'LOGIN_BLOCKED',
      entityType: 'User',
      entityId: user.id,
      metadata: { reason: 'unverified' },
      ...meta,
    })
    throw new AppError(403, 'ACCOUNT_UNVERIFIED', 'Account is not verified yet.')
  }
  if (user.status !== 'ACTIVE') {
    await safeAudit(client, {
      actorId: user.id,
      action: 'LOGIN_BLOCKED',
      entityType: 'User',
      entityId: user.id,
      metadata: { reason: 'inactive' },
      ...meta,
    })
    throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active.')
  }

  const updated = await client.user.update({
    where: { id: user.id },
    data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    select: userSelect,
  })

  const refreshToken = generateRefreshToken()
  const refreshExpiresAt = new Date(now.getTime() + authConfig.refreshTokenTtlMs)
  await client.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      familyId: newTokenFamilyId(),
      userAgent: meta.userAgent,
      ipHash: meta.ipHash,
      expiresAt: refreshExpiresAt,
    },
  })

  const accessToken = await signAccessToken({ sub: user.id, roles: roleCodes(updated) })

  await safeAudit(client, {
    actorId: user.id,
    actorRole: roleCodes(updated)[0] ?? null,
    action: 'LOGIN_SUCCESS',
    entityType: 'User',
    entityId: user.id,
    ...meta,
  })

  return {
    accessToken,
    expiresIn: authConfig.accessTokenTtlSeconds,
    refreshToken,
    refreshExpiresAt,
    user: toPublicUser(updated),
  }
}

async function revokeFamily(client: PrismaClient, familyId: string): Promise<void> {
  await client.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

export async function refreshSession(
  client: PrismaClient,
  rawToken: string | undefined,
  meta: RequestMeta,
): Promise<AuthTokens> {
  if (!rawToken) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')

  const session = await client.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: {
      id: true,
      userId: true,
      familyId: true,
      expiresAt: true,
      revokedAt: true,
      user: { select: userSelect },
    },
  })
  if (!session) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')

  if (session.revokedAt) {
    // A revoked token was presented again: assume theft and revoke the whole family.
    await revokeFamily(client, session.familyId)
    await safeAudit(client, {
      actorId: session.userId,
      action: 'TOKEN_REUSE_DETECTED',
      entityType: 'RefreshToken',
      entityId: session.id,
      ...meta,
    })
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  }

  const now = new Date()
  if (session.expiresAt <= now) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  }
  if (session.user.deletedAt || session.user.status !== 'ACTIVE') {
    await revokeFamily(client, session.familyId)
    await safeAudit(client, {
      actorId: session.userId,
      action: 'LOGIN_BLOCKED',
      entityType: 'User',
      entityId: session.userId,
      metadata: { reason: 'inactive' },
      ...meta,
    })
    if (session.user.status === 'PENDING_VERIFICATION') {
      throw new AppError(403, 'ACCOUNT_UNVERIFIED', 'Account is not verified yet.')
    }
    throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active.')
  }

  const newRaw = generateRefreshToken()
  const refreshExpiresAt = new Date(now.getTime() + authConfig.refreshTokenTtlMs)
  let rotated = false

  await client.$transaction(async tx => {
    // Only one request can claim the current token. A second one counts as reuse.
    const claimed = await tx.refreshToken.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: now },
    })
    if (claimed.count !== 1) return
    const created = await tx.refreshToken.create({
      data: {
        userId: session.userId,
        tokenHash: hashRefreshToken(newRaw),
        familyId: session.familyId,
        userAgent: meta.userAgent,
        ipHash: meta.ipHash,
        expiresAt: refreshExpiresAt,
      },
      select: { id: true },
    })
    await tx.refreshToken.update({ where: { id: session.id }, data: { replacedById: created.id } })
    rotated = true
  })

  if (!rotated) {
    await revokeFamily(client, session.familyId)
    await safeAudit(client, {
      actorId: session.userId,
      action: 'TOKEN_REUSE_DETECTED',
      entityType: 'RefreshToken',
      entityId: session.id,
      ...meta,
    })
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  }

  const accessToken = await signAccessToken({ sub: session.userId, roles: roleCodes(session.user) })
  await safeAudit(client, {
    actorId: session.userId,
    actorRole: roleCodes(session.user)[0] ?? null,
    action: 'TOKEN_REFRESHED',
    entityType: 'RefreshToken',
    entityId: session.id,
    ...meta,
  })

  return {
    accessToken,
    expiresIn: authConfig.accessTokenTtlSeconds,
    refreshToken: newRaw,
    refreshExpiresAt,
    user: toPublicUser(session.user),
  }
}

export async function logoutSession(
  client: PrismaClient,
  rawToken: string | undefined,
  meta: RequestMeta,
): Promise<void> {
  if (!rawToken) return
  const session = await client.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: { id: true, userId: true, familyId: true, revokedAt: true },
  })
  if (!session) return
  await revokeFamily(client, session.familyId)
  await safeAudit(client, {
    actorId: session.userId,
    action: 'LOGOUT',
    entityType: 'RefreshToken',
    entityId: session.id,
    ...meta,
  })
}

export async function listSessions(client: PrismaClient, userId: string): Promise<SessionInfo[]> {
  const rows = await client.refreshToken.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, userAgent: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: 'desc' },
  })
  return rows.map(row => ({
    id: row.id,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }))
}

export async function revokeSession(
  client: PrismaClient,
  userId: string,
  sessionId: string,
  meta: RequestMeta,
): Promise<void> {
  const session = await client.refreshToken.findFirst({
    where: { id: sessionId, userId, revokedAt: null },
    select: { id: true, familyId: true },
  })
  if (!session) throw new AppError(404, 'NOT_FOUND', 'Session not found.')
  await revokeFamily(client, session.familyId)
  await safeAudit(client, {
    actorId: userId,
    action: 'SESSION_REVOKED',
    entityType: 'RefreshToken',
    entityId: session.id,
    ...meta,
  })
}

export async function revokeAllSessions(
  client: PrismaClient,
  userId: string,
  meta: RequestMeta,
): Promise<number> {
  const result = await client.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  await safeAudit(client, {
    actorId: userId,
    action: 'SESSIONS_REVOKED',
    entityType: 'User',
    entityId: userId,
    metadata: { count: result.count },
    ...meta,
  })
  return result.count
}
