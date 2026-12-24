import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { apiLogin, apiLogout, apiMe, onSessionExpired, setAccessToken, tryRefresh } from '../api/client'
import type { UserPublic } from '../api/types'

export type Workspace = 'patient' | 'donor' | 'hospital' | 'blood_bank' | 'admin'

const WORKSPACE_STORAGE_KEY = 'pulse_connect_workspace'

export function eligibleWorkspaces(user: UserPublic | null): Workspace[] {
  if (!user) return []
  const roles = user.roles
  const list: Workspace[] = []
  if (roles.includes('ADMIN')) list.push('admin')
  if (roles.includes('HOSPITAL_STAFF') || roles.includes('HOSPITAL_ADMIN')) list.push('hospital')
  if (roles.includes('BLOOD_BANK_STAFF') || roles.includes('BLOOD_BANK_ADMIN')) list.push('blood_bank')
  if (roles.includes('DONOR')) list.push('donor')
  if (roles.includes('PATIENT') || (list.length === 0 && user.permissions.includes('requests.create'))) list.push('patient')
  if (list.length === 0 && user.permissions.includes('transfers.manage')) list.push('hospital')
  if (list.length === 0) list.push('patient')
  return list
}

interface AuthContextValue {
  user: UserPublic | null
  loading: boolean
  sessionExpired: boolean
  workspace: Workspace | null
  workspaces: Workspace[]
  setWorkspace: (workspace: Workspace) => void
  signIn: (identifier: string, password: string) => Promise<UserPublic>
  signOut: () => Promise<void>
  reloadUser: () => Promise<UserPublic | null>
  clearSessionExpired: () => void
  hasPermission: (permission: string) => boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null)
  const [loading, setLoading] = useState(true)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [workspace, setWorkspaceState] = useState<Workspace | null>(null)

  const workspaces = useMemo(() => eligibleWorkspaces(user), [user])

  const chooseWorkspace = useCallback((nextUser: UserPublic | null, preferred?: string | null) => {
    const options = eligibleWorkspaces(nextUser)
    if (options.length === 0) {
      setWorkspaceState(null)
      return
    }
    if (preferred && options.includes(preferred as Workspace)) {
      setWorkspaceState(preferred as Workspace)
      return
    }
    setWorkspaceState(options[0] ?? null)
  }, [])

  // When a refresh fails because the session was revoked or expired, return to sign-in safely.
  useEffect(() => {
    return onSessionExpired(() => {
      setAccessToken(null)
      setUser(null)
      setWorkspaceState(null)
      setSessionExpired(true)
    })
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const refreshed = await tryRefresh()
        if (refreshed && active) {
          const me = await apiMe()
          if (active) {
            setUser(me)
            const stored = await AsyncStorage.getItem(WORKSPACE_STORAGE_KEY).catch(() => null)
            chooseWorkspace(me, stored)
          }
        }
      } catch {
        setAccessToken(null)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [chooseWorkspace])

  const setWorkspace = useCallback(
    (next: Workspace) => {
      if (!workspaces.includes(next)) return
      setWorkspaceState(next)
      AsyncStorage.setItem(WORKSPACE_STORAGE_KEY, next).catch(() => undefined)
    },
    [workspaces],
  )

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      const result = await apiLogin(identifier.trim(), password)
      setSessionExpired(false)
      setUser(result.user)
      const stored = await AsyncStorage.getItem(WORKSPACE_STORAGE_KEY).catch(() => null)
      chooseWorkspace(result.user, stored)
      return result.user
    },
    [chooseWorkspace],
  )

  const signOut = useCallback(async () => {
    await apiLogout()
    setUser(null)
    setWorkspaceState(null)
  }, [])

  const reloadUser = useCallback(async () => {
    try {
      const me = await apiMe()
      setUser(me)
      const nextOptions = eligibleWorkspaces(me)
      if (nextOptions.length > 0 && !nextOptions.includes(workspace as Workspace)) {
        setWorkspaceState(nextOptions[0] ?? null)
      }
      return me
    } catch {
      return null
    }
  }, [workspace])

  const clearSessionExpired = useCallback(() => setSessionExpired(false), [])

  const hasPermission = useCallback((permission: string) => Boolean(user?.permissions.includes(permission)), [user])

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, sessionExpired, workspace, workspaces, setWorkspace, signIn, signOut, reloadUser, clearSessionExpired, hasPermission }),
    [user, loading, sessionExpired, workspace, workspaces, setWorkspace, signIn, signOut, reloadUser, clearSessionExpired, hasPermission],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider.')
  return value
}
