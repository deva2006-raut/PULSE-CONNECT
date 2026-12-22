import { describe, expect, it } from 'vitest'
import { authConfig, env } from '../src/config/env.ts'
import { readCookie } from '../src/lib/cookies.ts'
import { AppError } from '../src/lib/errors.ts'
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../src/lib/password.ts'
import {
  generateRefreshToken,
  hashRefreshToken,
  hashIp,
  signAccessToken,
  verifyAccessToken,
} from '../src/lib/tokens.ts'
import { parseInput } from '../src/lib/validation.ts'
import { loginSchema, registerSchema, updateProfileSchema } from '../src/modules/auth/schemas.ts'

describe('password hashing and policy', () => {
  it('hashes with Argon2id and verifies the correct password only', async () => {
    const hash = await hashPassword('Correct-Horse-42')
    expect(hash.startsWith('$argon2id$')).toBe(true)
    expect(hash).not.toContain('Correct-Horse-42')
    expect(await verifyPassword(hash, 'Correct-Horse-42')).toBe(true)
    expect(await verifyPassword(hash, 'Correct-Horse-43')).toBe(false)
    expect(await verifyPassword('not-a-hash', 'Correct-Horse-42')).toBe(false)
  })

  it('produces a different salt for the same password', async () => {
    const first = await hashPassword('Same-Password-42')
    const second = await hashPassword('Same-Password-42')
    expect(first).not.toBe(second)
  })

  it('enforces password policy', () => {
    expect(checkPasswordPolicy('short1')).toMatch(/at least 10/)
    expect(checkPasswordPolicy('onlylettersonly')).toMatch(/letter and one number/)
    expect(checkPasswordPolicy('1234567890123')).toMatch(/letter and one number/)
    expect(checkPasswordPolicy('Password123')).toBe('Password is too common. Choose a less predictable password.')
    expect(checkPasswordPolicy('Blood-Donor-2026')).toBeNull()
  })
})

describe('access tokens', () => {
  it('signs and verifies a token with sub, roles, jti, iat and exp only', async () => {
    const token = await signAccessToken({ sub: 'user-1', roles: ['DONOR'] })
    const claims = await verifyAccessToken(token)
    expect(claims).not.toBeNull()
    expect(claims?.sub).toBe('user-1')
    expect(claims?.roles).toEqual(['DONOR'])
    expect(claims?.jti).toBeTruthy()
    const payloadPart = token.split('.')[1] ?? ''
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as Record<string, unknown>
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'jti', 'roles', 'sub'])
  })

  it('rejects expired, tampered, foreign and missing tokens', async () => {
    const expired = await signAccessToken({ sub: 'user-1', roles: ['DONOR'] }, { ttlSeconds: -10 })
    expect(await verifyAccessToken(expired)).toBeNull()

    const token = await signAccessToken({ sub: 'user-1', roles: ['DONOR'] })
    expect(await verifyAccessToken(`${token}tampered`)).toBeNull()
    expect(await verifyAccessToken(token, 'a-different-secret-of-at-least-32-chars!!')).toBeNull()
    expect(await verifyAccessToken('')).toBeNull()
    expect(await verifyAccessToken('not.a.jwt')).toBeNull()
  })

  it('uses an access secret of at least 32 characters', () => {
    const secret = env.JWT_ACCESS_SECRET ?? authConfig.accessSecret
    expect(secret.length).toBeGreaterThanOrEqual(32)
  })
})

describe('refresh tokens and hashes', () => {
  it('generates 256-bit random tokens and stores only a keyed hash', () => {
    const first = generateRefreshToken()
    const second = generateRefreshToken()
    expect(first).not.toBe(second)
    expect(Buffer.from(first, 'base64url')).toHaveLength(32)

    const hash = hashRefreshToken(first)
    expect(hash).toHaveLength(64)
    expect(hash).toMatch(/^[0-9a-f]+$/)
    expect(hash).not.toContain(first)
    expect(hashRefreshToken(first)).toBe(hash)
    expect(hashRefreshToken(second)).not.toBe(hash)
  })

  it('hashes IP addresses without storing the raw value', () => {
    const hash = hashIp('203.0.113.9')
    expect(hash).toHaveLength(64)
    expect(hash).not.toContain('203.0.113.9')
    expect(hashIp(null)).toBeNull()
  })
})

describe('request validation', () => {
  it('accepts a valid donor registration and lowercases the email', () => {
    const parsed = parseInput(registerSchema, {
      fullName: 'Test Donor',
      email: '  Donor@Example.COM ',
      password: 'Strong-Pass-1',
      role: 'DONOR',
    })
    expect(parsed.email).toBe('donor@example.com')
    expect(parsed.role).toBe('DONOR')
  })

  it('rejects privilege escalation fields and privileged roles at registration', () => {
    const base = { fullName: 'Test Donor', email: 'donor@example.com', password: 'Strong-Pass-1' }
    for (const role of ['ADMIN', 'HOSPITAL_ADMIN', 'BLOOD_BANK_ADMIN', 'HOSPITAL_STAFF']) {
      expect(() => parseInput(registerSchema, { ...base, role })).toThrow(AppError)
    }
    expect(() => parseInput(registerSchema, { ...base, role: 'DONOR', status: 'ACTIVE' })).toThrow(AppError)
    expect(() => parseInput(registerSchema, { ...base, role: 'DONOR', permissions: ['users.manage'] })).toThrow(AppError)
    expect(() => parseInput(registerSchema, { ...base, role: 'DONOR', emailVerifiedAt: '2026-01-01' })).toThrow(AppError)
  })

  it('rejects registrations without a contact or with both contact types', () => {
    const base = { fullName: 'Test Donor', password: 'Strong-Pass-1', role: 'DONOR' }
    expect(() => parseInput(registerSchema, base)).toThrow(AppError)
    expect(() =>
      parseInput(registerSchema, { ...base, email: 'donor@example.com', phone: '+919876543210' }),
    ).toThrow(AppError)
  })

  it('rejects unknown login and profile fields and invalid phone numbers', () => {
    expect(() => parseInput(loginSchema, { identifier: 'a@b.co', password: 'x', rememberMe: true })).toThrow(AppError)
    expect(() => parseInput(updateProfileSchema, { fullName: 'Valid Name', status: 'ACTIVE' })).toThrow(AppError)
    expect(() =>
      parseInput(registerSchema, {
        fullName: 'Test Patient',
        phone: '9876543210',
        password: 'Strong-Pass-1',
        role: 'PATIENT',
      }),
    ).toThrow(AppError)
  })
})

describe('cookie parsing', () => {
  it('reads a named cookie and ignores unrelated cookies', () => {
    const fakeReq = { headers: { cookie: 'other=1; pulse_refresh=abc%2Fdef; theme=dark' } }
    expect(readCookie(fakeReq as never, 'pulse_refresh')).toBe('abc/def')
    expect(readCookie(fakeReq as never, 'missing')).toBeUndefined()
    expect(readCookie({ headers: {} } as never, 'pulse_refresh')).toBeUndefined()
  })
})
