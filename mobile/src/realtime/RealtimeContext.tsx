import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { API_BASE_URL, ApiError, apiFetch } from '../api/client'

export type RealtimeConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'paused' | 'unavailable'

export interface RealtimeEvent {
  id: string
  v: number
  type: string
  issuedAt: string
  data: Record<string, unknown>
}

export interface NotificationItem {
  id: string
  channel: string
  type: string
  title: string
  body: string
  data: Record<string, string | number | boolean | null> | null
  status: string
  relatedRequestId: string | null
  attemptCount: number
  lastError: string | null
  nextAttemptAt: string | null
  sentAt: string | null
  deliveredAt: string | null
  readAt: string | null
  createdAt: string
  updatedAt: string
}

export interface NotificationPreferences {
  inAppEnabled: boolean
  pushEnabled: boolean
  emailEnabled: boolean
  smsEnabled: boolean
  operationalAlerts: boolean
  supported: { inApp: boolean; operationalAlerts: boolean; push: boolean; email: boolean; sms: boolean }
  pushProvider: { status: string; provider: string; message: string }
  updatedAt: string | null
}

export interface NotificationAttempt {
  id: string
  status: string
  attempts: number
  maxAttempts: number
  lastError: string | null
  runAt: string
  lockedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface NotificationHistory {
  delivery: {
    channel: string
    status: string
    attemptCount: number
    lastError: string | null
    queuedAt: string
    sentAt: string | null
    deliveredAt: string | null
    readAt: string | null
    pushProvider: { status: string; message: string }
  }
  attempts: NotificationAttempt[]
  notice: string
}

interface RealtimeContextValue {
  status: RealtimeConnectionStatus
  stale: boolean
  lastEventAt: string | null
  lastEventType: string | null
  lastSyncAt: string | null
  revision: number
  reconnects: number
  unreadCount: number
  notifications: NotificationItem[]
  notificationsLoading: boolean
  notificationsError: string
  refreshNotifications: () => Promise<void>
  markNotification: (id: string, read: boolean) => Promise<void>
  markAllNotificationsRead: () => Promise<void>
  preferences: NotificationPreferences | null
  preferencesError: string
  updatePreferences: (input: { inAppEnabled?: boolean; operationalAlerts?: boolean }) => Promise<string | null>
  fetchHistory: (id: string) => Promise<NotificationHistory>
  pushProvider: { status: string; message: string }
}

interface SocketMessage {
  type?: string
  event?: RealtimeEvent
}

const PUSH_NOT_CONFIGURED = {
  status: 'NOT_CONFIGURED',
  message: 'Push delivery is NOT_CONFIGURED. In-app notifications arrive while the app is open; background push is not sent or simulated.',
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null)

function wsOrigin(): string {
  try {
    const url = new URL(API_BASE_URL)
    return `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}`
  } catch {
    return ''
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof TypeError) return 'Cannot reach the API. Check your connection.'
  return error instanceof Error ? error.message : 'Something went wrong.'
}

export function realtimeLabel(status: RealtimeConnectionStatus, stale: boolean): string {
  if (status === 'live') return stale ? 'Live · stale' : 'Live'
  if (status === 'connecting') return 'Connecting'
  if (status === 'reconnecting') return 'Reconnecting'
  if (status === 'paused') return 'Live paused'
  if (status === 'offline') return 'Offline'
  return 'Live off'
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<RealtimeConnectionStatus>('connecting')
  const [lastEventAt, setLastEventAt] = useState<string | null>(null)
  const [lastEventType, setLastEventType] = useState<string | null>(null)
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const [reconnects, setReconnects] = useState(0)
  const [clock, setClock] = useState(() => Date.now())
  const [unreadCount, setUnreadCount] = useState(0)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [notificationsLoading, setNotificationsLoading] = useState(false)
  const [notificationsError, setNotificationsError] = useState('')
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null)
  const [preferencesError, setPreferencesError] = useState('')

  const socketRef = useRef<WebSocket | null>(null)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const attemptRef = useRef(0)
  const closedRef = useRef(false)
  const pausedRef = useRef(false)
  const offlineRef = useRef(false)
  const connectingRef = useRef(false)
  const lastInboundRef = useRef(0)
  const heartbeatRef = useRef(30_000)
  const seenEventsRef = useRef<Set<string>>(new Set())
  const refreshRef = useRef<() => Promise<void>>(async () => undefined)
  const connectRef = useRef<() => Promise<void>>(async () => undefined)
  const loadPrefsRef = useRef<() => Promise<void>>(async () => undefined)

  const refreshNotifications = useCallback(async () => {
    if (offlineRef.current) return
    setNotificationsLoading(true)
    setNotificationsError('')
    try {
      const result = await apiFetch<{ items: NotificationItem[]; unreadCount: number }>('/notifications?limit=30')
      setNotifications(result.items)
      setUnreadCount(result.unreadCount)
    } catch (error) {
      setNotificationsError(errorMessage(error))
    } finally {
      setNotificationsLoading(false)
    }
  }, [])
  refreshRef.current = refreshNotifications

  const loadPreferences = useCallback(async () => {
    if (offlineRef.current) return
    try {
      const result = await apiFetch<{ preferences: NotificationPreferences }>('/notifications/preferences')
      setPreferences(result.preferences)
      setPreferencesError('')
    } catch (error) {
      setPreferencesError(errorMessage(error))
    }
  }, [])
  loadPrefsRef.current = loadPreferences

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current)
      pingTimerRef.current = null
    }
  }, [])

  const closeSocket = useCallback(() => {
    const socket = socketRef.current
    socketRef.current = null
    if (socket) {
      try {
        socket.close(1000, 'Connection closed by app')
      } catch {
        // ignore
      }
    }
  }, [])

  const scheduleReconnect = useCallback(() => {
    if (closedRef.current || pausedRef.current || offlineRef.current || reconnectTimerRef.current) return
    attemptRef.current += 1
    setReconnects(attemptRef.current)
    setStatus('reconnecting')
    const delay = Math.min(1000 * 2 ** (attemptRef.current - 1), 30_000)
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null
      void connectRef.current()
    }, delay)
  }, [])

  const connect = useCallback(async () => {
    if (closedRef.current || pausedRef.current || offlineRef.current || connectingRef.current) return
    const existing = socketRef.current
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) return
    const origin = wsOrigin()
    if (!origin) {
      setStatus('unavailable')
      return
    }
    connectingRef.current = true
    clearTimers()
    try {
      const ticket = await apiFetch<{ ticket: string; path: string; heartbeatMs: number }>('/realtime/ticket', { method: 'POST' })
      if (closedRef.current || pausedRef.current || offlineRef.current) return
      heartbeatRef.current = Math.max(5000, ticket.heartbeatMs || 30_000)
      const socket = new WebSocket(`${origin}${ticket.path}?ticket=${encodeURIComponent(ticket.ticket)}`)
      socketRef.current = socket

      socket.onopen = () => {
        lastInboundRef.current = Date.now()
      }
      socket.onmessage = raw => {
        lastInboundRef.current = Date.now()
        setLastSyncAt(new Date().toISOString())
        let message: SocketMessage
        try {
          message = JSON.parse(String(raw.data)) as SocketMessage
        } catch {
          return
        }
        if (!message) return
        if (message.type === 'ready') {
          attemptRef.current = 0
          setReconnects(0)
          setStatus('live')
        } else if (message.type === 'event' && message.event) {
          const event = message.event
          if (seenEventsRef.current.has(event.id)) return
          seenEventsRef.current.add(event.id)
          if (seenEventsRef.current.size > 500) {
            const first = seenEventsRef.current.values().next().value
            if (first) seenEventsRef.current.delete(first)
          }
          setLastEventAt(event.issuedAt)
          setLastEventType(event.type)
          setRevision(value => value + 1)
          if (event.type === 'notification.created') void refreshRef.current()
        }
      }
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null
        clearTimers()
        if (closedRef.current || pausedRef.current || offlineRef.current) return
        scheduleReconnect()
      }
      socket.onerror = () => {
        try {
          socket.close()
        } catch {
          // close is best effort
        }
      }

      const heartbeatMs = heartbeatRef.current
      pingTimerRef.current = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) return
        if (Date.now() - lastInboundRef.current > heartbeatMs * 2.5) {
          try {
            socket.close()
          } catch {
            // ignore
          }
          return
        }
        try {
          socket.send(JSON.stringify({ type: 'ping' }))
        } catch {
          // close handler reconnects
        }
      }, Math.max(5000, Math.floor(heartbeatMs * 0.8)))
    } catch (error) {
      if (error instanceof ApiError && (error.status === 503 || error.status === 401 || error.status === 403)) {
        setStatus(error.status === 503 ? 'unavailable' : 'offline')
        if (error.status === 503) return
      }
      scheduleReconnect()
    } finally {
      connectingRef.current = false
    }
  }, [clearTimers, closeSocket, scheduleReconnect])
  connectRef.current = connect

  useEffect(() => {
    closedRef.current = false
    let active = true

    const resume = () => {
      if (!active || closedRef.current || offlineRef.current) return
      attemptRef.current = 0
      setStatus('connecting')
      void connectRef.current()
      void refreshRef.current()
      void loadPrefsRef.current()
    }

    NetInfo.fetch()
      .then(state => {
        if (!active) return
        if (state.isConnected === false) {
          offlineRef.current = true
          pausedRef.current = false
          clearTimers()
          closeSocket()
          setStatus('offline')
          return
        }
        void connectRef.current()
        void refreshRef.current()
        void loadPrefsRef.current()
      })
      .catch(() => {
        if (!active) return
        void connectRef.current()
        void refreshRef.current()
        void loadPrefsRef.current()
      })

    const unsubscribeNet = NetInfo.addEventListener(state => {
      if (!active) return
      if (state.isConnected === false) {
        offlineRef.current = true
        clearTimers()
        closeSocket()
        setStatus('offline')
        return
      }
      if (offlineRef.current) {
        offlineRef.current = false
        resume()
      }
    })

    const appStateSub = AppState.addEventListener('change', nextState => {
      if (!active) return
      if (nextState === 'active') {
        if (pausedRef.current) {
          pausedRef.current = false
          resume()
        }
      } else if (!pausedRef.current && !offlineRef.current) {
        // Background/inactive: drop the socket and timers. No background push is claimed.
        pausedRef.current = true
        clearTimers()
        closeSocket()
        setStatus('paused')
      }
    })

    const clockTimer = setInterval(() => setClock(Date.now()), 15_000)
    return () => {
      active = false
      closedRef.current = true
      clearInterval(clockTimer)
      clearTimers()
      unsubscribeNet()
      appStateSub.remove()
      closeSocket()
    }
  }, [clearTimers, closeSocket])

  const markNotification = useCallback(
    async (id: string, read: boolean) => {
      await apiFetch<{ notification: NotificationItem }>(`/notifications/${id}/${read ? 'read' : 'unread'}`, { method: 'POST' })
      await refreshNotifications()
    },
    [refreshNotifications],
  )

  const markAllNotificationsRead = useCallback(async () => {
    await apiFetch('/notifications/read-all', { method: 'POST' })
    await refreshNotifications()
  }, [refreshNotifications])

  const updatePreferences = useCallback(
    async (input: { inAppEnabled?: boolean; operationalAlerts?: boolean }): Promise<string | null> => {
      try {
        const result = await apiFetch<{ preferences: NotificationPreferences }>('/notifications/preferences', {
          method: 'PUT',
          body: input,
        })
        setPreferences(result.preferences)
        setPreferencesError('')
        return null
      } catch (error) {
        const message = errorMessage(error)
        setPreferencesError(message)
        return message
      }
    },
    [],
  )

  const fetchHistory = useCallback(async (id: string) => {
    return apiFetch<NotificationHistory>(`/notifications/${id}/history`)
  }, [])

  const stale = useMemo(() => {
    if (status !== 'live') return true
    if (!lastSyncAt) return false
    return clock - Date.parse(lastSyncAt) > 90_000
  }, [status, lastSyncAt, clock])

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      stale,
      lastEventAt,
      lastEventType,
      lastSyncAt,
      revision,
      reconnects,
      unreadCount,
      notifications,
      notificationsLoading,
      notificationsError,
      refreshNotifications,
      markNotification,
      markAllNotificationsRead,
      preferences,
      preferencesError,
      updatePreferences,
      fetchHistory,
      pushProvider: PUSH_NOT_CONFIGURED,
    }),
    [
      status,
      stale,
      lastEventAt,
      lastEventType,
      lastSyncAt,
      revision,
      reconnects,
      unreadCount,
      notifications,
      notificationsLoading,
      notificationsError,
      refreshNotifications,
      markNotification,
      markAllNotificationsRead,
      preferences,
      preferencesError,
      updatePreferences,
      fetchHistory,
    ],
  )

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
}

export function useRealtime(): RealtimeContextValue {
  const context = useContext(RealtimeContext)
  if (!context) throw new Error('useRealtime must be used inside RealtimeProvider')
  return context
}
