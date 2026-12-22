// Bootstrap a Super Admin account without hardcoded credentials.
// Usage (from server/):
//   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password-1' npm run auth:create-admin
// Optional: ADMIN_NAME="Your Name". The password is hashed with Argon2id before storage.
import { env } from '../src/config/env.ts'
import { prisma } from '../src/lib/prisma.ts'
import { checkPasswordPolicy, hashPassword } from '../src/lib/password.ts'
import { writeAuditLog } from '../src/services/auditLog.ts'

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.ADMIN_PASSWORD
  const fullName = process.env.ADMIN_NAME?.trim() || 'Super Admin'

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Set ADMIN_EMAIL to a valid email address.')
  }
  if (!password) throw new Error('Set ADMIN_PASSWORD to a strong password (not stored in shell history).')
  const policyProblem = checkPasswordPolicy(password)
  if (policyProblem) throw new Error(policyProblem)

  const role = await prisma.role.findUnique({ where: { code: 'ADMIN' }, select: { id: true } })
  if (!role) throw new Error('ADMIN role is missing. Run `npm run db:seed` first.')

  const passwordHash = await hashPassword(password)
  const now = new Date()
  const user = await prisma.user.upsert({
    where: { email },
    update: { passwordHash, fullName, status: 'ACTIVE', emailVerifiedAt: now, deletedAt: null },
    create: { email, passwordHash, fullName, status: 'ACTIVE', emailVerifiedAt: now },
    select: { id: true, email: true },
  })
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    update: {},
    create: { userId: user.id, roleId: role.id },
  })
  await writeAuditLog(
    {
      actorId: user.id,
      actorRole: 'SYSTEM',
      action: 'ADMIN_BOOTSTRAPPED',
      entityType: 'User',
      entityId: user.id,
    },
    prisma,
  )
  console.log(`Super Admin ready: ${user.email} (mode=${env.APP_MODE})`)
}

main()
  .catch(error => {
    console.error('Create admin failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
