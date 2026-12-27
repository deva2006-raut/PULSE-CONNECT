import { env } from '../../config/env.ts'

/**
 * Channel naming. Every channel is scoped to the deployment tenant first, then
 * to one user, one facility or the admin operations group:
 *   t:<tenant>:user:<userId>
 *   t:<tenant>:hospital:<hospitalId>
 *   t:<tenant>:blood_bank:<bloodBankId>
 *   t:<tenant>:admin
 * Publishers never choose recipients directly; the hub sends an event only to
 * connections that were authorized for that exact channel at connect time.
 */
export type ChannelScope =
  | { kind: 'user'; id: string }
  | { kind: 'hospital'; id: string }
  | { kind: 'blood_bank'; id: string }
  | { kind: 'admin' }

const ID_PATTERN = '[A-Za-z0-9_-]{1,64}'
export const CHANNEL_PATTERN = new RegExp(
  `^t:[a-z0-9][a-z0-9-]{1,39}:(?:user|hospital|blood_bank):${ID_PATTERN}$|^t:[a-z0-9][a-z0-9-]{1,39}:admin$`,
)

export function channelName(scope: ChannelScope, tenantId: string = env.TENANT_ID): string {
  const prefix = `t:${tenantId}`
  switch (scope.kind) {
    case 'user':
      return `${prefix}:user:${scope.id}`
    case 'hospital':
      return `${prefix}:hospital:${scope.id}`
    case 'blood_bank':
      return `${prefix}:blood_bank:${scope.id}`
    case 'admin':
      return `${prefix}:admin`
  }
}

export function isValidChannel(name: string): boolean {
  return typeof name === 'string' && name.length <= 180 && CHANNEL_PATTERN.test(name)
}

export function channelsForScopes(scopes: ChannelScope[], tenantId: string): string[] {
  const unique = new Set<string>()
  for (const scope of scopes) unique.add(channelName(scope, tenantId))
  return [...unique]
}
