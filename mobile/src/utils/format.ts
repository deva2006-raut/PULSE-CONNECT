import { ApiError, API_BASE_URL } from '../api/client'

export const BLOOD_GROUPS = [
  'O_NEG', 'O_POS', 'A_NEG', 'A_POS', 'B_NEG', 'B_POS', 'AB_NEG', 'AB_POS',
  'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN',
] as const

export const BLOOD_GROUP_LABELS: Record<string, string> = {
  O_NEG: 'O−', O_POS: 'O+', A_NEG: 'A−', A_POS: 'A+', B_NEG: 'B−', B_POS: 'B+',
  AB_NEG: 'AB−', AB_POS: 'AB+', BOMBAY_HH: 'Bombay (hh)', RH_NULL: 'Rh-null',
  RARE_PHENOTYPE: 'Rare phenotype', UNKNOWN: 'Unknown',
}

export const COMPONENTS = ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE'] as const

export const COMPONENT_LABELS: Record<string, string> = {
  WHOLE_BLOOD: 'Whole blood',
  PACKED_RBC: 'Packed RBC',
  PLATELETS: 'Platelets',
  PLASMA: 'Plasma',
  CRYOPRECIPITATE: 'Cryoprecipitate',
}

export const PRIORITIES = ['NORMAL', 'URGENT', 'CRITICAL'] as const

export const REQUEST_STATUSES = ['PENDING', 'VERIFIED', 'MATCHING', 'MATCHED', 'IN_PROGRESS', 'FULFILLED', 'CANCELLED', 'EXPIRED'] as const

export const INVENTORY_STATES = ['AVAILABLE', 'RESERVED', 'QUARANTINED', 'EXPIRED', 'ISSUED', 'IN_TRANSIT', 'TRANSFERRED', 'DISCARDED'] as const

export const CLOSED_REQUEST_STATUSES = ['FULFILLED', 'CANCELLED', 'EXPIRED']

export function label(value: string): string {
  return value.replaceAll('_', ' ')
}

export function bloodGroupLabel(value: string): string {
  return BLOOD_GROUP_LABELS[value] ?? label(value)
}

export function componentLabel(value: string): string {
  return COMPONENT_LABELS[value] ?? label(value)
}

export function isSynthetic(...values: Array<string | null | undefined>): boolean {
  return values.some(value => Boolean(value && (value.includes('[DEMO]') || value.startsWith('DEMO-') || value.startsWith('SYNTH-'))))
}

export function initials(fullName: string): string {
  const parts = fullName.replace(/\[DEMO\]/g, '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'PC'
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase()
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const diff = Date.now() - date.getTime()
  const minutes = Math.round(diff / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

export function newIdempotencyKey(prefix = 'mobile'): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now()}-${random}`
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK') return error.message
    const details = Array.isArray(error.details)
      ? ` (${error.details.map(item => String((item as { message?: string }).message ?? '')).filter(Boolean).join('; ')})`
      : ''
    return `${error.message}${details}`
  }
  if (error instanceof Error && error.name === 'OfflineError') return error.message
  if (error instanceof TypeError) {
    return `Cannot reach the API at ${API_BASE_URL}. Check that the server is running and that your device can reach it.`
  }
  if (error instanceof Error) return error.message
  return 'Something went wrong. Please try again.'
}

export function isOfflineError(error: unknown): boolean {
  return error instanceof TypeError
}

export function demandString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
