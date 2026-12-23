import { API_BASE_URL, ApiError } from './client.ts'

/** Turn API and network errors into a short, safe message. Never logs tokens or sensitive fields. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Array.isArray(error.details)
      ? ` (${error.details
          .map(item => {
            const entry = item as { path?: string; message?: string }
            if (!entry || typeof entry.message !== 'string') return ''
            return entry.path ? `${entry.path}: ${entry.message}` : entry.message
          })
          .filter(Boolean)
          .join('; ')})`
      : ''
    return `${error.message}${details}`
  }
  if (error instanceof TypeError) {
    return `The API at ${API_BASE_URL} is not reachable. Start the server with: cd server && npm run dev`
  }
  return error instanceof Error ? error.message : 'Something went wrong.'
}

export function label(value: string): string {
  return value.replaceAll('_', ' ')
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

/** Seed and demo records carry reserved markers. Only these records get the synthetic label. */
export function isSyntheticValue(value: string | null | undefined): boolean {
  if (!value) return false
  return value.includes('[DEMO]') || value.startsWith('DEMO-')
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

/** Every consequential action asks for explicit confirmation before the API call. */
export function confirmAction(message: string): boolean {
  return window.confirm(message)
}
