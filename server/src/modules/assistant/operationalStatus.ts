import type { PrismaClient } from '../../generated/prisma/client.ts'
import type { RealtimeHubStatus } from '../realtime/hub.ts'
import { getRealtimeHub } from '../realtime/publisher.ts'
import type { AssistantActor } from './types.ts'

export type DataFreshness = 'LIVE' | 'CACHED' | 'STALE' | 'UNAVAILABLE'

const UNREAD_STATUSES = ['QUEUED', 'SENT', 'DELIVERED'] as const

function countStatuses(statuses: string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const status of statuses) counts[status] = (counts[status] ?? 0) + 1
  return counts
}

/**
 * Classifies the realtime service state:
 * - LIVE: transport running and a broadcast event was published within the freshness window.
 * - CACHED: transport running, no recent broadcast; database reads are the current source.
 * - STALE: transport running but multi-instance Redis fan-out is degraded.
 * - UNAVAILABLE: transport not configured/disabled.
 */
export function classifyRealtimeFreshness(
  status: RealtimeHubStatus | null,
  now: Date,
): { freshness: DataFreshness; service: 'LIVE' | 'UNAVAILABLE'; reason: string } {
  if (!status || !status.enabled) {
    return {
      freshness: 'UNAVAILABLE',
      service: 'UNAVAILABLE',
      reason: 'Real-time transport is not running in this process.',
    }
  }
  if (status.redis === 'DEGRADED' || status.redis === 'UNAVAILABLE') {
    return {
      freshness: 'STALE',
      service: 'LIVE',
      reason: 'Redis fan-out is degraded. Events may not reach other API instances.',
    }
  }
  const last = status.lastEventAt ? Date.parse(status.lastEventAt) : Number.NaN
  if (Number.isFinite(last) && now.getTime() - last <= status.staleAfterSeconds * 1000) {
    return {
      freshness: 'LIVE',
      service: 'LIVE',
      reason: 'Real-time transport is running and a broadcast event was published recently.',
    }
  }
  return {
    freshness: 'CACHED',
    service: 'LIVE',
    reason: 'Real-time transport is running. No recent broadcast event; figures come from the latest database read.',
  }
}

export interface OperationalStatusInput {
  now: Date
  hubStatus?: RealtimeHubStatus | null
}

/** Read-only operational snapshot for the signed-in caller. Never writes or dispatches. */
export async function buildOperationalStatus(
  client: PrismaClient,
  actor: AssistantActor,
  input: OperationalStatusInput,
) {
  const now = input.now
  const status =
    input.hubStatus !== undefined ? input.hubStatus : getRealtimeHub() ? getRealtimeHub()!.status() : null
  const realtime = classifyRealtimeFreshness(status, now)
  let databaseReachable = true

  let sos: Record<string, unknown>
  const canAllRequests = actor.permissions.includes('requests.read.any')
  const canOwnRequests = actor.permissions.includes('requests.create')
  if (!canAllRequests && !canOwnRequests) {
    sos = {
      source: 'DATABASE',
      freshness: 'UNAVAILABLE',
      reason: 'Your role has no authorized SOS request scope.',
    }
  } else {
    try {
      if (canAllRequests) {
        const rows = await client.bloodRequest.findMany({ select: { status: true } })
        sos = {
          source: 'DATABASE',
          freshness: 'LIVE',
          scope: 'platform',
          asOf: now.toISOString(),
          total: rows.length,
          byStatus: countStatuses(rows.map(row => row.status)),
        }
      } else {
        const links = await client.hospitalStaff.findMany({
          where: { userId: actor.userId, isActive: true },
          select: { hospitalId: true },
        })
        const hospitalIds = links.map(link => link.hospitalId)
        const rows = await client.bloodRequest.findMany({
          where: {
            OR: [
              { requestedById: actor.userId },
              ...(hospitalIds.length > 0 ? [{ hospitalId: { in: hospitalIds } }] : []),
            ],
          },
          select: { status: true },
        })
        sos = {
          source: 'DATABASE',
          freshness: 'LIVE',
          scope: hospitalIds.length > 0 ? 'own_and_linked_hospital' : 'own',
          asOf: now.toISOString(),
          total: rows.length,
          byStatus: countStatuses(rows.map(row => row.status)),
        }
      }
    } catch {
      databaseReachable = false
      sos = {
        source: 'DATABASE',
        freshness: 'UNAVAILABLE',
        reason: 'Operational data could not be loaded right now.',
      }
    }
  }

  let notifications: Record<string, unknown>
  try {
    const unreadCount = await client.notification.count({
      where: { userId: actor.userId, status: { in: [...UNREAD_STATUSES] } },
    })
    notifications = {
      source: 'DATABASE',
      freshness: 'LIVE',
      scope: 'own',
      asOf: now.toISOString(),
      unreadCount,
    }
  } catch {
    databaseReachable = false
    notifications = {
      source: 'DATABASE',
      freshness: 'UNAVAILABLE',
      reason: 'Notification count could not be loaded right now.',
    }
  }

  return {
    generatedAt: now.toISOString(),
    realtime: {
      service: realtime.service,
      freshness: realtime.freshness,
      reason: realtime.reason,
      transport: status?.transport ?? 'websocket',
      activeConnections: status?.activeConnections ?? 0,
      lastEventAt: status?.lastEventAt ?? null,
      eventsPublished: status?.eventsPublished ?? 0,
      redis: status?.redis ?? 'NOT_CONFIGURED',
      redisHealth: status?.redisHealth ?? null,
      staleAfterSeconds: status?.staleAfterSeconds ?? null,
    },
    sos,
    notifications,
    services: {
      database: databaseReachable ? 'LIVE' : 'UNAVAILABLE',
      realtime: realtime.service,
      redis: status?.redis ?? 'NOT_CONFIGURED',
      pushProvider: 'NOT_CONFIGURED',
    },
    notice:
      'Operational status is a read-only snapshot. LIVE means the query or realtime event is current. CACHED means the realtime service is running but no recent broadcast arrived, so figures come from the latest database read. STALE means multi-instance fan-out is degraded. UNAVAILABLE means the service could not be reached. Push notifications are NOT_CONFIGURED. PULSE AI cannot change records, dispatch help or trigger emergency actions.',
    limitations: [
      'No emergency service is dispatched unless an operator confirms it outside PULSE AI.',
      'Counts depend on your role scope and may change after this snapshot.',
    ],
  }
}
