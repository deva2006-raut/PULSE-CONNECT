// Typed API client for the PULSE CONNECT backend (Phase 4).
// Base URL comes from VITE_API_BASE_URL. The access token stays in memory only;
// the refresh token is an HttpOnly cookie, so requests use credentials: 'include'.

const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim()
export const API_BASE_URL = (rawBase || 'http://localhost:4000/api/v1').replace(/\/+$/, '')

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

/** Dispatched on window when a session expires or a token is revoked. */
export const SESSION_EXPIRED_EVENT = 'pulse:session-expired'

let accessToken: string | null = null

export function setAccessToken(token: string | null): void {
  accessToken = token
}

export function getAccessToken(): string | null {
  return accessToken
}

export interface UserPublic {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  status: string
  roles: string[]
  permissions: string[]
  createdAt: string
}

export interface RequestMatchSummary {
  id: string
  donorLabel: string
  wave: number
  rank: number | null
  status: string
  distanceBand: string | null
  compatibilityNote: string | null
  notifiedAt: string | null
  respondedAt: string | null
  expiresAt: string | null
  response: { type: string; reason: string | null; createdAt: string } | null
}

export interface TimelineEntry {
  id: string
  type: string
  message: string
  actorRole: string | null
  createdAt: string
  metadata: unknown
}

export interface SosRequest {
  id: string
  code: string
  type: string
  priority: string
  status: string
  dbStatus: string
  escalated: boolean
  bloodGroup: string
  component: string
  unitsRequired: number
  unitsFulfilled: number
  patientName: string
  patientAge: number | null
  patientGender: string | null
  hospital: { id: string | null; name: string }
  state: string
  district: string
  city: string | null
  area: string | null
  searchRadiusKm: number
  neededBy: string | null
  isDuplicateSuspect: boolean
  duplicateOfId: string | null
  hasContactPhone: boolean
  cancelledReason: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  matches?: RequestMatchSummary[]
  timeline?: TimelineEntry[]
}

export interface DonorMatchItem {
  id: string
  status: string
  wave: number
  compatibilityNote: string | null
  distanceBand: string | null
  expiresAt: string | null
  notifiedAt: string | null
  respondedAt: string | null
  response: { type: string; reason: string | null; createdAt: string } | null
  request: {
    id: string
    code: string
    status: string
    priority: string
    bloodGroup: string
    component: string
    unitsRequired: number
    hospitalName: string
    state: string
    district: string
    city: string | null
    area: string | null
    neededBy: string | null
    createdAt: string
  }
}

export interface HospitalPublic {
  id: string
  name: string
  type: string
  state: string
  district: string
  city: string
}

interface FetchOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  auth?: boolean
  retryOnUnauthorized?: boolean
}

async function parseResponse<T>(response: Response): Promise<T> {
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok) {
    const body = payload as { error?: { code?: string; message?: string; details?: unknown } } | null
    throw new ApiError(
      response.status,
      body?.error?.code ?? 'REQUEST_FAILED',
      body?.error?.message ?? `Request failed with status ${response.status}.`,
      body?.error?.details,
    )
  }
  return payload as T
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const url = `${API_BASE_URL}${path}`
  const send = async () => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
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
  if (response.status === 401 && options.auth !== false) {
    if (options.retryOnUnauthorized !== false) {
      const refreshed = await tryRefresh()
      if (refreshed) response = await send()
    }
    if (response.status === 401) {
      // The session is gone or revoked. Clear the in-memory token and let the UI reset safely.
      accessToken = null
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
    }
  }
  return parseResponse<T>(response)
}

let refreshInFlight: Promise<boolean> | null = null

/** Uses the HttpOnly refresh cookie to get a new access token. Returns false when not logged in. */
export async function tryRefresh(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      })
      if (!response.ok) return false
      const payload = (await response.json()) as { accessToken?: string }
      if (!payload.accessToken) return false
      accessToken = payload.accessToken
      return true
    } catch {
      return false
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function apiLogin(identifier: string, password: string) {
  const result = await apiFetch<{ accessToken: string; user: UserPublic }>('/auth/login', {
    method: 'POST',
    body: { identifier, password },
    auth: false,
  })
  accessToken = result.accessToken
  return result
}

export async function apiRegister(input: {
  fullName: string
  email?: string
  phone?: string
  password: string
  role: 'DONOR' | 'PATIENT'
}): Promise<{ user: UserPublic; message: string }> {
  return apiFetch<{ user: UserPublic; message: string }>('/auth/register', {
    method: 'POST',
    body: input,
    auth: false,
  })
}

export async function apiLogout(): Promise<void> {
  try {
    await apiFetch('/auth/logout', { method: 'POST', auth: false, retryOnUnauthorized: false })
  } catch {
    // Logout is best effort on the client. Local token is always cleared.
  }
  accessToken = null
}
