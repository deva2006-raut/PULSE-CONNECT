import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import type { PrismaClient } from '../../generated/prisma/client.ts'
import { logger } from '../../lib/logger.ts'
import { loadRealtimePrincipal } from './auth.ts'
import type { RealtimeHub } from './hub.ts'

export const REALTIME_WS_PATH = '/api/v1/realtime/ws'

function rejectUpgrade(socket: Duplex, status: number, code: string): void {
  const text = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : status === 503 ? 'Service Unavailable' : 'Bad Request'
  try {
    socket.write(
      `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(JSON.stringify({ error: { code } }))}\r\n\r\n${JSON.stringify({ error: { code } })}`,
    )
  } catch {
    // Socket may already be closed.
  }
  socket.destroy()
}

/**
 * Attaches the authenticated WebSocket endpoint to the existing HTTP server.
 * Handshake: connect to /api/v1/realtime/ws?ticket=<one-time-ticket>. The ticket
 * is issued by POST /api/v1/realtime/ticket for an authenticated user, is single
 * use, expires after a few seconds and is never written to logs.
 */
export function attachRealtimeServer(
  httpServer: Server,
  deps: { hub: RealtimeHub; client: Pick<PrismaClient, 'user'>; path?: string },
): { close: () => void } {
  const path = deps.path ?? REALTIME_WS_PATH
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false })

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL
    try {
      url = new URL(req.url ?? '', 'http://localhost')
    } catch {
      rejectUpgrade(socket, 400, 'BAD_REQUEST')
      return
    }
    if (url.pathname !== path) {
      rejectUpgrade(socket, 404, 'NOT_FOUND')
      return
    }
    if (!deps.hub.enabled) {
      rejectUpgrade(socket, 503, 'REALTIME_UNAVAILABLE')
      return
    }
    const userId = deps.hub.consumeTicket(url.searchParams.get('ticket'))
    if (!userId) {
      rejectUpgrade(socket, 401, 'UNAUTHENTICATED')
      return
    }
    loadRealtimePrincipal(deps.client, userId)
      .then(principal => {
        if (!principal) {
          rejectUpgrade(socket, 403, 'FORBIDDEN')
          return
        }
        wss.handleUpgrade(req, socket, head, ws => {
          deps.hub.attachSocket(ws, principal)
        })
      })
      .catch(() => {
        logger.warn({}, 'Realtime connection could not be authorized')
        rejectUpgrade(socket, 503, 'REALTIME_UNAVAILABLE')
      })
  }

  httpServer.on('upgrade', onUpgrade)

  return {
    close() {
      httpServer.off('upgrade', onUpgrade)
      wss.close()
    },
  }
}
