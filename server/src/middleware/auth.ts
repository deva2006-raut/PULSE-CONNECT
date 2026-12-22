import type { NextFunction, Request, RequestHandler, Response } from 'express'
import type { PrismaClient } from '../generated/prisma/client.ts'
import { AppError } from '../lib/errors.ts'
import { verifyAccessToken } from '../lib/tokens.ts'
import { findUserStatus } from '../modules/users/service.ts'

export interface AuthContext {
  userId: string
  roles: string[]
  permissions: string[]
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext
    }
  }
}

/**
 * Verifies the Bearer access token, then reloads the user, roles and permissions
 * from the database on every request. Client-supplied or stale token roles are
 * never used for authorization, and status changes take effect immediately.
 */
export function createAuthenticate(client: PrismaClient): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.header('authorization')
      const [scheme, token] = header?.split(' ') ?? []
      if (!header || scheme?.toLowerCase() !== 'bearer' || !token) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
      }

      const claims = await verifyAccessToken(token)
      if (!claims) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')

      const user = await client.user.findUnique({
        where: { id: claims.sub },
        select: {
          id: true,
          status: true,
          deletedAt: true,
          roles: {
            select: {
              role: {
                select: {
                  code: true,
                  permissions: { select: { permission: { select: { code: true } } } },
                },
              },
            },
          },
        },
      })
      if (!user || user.deletedAt) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')

      if (user.status !== 'ACTIVE') {
        if (user.status === 'PENDING_VERIFICATION') {
          throw new AppError(403, 'ACCOUNT_UNVERIFIED', 'Account is not verified yet.')
        }
        throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active.')
      }

      const roles: string[] = []
      const permissions = new Set<string>()
      for (const entry of user.roles) {
        roles.push(entry.role.code)
        for (const permission of entry.role.permissions) permissions.add(permission.permission.code)
      }

      req.auth = { userId: user.id, roles, permissions: [...permissions] }
      next()
    } catch (error) {
      next(error)
    }
  }
}

/** Requires the authenticated account to hold a permission from its database roles. */
export function requirePermission(permission: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
      return
    }
    if (!req.auth.permissions.includes(permission)) {
      next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.'))
      return
    }
    next()
  }
}

/** Requires at least one of the given database role codes. */
export function requireRole(...roles: string[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
      return
    }
    if (!roles.some(role => req.auth?.roles.includes(role))) {
      next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.'))
      return
    }
    next()
  }
}

export async function assertAccountActive(client: PrismaClient, userId: string): Promise<void> {
  const user = await findUserStatus(client, userId)
  if (!user || user.deletedAt) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  if (user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_INACTIVE', 'Account is not active.')
}
