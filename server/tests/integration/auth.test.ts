import request, { type Response as SupertestResponse } from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { seedDatabase } from '../../src/db/seed.ts'
import { hashPassword } from '../../src/lib/password.ts'
import { createPrismaClient } from '../../src/lib/prisma.ts'
import { signAccessToken } from '../../src/lib/tokens.ts'
import { resetTestDatabase, resolveTestDatabaseUrl } from '../helpers/testDatabase.ts'

const testClient = createPrismaClient(resolveTestDatabaseUrl())

const PASSWORD = 'Strong-Pass-2026'
const PASSWORD_HASH = await hashPassword(PASSWORD)

const app = createApp({
  prisma: testClient,
  authRateLimit: false,
  checkDatabase: async () => ({ status: 'up', latencyMs: 0 }),
})

type RoleCode = 'DONOR' | 'PATIENT' | 'HOSPITAL_STAFF' | 'HOSPITAL_ADMIN' | 'BLOOD_BANK_STAFF' | 'BLOOD_BANK_ADMIN' | 'ADMIN'

async function createUser(options: {
  email?: string
  phone?: string
  role?: RoleCode
  status?: 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'
  fullName?: string
  passwordHash?: string | null
  deletedAt?: Date
}) {
  const role = await testClient.role.findUniqueOrThrow({ where: { code: options.role ?? 'DONOR' } })
  const status = options.status ?? 'ACTIVE'
  return testClient.user.create({
    data: {
      email: options.email,
      phone: options.phone,
      fullName: options.fullName ?? 'Test User',
      passwordHash: options.passwordHash === undefined ? PASSWORD_HASH : options.passwordHash,
      status,
      emailVerifiedAt: status === 'PENDING_VERIFICATION' ? null : new Date(),
      deletedAt: options.deletedAt,
      roles: { create: { roleId: role.id } },
    },
    select: { id: true, email: true, status: true },
  })
}

function setCookies(response: SupertestResponse): string[] {
  const raw = response.headers['set-cookie'] as unknown
  if (!raw) return []
  return Array.isArray(raw) ? raw.map(String) : [String(raw)]
}

function refreshCookiePair(response: SupertestResponse): string {
  const cookie = setCookies(response).find(value => value.startsWith('pulse_refresh='))
  return cookie ? cookie.split(';')[0] ?? '' : ''
}

function refreshCookieValue(response: SupertestResponse): string {
  return refreshCookiePair(response).replace('pulse_refresh=', '')
}

function registerDonor(email = 'new.donor@example.com') {
  return request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'New Donor', email, password: PASSWORD, role: 'DONOR' })
}

function loginAs(email: string, password = PASSWORD) {
  return request(app).post('/api/v1/auth/login').send({ identifier: email, password })
}

async function loginToken(email: string): Promise<{ token: string; cookie: string; userId: string }> {
  const response = await loginAs(email).expect(200)
  return {
    token: response.body.accessToken as string,
    cookie: refreshCookiePair(response),
    userId: response.body.user.id as string,
  }
}

beforeEach(async () => {
  await resetTestDatabase(testClient)
  // Reference data only (roles, permissions, blood components). No demo rows.
  await seedDatabase(testClient, { mode: 'reference' })
})

afterAll(async () => {
  await testClient.$disconnect()
})

describe('registration', () => {
  it('registers a donor as PENDING_VERIFICATION with a hashed password and no secrets in the response', async () => {
    const response = await registerDonor().expect(201)
    expect(response.body.user).toMatchObject({
      fullName: 'New Donor',
      email: 'new.donor@example.com',
      status: 'PENDING_VERIFICATION',
      roles: ['DONOR'],
      permissions: ['documents.manage.own', 'documents.read', 'donors.manage.self', 'matches.respond'],
    })
    expect(response.body.user).not.toHaveProperty('passwordHash')
    expect(response.body.user).not.toHaveProperty('failedLoginCount')
    expect(response.body.user).not.toHaveProperty('lockedUntil')
    expect(JSON.stringify(response.body)).not.toContain(PASSWORD)

    const user = await testClient.user.findUniqueOrThrow({
      where: { email: 'new.donor@example.com' },
      include: { donorProfile: true, roles: true },
    })
    expect(user.passwordHash).toMatch(/^\$argon2id\$/)
    expect(user.passwordHash).not.toBe(PASSWORD)
    expect(user.passwordHash).not.toContain(PASSWORD)
    expect(user.donorProfile).not.toBeNull()
    expect(user.status).toBe('PENDING_VERIFICATION')
    expect(user.roles).toHaveLength(1)

    const audit = await testClient.auditLog.findFirst({ where: { action: 'REGISTER', entityId: user.id } })
    expect(audit).not.toBeNull()
    expect(audit?.actorRole).toBe('DONOR')
    expect(JSON.stringify(audit)).not.toContain(PASSWORD)
  })

  it('creates a patient profile for patient registration and accepts a phone number', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ fullName: 'New Patient', phone: '+919876543210', password: PASSWORD, role: 'PATIENT' })
      .expect(201)
    const user = await testClient.user.findUniqueOrThrow({
      where: { id: response.body.user.id as string },
      include: { patientProfile: true },
    })
    expect(user.phone).toBe('+919876543210')
    expect(user.patientProfile?.fullName).toBe('New Patient')
    expect(response.body.user.roles).toEqual(['PATIENT'])
  })

  it('rejects client-supplied privileged roles, status and permissions', async () => {
    const attempts = [
      { role: 'ADMIN' },
      { role: 'HOSPITAL_ADMIN' },
      { role: 'BLOOD_BANK_ADMIN' },
      { role: 'DONOR', status: 'ACTIVE' },
      { role: 'DONOR', roles: ['ADMIN'] },
      { role: 'DONOR', permissions: ['users.manage'] },
      { role: 'DONOR', emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
    ]
    for (const extra of attempts) {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({ fullName: 'Attacker', email: 'attacker@example.com', password: PASSWORD, ...extra })
      expect(response.status, JSON.stringify(extra)).toBe(400)
      expect(response.body.error.code).toBe('VALIDATION_ERROR')
    }
    expect(await testClient.user.count()).toBe(0)
  })

  it('returns a generic 409 for duplicate email/phone, including different letter case', async () => {
    await createUser({ email: 'taken@example.com' })
    const first = await registerDonor('taken@example.com')
    expect(first.status).toBe(409)
    expect(first.body.error.code).toBe('CONFLICT')
    expect(first.body.error.message).toBe('Registration could not be completed with these details.')

    const second = await registerDonor('TAKEN@example.com')
    expect(second.status).toBe(409)
    expect(second.body.error.message).toBe(first.body.error.message)
  })

  it('rejects weak, short and common passwords', async () => {
    for (const password of ['short1', 'onlyletterslong', 'Password123']) {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({ fullName: 'Weak Password', email: 'weak@example.com', password, role: 'DONOR' })
      expect(response.status).toBe(400)
      expect(response.body.error.code).toBe('VALIDATION_ERROR')
      expect(JSON.stringify(response.body)).not.toContain(password)
    }
    expect(await testClient.user.count()).toBe(0)
  })
})

describe('login and account status', () => {
  it('blocks login for PENDING_VERIFICATION accounts', async () => {
    await createUser({ email: 'pending@example.com', status: 'PENDING_VERIFICATION' })
    const response = await loginAs('pending@example.com')
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe('ACCOUNT_UNVERIFIED')
    expect(refreshCookiePair(response)).toBe('')
  })

  it('logs in an active account and sets a strict HttpOnly refresh cookie', async () => {
    const user = await createUser({ email: 'donor@example.com', fullName: 'Active Donor' })
    const response = await loginAs('DONOR@example.com').expect(200)
    expect(response.body.accessToken).toBeTruthy()
    expect(response.body.tokenType).toBe('Bearer')
    expect(response.body.expiresIn).toBe(900)
    expect(response.body.user).toMatchObject({ id: user.id, email: 'donor@example.com', roles: ['DONOR'] })
    expect(JSON.stringify(response.body)).not.toContain('passwordHash')

    const rawCookie = setCookies(response).find(value => value.startsWith('pulse_refresh=')) ?? ''
    expect(rawCookie).toContain('HttpOnly')
    expect(rawCookie).toContain('SameSite=Strict')
    expect(rawCookie).toContain('Path=/api/v1/auth')

    const rawToken = refreshCookieValue(response)
    expect(rawToken.length).toBeGreaterThanOrEqual(40)
    const stored = await testClient.refreshToken.findMany({ where: { userId: user.id } })
    expect(stored).toHaveLength(1)
    expect(stored[0]?.tokenHash).toHaveLength(64)
    expect(stored[0]?.tokenHash).not.toBe(rawToken)
    expect(stored[0]?.tokenHash).not.toContain(rawToken)
    expect(stored[0]?.ipHash).toHaveLength(64)
    expect(stored[0]?.ipHash).not.toContain('127.0.0.1')

    const saved = await testClient.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(saved.lastLoginAt).not.toBeNull()
    expect(saved.failedLoginCount).toBe(0)
    expect(await testClient.auditLog.count({ where: { action: 'LOGIN_SUCCESS', entityId: user.id } })).toBe(1)
  })

  it('accepts a phone identifier for login', async () => {
    await createUser({ phone: '+919876543211', role: 'PATIENT' })
    await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: '+919876543211', password: PASSWORD })
      .expect(200)
  })

  it('returns the same generic error for a wrong password and an unknown account', async () => {
    await createUser({ email: 'known@example.com' })
    const wrongPassword = await loginAs('known@example.com', 'Wrong-Password-1')
    const unknownAccount = await loginAs('nobody@example.com', 'Wrong-Password-1')
    expect(wrongPassword.status).toBe(401)
    expect(unknownAccount.status).toBe(401)
    expect(wrongPassword.body.error).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Invalid credentials.' })
    expect(unknownAccount.body.error).toEqual(wrongPassword.body.error)
    expect(wrongPassword.body.error.message).not.toMatch(/email|password does not|not found/i)
  })

  it('locks the account after 5 failed logins for 15 minutes', async () => {
    const user = await createUser({ email: 'lockme@example.com' })
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await loginAs('lockme@example.com', 'Wrong-Password-1')
      expect(response.status).toBe(401)
    }
    const locked = await testClient.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(locked.lockedUntil).not.toBeNull()
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 10 * 60 * 1000)
    expect(locked.failedLoginCount).toBe(0)

    const blocked = await loginAs('lockme@example.com')
    expect(blocked.status).toBe(423)
    expect(blocked.body.error.code).toBe('ACCOUNT_LOCKED')
    expect(await testClient.auditLog.count({ where: { action: 'LOGIN_FAILED', entityId: user.id } })).toBe(6)
  })

  it('blocks suspended and deactivated accounts with the correct password', async () => {
    await createUser({ email: 'suspended@example.com', status: 'SUSPENDED' })
    await createUser({ email: 'deactivated@example.com', status: 'DEACTIVATED' })
    for (const email of ['suspended@example.com', 'deactivated@example.com']) {
      const response = await loginAs(email)
      expect(response.status).toBe(403)
      expect(response.body.error.code).toBe('ACCOUNT_INACTIVE')
    }
  })

  it('treats a soft-deleted account as invalid credentials and rejects passwordless accounts', async () => {
    await createUser({ email: 'deleted@example.com', deletedAt: new Date() })
    await createUser({ email: 'nopassword@example.com', passwordHash: null })
    expect((await loginAs('deleted@example.com')).status).toBe(401)
    expect((await loginAs('nopassword@example.com')).status).toBe(401)
  })
})

describe('refresh token rotation and reuse detection', () => {
  it('rotates the refresh token, revokes the old row and keeps the family', async () => {
    await createUser({ email: 'rotate@example.com' })
    const login = await loginAs('rotate@example.com').expect(200)
    const firstCookie = refreshCookieValue(login)
    const oldRow = await testClient.refreshToken.findFirstOrThrow({ where: { familyId: { not: undefined } } })

    const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(login)).expect(200)
    expect(refreshed.body.accessToken).toBeTruthy()
    const secondCookie = refreshCookieValue(refreshed)
    expect(secondCookie).not.toBe(firstCookie)
    expect(secondCookie.length).toBeGreaterThanOrEqual(40)

    const rows = await testClient.refreshToken.findMany({ orderBy: { createdAt: 'asc' } })
    expect(rows).toHaveLength(2)
    const old = rows.find(row => row.id === oldRow.id)!
    const next = rows.find(row => row.id !== oldRow.id)!
    expect(old.revokedAt).not.toBeNull()
    expect(old.replacedById).toBe(next.id)
    expect(next.familyId).toBe(old.familyId)
    expect(next.revokedAt).toBeNull()

    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken as string}`)
      .expect(200)
    expect(me.body.user.email).toBe('rotate@example.com')
    expect(await testClient.auditLog.count({ where: { action: 'TOKEN_REFRESHED' } })).toBe(1)
  })

  it('detects refresh token reuse and revokes the whole family', async () => {
    await createUser({ email: 'reuse@example.com' })
    const login = await loginAs('reuse@example.com').expect(200)
    const firstPair = refreshCookiePair(login)

    const rotated = await request(app).post('/api/v1/auth/refresh').set('Cookie', firstPair).expect(200)
    const secondPair = refreshCookiePair(rotated)

    const reused = await request(app).post('/api/v1/auth/refresh').set('Cookie', firstPair)
    expect(reused.status).toBe(401)
    expect(reused.body.error.code).toBe('UNAUTHENTICATED')

    const rows = await testClient.refreshToken.findMany()
    expect(rows).toHaveLength(2)
    expect(rows.every(row => row.revokedAt !== null)).toBe(true)

    const afterReuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', secondPair)
    expect(afterReuse.status).toBe(401)
    // Both the reused token and the now-revoked new token count as reuse events.
    expect(
      await testClient.auditLog.count({ where: { action: 'TOKEN_REUSE_DETECTED' } }),
    ).toBeGreaterThanOrEqual(1)
  })

  it('rejects refresh without a cookie or with a forged token', async () => {
    await request(app).post('/api/v1/auth/refresh').expect(401)
    await request(app).post('/api/v1/auth/refresh').set('Cookie', 'pulse_refresh=forged-token').expect(401)
  })

  it('revokes the family when the account becomes inactive', async () => {
    const user = await createUser({ email: 'inactive-refresh@example.com' })
    const login = await loginAs('inactive-refresh@example.com').expect(200)
    await testClient.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } })
    const response = await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(login))
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe('ACCOUNT_INACTIVE')
    expect(await testClient.refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
  })
})

describe('logout and session management', () => {
  it('logout revokes the session family, clears the cookie and blocks refresh', async () => {
    await createUser({ email: 'logout@example.com' })
    const login = await loginAs('logout@example.com').expect(200)
    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', refreshCookiePair(login)).expect(200)
    expect(logout.body).toEqual({ status: 'logged_out' })
    const cleared = setCookies(logout).find(value => value.startsWith('pulse_refresh=')) ?? ''
    expect(cleared).toContain('pulse_refresh=;')
    await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(login)).expect(401)
    expect(await testClient.auditLog.count({ where: { action: 'LOGOUT' } })).toBe(1)
  })

  it('lists, revokes one and revokes all sessions for the account only', async () => {
    const user = await createUser({ email: 'sessions@example.com' })
    await createUser({ email: 'other@example.com' })
    const first = await loginAs('sessions@example.com').expect(200)
    const second = await loginAs('sessions@example.com').expect(200)
    const other = await loginAs('other@example.com').expect(200)

    const list = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${first.body.accessToken as string}`)
      .expect(200)
    expect(list.body.items).toHaveLength(2)
    const otherSession = await testClient.refreshToken.findFirstOrThrow({
      where: { user: { email: 'other@example.com' } },
    })

    // Another user's session is not visible or revocable.
    await request(app)
      .delete(`/api/v1/auth/sessions/${otherSession.id}`)
      .set('Authorization', `Bearer ${first.body.accessToken as string}`)
      .expect(404)

    // Revoke the session created by the first login.
    const userRows = await testClient.refreshToken.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'asc' },
    })
    expect(userRows).toHaveLength(2)
    const firstSessionId = userRows[0]?.id
    expect(firstSessionId).toBeTruthy()
    await request(app)
      .delete(`/api/v1/auth/sessions/${firstSessionId as string}`)
      .set('Authorization', `Bearer ${first.body.accessToken as string}`)
      .expect(200)
    await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(first)).expect(401)
    await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(second)).expect(200)

    // Other user's session is untouched.
    const otherRow = await testClient.refreshToken.findUniqueOrThrow({ where: { id: otherSession.id } })
    expect(otherRow.revokedAt).toBeNull()

    const revokeAll = await request(app)
      .delete('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${first.body.accessToken as string}`)
      .expect(200)
    expect(revokeAll.body.revoked).toBe(1)
    expect(await testClient.refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0)
    const otherRowAfter = await testClient.refreshToken.findUniqueOrThrow({ where: { id: otherSession.id } })
    expect(otherRowAfter.revokedAt).toBeNull()
    expect(refreshCookieValue(other)).toBeTruthy()
  })
})

describe('protected endpoints and authentication middleware', () => {
  it('rejects missing, malformed, expired and foreign tokens on /auth/me and /users/me', async () => {
    await request(app).get('/api/v1/auth/me').expect(401)
    await request(app).get('/api/v1/auth/me').set('Authorization', 'Basic abc').expect(401)
    await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-token').expect(401)
    await request(app).get('/api/v1/users/me').expect(401)

    const user = await createUser({ email: 'expired@example.com' })
    const expired = await signAccessToken({ sub: user.id, roles: ['DONOR'] }, { ttlSeconds: -10 })
    const response = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`)
    expect(response.status).toBe(401)
    expect(response.body.error.code).toBe('UNAUTHENTICATED')

    const ghost = await signAccessToken({ sub: '01900000-0000-7000-8000-999999999999', roles: ['DONOR'] })
    await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${ghost}`).expect(401)
  })

  it('returns the current user without sensitive fields and supports profile update', async () => {
    await createUser({ email: 'profile@example.com', fullName: 'Before Name' })
    const { token } = await loginToken('profile@example.com')

    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(200)
    expect(me.body.user).toMatchObject({
      email: 'profile@example.com',
      fullName: 'Before Name',
      roles: ['DONOR'],
      permissions: ['documents.manage.own', 'documents.read', 'donors.manage.self', 'matches.respond'],
    })
    expect(Object.keys(me.body.user).sort()).toEqual([
      'createdAt',
      'email',
      'emailVerifiedAt',
      'fullName',
      'id',
      'lastLoginAt',
      'permissions',
      'phone',
      'phoneVerifiedAt',
      'roles',
      'status',
    ])

    const updated = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'After Name' })
      .expect(200)
    expect(updated.body.user.fullName).toBe('After Name')
    expect(JSON.stringify(updated.body)).not.toContain(PASSWORD_HASH)
    expect(await testClient.auditLog.count({ where: { action: 'PROFILE_UPDATED' } })).toBe(1)

    const rejected = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'Valid Name', status: 'ACTIVE' })
    expect(rejected.status).toBe(400)
    const rejectedRole = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ roles: ['ADMIN'] })
    expect(rejectedRole.status).toBe(400)
  })
})

describe('role and permission authorization', () => {
  it('denies admin endpoints to donor and staff roles, and allows the super admin', async () => {
    await createUser({ email: 'donor@example.com', role: 'DONOR' })
    await createUser({ email: 'staff@example.com', role: 'HOSPITAL_STAFF' })
    await createUser({ email: 'admin@example.com', role: 'ADMIN' })
    const donor = await loginToken('donor@example.com')
    const staff = await loginToken('staff@example.com')
    const admin = await loginToken('admin@example.com')

    for (const token of [donor.token, staff.token]) {
      const response = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${token}`)
      expect(response.status).toBe(403)
      expect(response.body.error.code).toBe('FORBIDDEN')
    }

    const allowed = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${admin.token}`).expect(200)
    expect(allowed.body.items).toHaveLength(3)
    expect(allowed.body.nextCursor).toBeNull()
  })

  it('ignores elevated role claims in a valid token and uses database roles instead', async () => {
    const donor = await createUser({ email: 'claim@example.com', role: 'DONOR' })
    // A correctly signed token that claims ADMIN, but the database says DONOR.
    const forgedClaims = await signAccessToken({ sub: donor.id, roles: ['ADMIN'] })
    const response = await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${forgedClaims}`)
    expect(response.status).toBe(403)
    expect(response.body.error.code).toBe('FORBIDDEN')
  })

  it('paginates admin user list with a cursor', async () => {
    await createUser({ email: 'admin@example.com', role: 'ADMIN' })
    await createUser({ email: 'u1@example.com' })
    await createUser({ email: 'u2@example.com' })
    const admin = await loginToken('admin@example.com')
    const first = await request(app)
      .get('/api/v1/admin/users?limit=2')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toBeTruthy()
    const second = await request(app)
      .get(`/api/v1/admin/users?limit=2&cursor=${first.body.nextCursor as string}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200)
    expect(second.body.items).toHaveLength(1)
    expect(second.body.nextCursor).toBeNull()
  })

  it('lets the super admin activate, suspend and re-activate an account; status takes effect at once', async () => {
    await createUser({ email: 'admin@example.com', role: 'ADMIN' })
    const target = await createUser({ email: 'pending@example.com', status: 'PENDING_VERIFICATION' })
    const admin = await loginToken('admin@example.com')

    const activated = await request(app)
      .patch(`/api/v1/admin/users/${target.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'ACTIVE' })
      .expect(200)
    expect(activated.body.user.status).toBe('ACTIVE')
    expect(activated.body.user.emailVerifiedAt).toBeTruthy()
    const targetLogin = await loginAs('pending@example.com').expect(200)
    const targetToken = targetLogin.body.accessToken as string

    await request(app)
      .patch(`/api/v1/admin/users/${target.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'SUSPENDED' })
      .expect(200)
    // Existing access token stops working, refresh session revoked, new login blocked.
    const meAfter = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${targetToken}`)
    expect(meAfter.status).toBe(403)
    expect(meAfter.body.error.code).toBe('ACCOUNT_INACTIVE')
    await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(targetLogin)).expect(401)
    expect((await loginAs('pending@example.com')).status).toBe(403)
    expect(await testClient.refreshToken.count({ where: { userId: target.id, revokedAt: null } })).toBe(0)

    await request(app)
      .patch(`/api/v1/admin/users/${target.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'DEACTIVATED' })
      .expect(200)
    expect((await loginAs('pending@example.com')).status).toBe(403)

    const audit = await testClient.auditLog.findMany({ where: { action: 'ACCOUNT_STATUS_CHANGED' } })
    expect(audit.length).toBe(3)
  })

  it('prevents self status/role changes and invalid role assignments', async () => {
    const adminUser = await createUser({ email: 'admin@example.com', role: 'ADMIN' })
    await createUser({ email: 'target@example.com' })
    const target = await testClient.user.findUniqueOrThrow({ where: { email: 'target@example.com' } })
    const admin = await loginToken('admin@example.com')

    const selfStatus = await request(app)
      .patch(`/api/v1/admin/users/${adminUser.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'SUSPENDED' })
    expect(selfStatus.status).toBe(400)
    const selfRoles = await request(app)
      .patch(`/api/v1/admin/users/${adminUser.id}/roles`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ roles: ['DONOR'] })
    expect(selfRoles.status).toBe(400)
    const badRole = await request(app)
      .patch(`/api/v1/admin/users/${target.id}/roles`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ roles: ['NOT_A_ROLE'] })
    expect(badRole.status).toBe(400)
    const badStatus = await request(app)
      .patch(`/api/v1/admin/users/${target.id}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'PENDING_VERIFICATION' })
    expect(badStatus.status).toBe(400)
  })

  it('applies role changes immediately and logs the change', async () => {
    await createUser({ email: 'admin@example.com', role: 'ADMIN' })
    const donor = await createUser({ email: 'promote@example.com', role: 'DONOR' })
    const admin = await loginToken('admin@example.com')
    const donorToken = (await loginToken('promote@example.com')).token

    await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${donorToken}`).expect(403)
    const changed = await request(app)
      .patch(`/api/v1/admin/users/${donor.id}/roles`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ roles: ['DONOR', 'ADMIN'] })
      .expect(200)
    expect(changed.body.user.roles.sort()).toEqual(['ADMIN', 'DONOR'])
    expect(changed.body.user.permissions).toContain('users.manage')
    // Same access token works with the new database permissions without re-login.
    await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${donorToken}`).expect(200)

    const audit = await testClient.auditLog.findFirstOrThrow({ where: { action: 'ROLES_CHANGED' } })
    expect(audit.metadata).toEqual({ from: ['DONOR'], to: ['ADMIN', 'DONOR'] })
  })
})

describe('rate limiting', () => {
  it('limits repeated login and register attempts with the standard error shape', async () => {
    const limitedApp = createApp({
      prisma: testClient,
      authRateLimit: { windowMs: 60_000, loginLimit: 2, registerLimit: 2, refreshLimit: 2 },
      checkDatabase: async () => ({ status: 'up', latencyMs: 0 }),
    })
    await createUser({ email: 'limited@example.com' })

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(limitedApp)
        .post('/api/v1/auth/login')
        .send({ identifier: 'limited@example.com', password: 'Wrong-Password-1' })
      expect(response.status).toBe(401)
    }
    const limited = await request(limitedApp)
      .post('/api/v1/auth/login')
      .send({ identifier: 'limited@example.com', password: PASSWORD })
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('RATE_LIMITED')
    expect(limited.body.requestId).toBeTruthy()

    const register1 = await request(limitedApp)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Rate One', email: 'rate1@example.com', password: PASSWORD, role: 'DONOR' })
    expect(register1.status).toBe(201)
    const register2 = await request(limitedApp)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Rate Two', email: 'rate2@example.com', password: PASSWORD, role: 'DONOR' })
    expect(register2.status).toBe(201)
    const register3 = await request(limitedApp)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Rate Three', email: 'rate3@example.com', password: PASSWORD, role: 'DONOR' })
    expect(register3.status).toBe(429)
  })
})

describe('audit and log safety', () => {
  it('never writes passwords, tokens or raw emails into audit rows', async () => {
    await createUser({ email: 'audit@example.com' })
    const login = await loginAs('audit@example.com').expect(200)
    const rawRefresh = refreshCookieValue(login)
    await loginAs('audit@example.com', 'Wrong-Password-1')
    await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(login)).expect(200)
    await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshCookiePair(login)).expect(401)

    const rows = await testClient.auditLog.findMany()
    expect(rows.length).toBeGreaterThanOrEqual(4)
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain(PASSWORD)
    expect(serialized).not.toContain(rawRefresh)
    expect(serialized).not.toContain(login.body.accessToken as string)
    expect(serialized).not.toContain('audit@example.com')
    expect(serialized).not.toContain('127.0.0.1')
    for (const row of rows) {
      if (row.ipHash) expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})
