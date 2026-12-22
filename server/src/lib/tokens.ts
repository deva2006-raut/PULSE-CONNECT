import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { authConfig } from '../config/env.ts'

export const ACCESS_TOKEN_ISSUER = 'pulse-connect-api'
export const ACCESS_TOKEN_AUDIENCE = 'pulse-connect-clients'
export const ACCESS_TOKEN_TYPE = 'Bearer'

export interface AccessTokenClaims {
  sub: string
  roles: string[]
  jti: string
}

export interface SignAccessTokenOptions {
  ttlSeconds?: number
  secret?: string
}

const key = (secret: string) => new TextEncoder().encode(secret)

/**
 * Signs a short-lived HS256 access token. Claims: sub, roles, jti, iat, exp,
 * plus iss/aud. No PII (no email, phone or name) goes into the token.
 */
export async function signAccessToken(
  claims: { sub: string; roles: string[] },
  options: SignAccessTokenOptions = {},
): Promise<string> {
  return new SignJWT({ roles: claims.roles })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(ACCESS_TOKEN_ISSUER)
    .setAudience(ACCESS_TOKEN_AUDIENCE)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + (options.ttlSeconds ?? authConfig.accessTokenTtlSeconds))
    .sign(key(options.secret ?? authConfig.accessSecret))
}

/** Returns the verified claims, or null for any invalid, expired or foreign token. */
export async function verifyAccessToken(
  token: string,
  secret: string = authConfig.accessSecret,
): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: ACCESS_TOKEN_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
      algorithms: ['HS256'],
    })
    if (!payload.sub) return null
    const roles = Array.isArray(payload.roles)
      ? payload.roles.filter((role): role is string => typeof role === 'string')
      : []
    return { sub: payload.sub, roles, jti: typeof payload.jti === 'string' ? payload.jti : '' }
  } catch {
    return null
  }
}

/** 256-bit random refresh token. The raw value only ever goes to the client cookie. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Keyed SHA-256 hash of a refresh token. The database stores only this hash,
 * never the token itself. The key is JWT_REFRESH_SECRET.
 */
export function hashRefreshToken(token: string): string {
  return createHmac('sha256', authConfig.refreshSecret).update(token).digest('hex')
}

/** Keyed hash for client IP addresses. Raw IP addresses are never stored. */
export function hashIp(ip: string | null | undefined): string | null {
  if (!ip) return null
  return createHmac('sha256', authConfig.refreshSecret).update(ip).digest('hex')
}

export function newTokenFamilyId(): string {
  return randomUUID()
}
