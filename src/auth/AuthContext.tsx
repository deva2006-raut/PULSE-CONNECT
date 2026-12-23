import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  SESSION_EXPIRED_EVENT,
  apiFetch,
  apiLogin,
  apiLogout,
  apiRegister,
  setAccessToken,
  tryRefresh,
  type UserPublic,
} from '../api/client.ts'

type AuthStatus = 'checking' | 'anonymous' | 'authenticated'

interface AuthContextValue {
  user: UserPublic | null
  status: AuthStatus
  sessionExpired: boolean
  login: (identifier: string, password: string) => Promise<UserPublic>
  register: (input: { fullName: string; email?: string; phone?: string; password: string; role: 'DONOR' | 'PATIENT' }) => Promise<string>
  logout: () => Promise<void>
  refreshUser: () => Promise<UserPublic | null>
  clearExpiredAlert: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null)
  const [status, setStatus] = useState<AuthStatus>('checking')
  const [sessionExpired, setSessionExpired] = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const refreshed = await tryRefresh()
        if (refreshed) {
          const me = await apiFetch<{ user: UserPublic }>('/auth/me', { retryOnUnauthorized: false })
          if (active) {
            setUser(me.user)
            setStatus('authenticated')
            return
          }
        }
      } catch {
        // The refresh cookie is missing, expired or revoked. The user stays anonymous.
        setAccessToken(null)
      }
      if (active) {
        setUser(null)
        setStatus('anonymous')
      }
    })()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const onExpired = () => {
      setUser(null)
      setStatus('anonymous')
      setSessionExpired(true)
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired)
  }, [])

  const login = useCallback(async (identifier: string, password: string) => {
    const result = await apiLogin(identifier.trim(), password)
    setUser(result.user)
    setStatus('authenticated')
    setSessionExpired(false)
    return result.user
  }, [])

  const register = useCallback(
    async (input: { fullName: string; email?: string; phone?: string; password: string; role: 'DONOR' | 'PATIENT' }) => {
      const result = await apiRegister(input)
      return result.message
    },
    [],
  )

  const logout = useCallback(async () => {
    await apiLogout()
    setUser(null)
    setStatus('anonymous')
    setSessionExpired(false)
  }, [])

  const refreshUser = useCallback(async () => {
    if (!status || status !== 'authenticated') return null
    try {
      const me = await apiFetch<{ user: UserPublic }>('/auth/me')
      setUser(me.user)
      return me.user
    } catch {
      setAccessToken(null)
      setUser(null)
      setStatus('anonymous')
      return null
    }
  }, [status])

  const clearExpiredAlert = useCallback(() => setSessionExpired(false), [])

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, sessionExpired, login, register, logout, refreshUser, clearExpiredAlert }),
    [user, status, sessionExpired, login, register, logout, refreshUser, clearExpiredAlert],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider.')
  return context
}
