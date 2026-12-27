import type { PrismaClient } from '../../generated/prisma/client.ts'
import { channelName, type ChannelScope } from './channels.ts'
import type { RealtimePrincipal } from './hub.ts'

const HOSPITAL_PERMISSIONS = ['requests.coordinate', 'requests.verify', 'hospitals.manage.own']
const BANK_PERMISSIONS = ['inventory.read', 'bloodbanks.manage.own', 'transfers.manage']
const ADMIN_PERMISSIONS = ['verifications.review', 'users.manage', 'flags.review']

/**
 * Rebuilds the real-time principal from the database on every connect.
 * Roles, permissions, account status and active staff links decide which
 * channels the connection may receive. Nothing comes from the ticket itself.
 */
export async function loadRealtimePrincipal(
  client: Pick<PrismaClient, 'user'>,
  userId: string,
): Promise<RealtimePrincipal | null> {
  const user = await client.user.findUnique({
    where: { id: userId },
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
      hospitalStaff: { where: { isActive: true }, select: { hospitalId: true } },
      bloodBankStaff: { where: { isActive: true }, select: { bloodBankId: true } },
    },
  })
  if (!user || user.deletedAt || user.status !== 'ACTIVE') return null

  const roles: string[] = []
  const permissions = new Set<string>()
  for (const entry of user.roles) {
    roles.push(entry.role.code)
    for (const permission of entry.role.permissions) permissions.add(permission.permission.code)
  }

  const scopes: ChannelScope[] = [{ kind: 'user', id: user.id }]
  if (HOSPITAL_PERMISSIONS.some(permission => permissions.has(permission))) {
    for (const link of user.hospitalStaff) scopes.push({ kind: 'hospital', id: link.hospitalId })
  }
  if (BANK_PERMISSIONS.some(permission => permissions.has(permission))) {
    for (const link of user.bloodBankStaff) scopes.push({ kind: 'blood_bank', id: link.bloodBankId })
  }
  if (ADMIN_PERMISSIONS.some(permission => permissions.has(permission))) scopes.push({ kind: 'admin' })

  return { userId: user.id, roles, permissions: [...permissions], scopes }
}

/** Channels a principal is allowed to receive, scoped to the tenant. */
export function authorizedChannels(principal: RealtimePrincipal, tenantId: string): string[] {
  return [...new Set(principal.scopes.map(scope => channelName(scope, tenantId)))]
}
