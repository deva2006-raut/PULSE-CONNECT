// API client for the PULSE CONNECT Expo app.
// It reuses the existing backend auth flow: a 15-minute bearer access token in memory
// plus the server's rotating refresh session. On web the refresh token stays in the
// HttpOnly cookie. On native builds the Set-Cookie value is stored in Expo SecureStore
// and sent back through the Cookie header, so sessions survive app restarts.

import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import type { UserPublic } from './types'

const nativeDefault = Platform.OS === 'android' ? 'http://10.0.2.2:4000/api/v1' : 'http://127.0.0.1:4000/api/v1'
const fromEnv = (process.env.EXPO_PUBLIC_API_BASE_URL ?? '').trim()
export const API_BASE_URL = (fromEnv || nativeDefault).replace(/\/+$/, '')
export const IS_NATIVE = Platform.OS !== 'web'

const REFRESH_STORAGE_KEY = 'pulse_connect_refresh_cookie'

export class ApiError extends Error {
  status: number
  code: string
  details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

let accessToken: string | null = null
let refreshInFlight: Promise<boolean> | null = null

export function setAccessToken(token: string | null): void {
  accessToken = token
}

export function getAccessToken(): string | null {
  return accessToken
}

function extractRefreshCookie(response: Response): string | null {
  const raw = response.headers.get('set-cookie') ?? response.headers.get('Set-Cookie')
  if (!raw) return null
  const match = /pulse_refresh=([^;,\s]+)/.exec(raw)
  if (!match || !match[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

async function storeNativeCookie(token: string | null): Promise<void> {
  if (!IS_NATIVE) return
  try {
    if (token) await SecureStore.setItemAsync(REFRESH_STORAGE_KEY, token)
    else await SecureStore.deleteItemAsync(REFRESH_STORAGE_KEY)
  } catch {
    // Storage failure only means the session ends when the app closes.
  }
}

async function readNativeCookie(): Promise<string | null> {
  if (!IS_NATIVE) return null
  try {
    return await SecureStore.getItemAsync(REFRESH_STORAGE_KEY)
  } catch {
    return null
  }
}

async function nativeRefreshHeaders(): Promise<Record<string, string>> {
  const stored = await readNativeCookie()
  return stored ? { Cookie: `pulse_refresh=${stored}` } : {}
}

async function parseBody(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function toApiError(status: number, payload: unknown): ApiError {
  const body = payload as { error?: { code?: string; message?: string; details?: unknown } } | null
  return new ApiError(
    status,
    body?.error?.code ?? 'REQUEST_FAILED',
    body?.error?.message ?? `Request failed with status ${status}.`,
    body?.error?.details,
  )
}

export interface FetchOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  auth?: boolean
  retryOnUnauthorized?: boolean
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const url = `${API_BASE_URL}${path}`
  const send = async () => {
    const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`
    return fetch(url, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  }

  let response = await send()
  if (response.status === 401 && options.auth !== false && options.retryOnUnauthorized !== false) {
    const refreshed = await tryRefresh()
    if (refreshed) response = await send()
  }
  const payload = await parseBody(response)
  if (!response.ok) throw toApiError(response.status, payload)
  return payload as T
}

/** Rotates the refresh session. Returns false when there is no valid session. */
export async function tryRefresh(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const headers = await nativeRefreshHeaders()
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { Accept: 'application/json', ...headers },
        credentials: 'include',
      })
      if (!response.ok) {
        if (IS_NATIVE) await storeNativeCookie(null)
        return false
      }
      const payload = (await parseBody(response)) as { accessToken?: string } | null
      if (!payload?.accessToken) return false
      accessToken = payload.accessToken
      if (IS_NATIVE) {
        const next = extractRefreshCookie(response)
        if (next) await storeNativeCookie(next)
      }
      return true
    } catch {
      return false
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function apiLogin(identifier: string, password: string): Promise<{ accessToken: string; user: UserPublic }> {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ identifier, password }),
  })
  const payload = await parseBody(response)
  if (!response.ok) throw toApiError(response.status, payload)
  const result = payload as { accessToken: string; user: UserPublic }
  accessToken = result.accessToken
  if (IS_NATIVE) {
    const next = extractRefreshCookie(response)
    if (next) await storeNativeCookie(next)
  }
  return result
}

export async function apiRegister(input: {
  fullName: string
  email?: string
  phone?: string
  password: string
  role: 'DONOR' | 'PATIENT'
}): Promise<{ user?: UserPublic }> {
  const response = await fetch(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  })
  const payload = await parseBody(response)
  if (!response.ok) throw toApiError(response.status, payload)
  return payload as { user?: UserPublic }
}

export async function apiLogout(): Promise<void> {
  try {
    const headers = await nativeRefreshHeaders()
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: { Accept: 'application/json', ...headers },
      credentials: 'include',
    })
  } catch {
    // Local sign-out still clears the in-memory token.
  } finally {
    accessToken = null
    await storeNativeCookie(null)
  }
}

export async function apiMe(): Promise<UserPublic> {
  const me = await apiFetch<{ user: UserPublic }>('/auth/me')
  return me.user
}
