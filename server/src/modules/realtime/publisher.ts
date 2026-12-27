import { logger } from '../../lib/logger.ts'
import { channelsForScopes, type ChannelScope } from './channels.ts'
import type { RealtimeEventType } from './events.ts'
import type { RealtimeHub } from './hub.ts'

let activeHub: RealtimeHub | null = null

export function setRealtimeHub(hub: RealtimeHub | null): void {
  activeHub = hub
}

export function getRealtimeHub(): RealtimeHub | null {
  return activeHub
}

export interface PublishRealtimeInput {
  type: RealtimeEventType
  data: Record<string, unknown>
  scopes: ChannelScope[]
  dedupeKey?: string
}

/** Publish through a specific hub (used by background job workers and tests). */
export function publishRealtimeTo(hub: RealtimeHub | null, input: PublishRealtimeInput): void {
  if (!hub || !hub.enabled) return
  try {
    const channels = channelsForScopes(input.scopes, hub.tenantId)
    hub.publish({ type: input.type, data: input.data, channels, ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}) })
  } catch (error) {
    logger.warn(
      { eventType: input.type, reason: error instanceof Error ? error.message.slice(0, 120) : 'publish_failed' },
      'Realtime event was not published',
    )
  }
}

/**
 * Safe publisher for domain services. Does nothing when the realtime hub is not
 * running (for example in DB-free unit tests). Payloads are validated by the hub
 * before delivery. Failures log a short message only, never event data.
 */
export function publishRealtime(input: PublishRealtimeInput): void {
  publishRealtimeTo(activeHub, input)
}
