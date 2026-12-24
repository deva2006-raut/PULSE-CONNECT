import { redactSensitiveText } from './safety.ts'

// Keys that must never reach the AI provider, stored tool summaries or logs.
const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|authorization|cookie|encrypted|aadhaar|panNumber|latitude|longitude|coordinates|contactPhone|phone|email|address|ipHash|userAgent|documentRef|apiKey)/i

export interface SanitizeOptions {
  maxDepth?: number
  maxArrayItems?: number
  maxStringLength?: number
}

function sanitizeValue(value: unknown, depth: number, options: Required<SanitizeOptions>): unknown {
  if (value === null || value === undefined) return value
  if (depth > options.maxDepth) return '[truncated]'
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') {
    const redacted = redactSensitiveText(value)
    return redacted.length > options.maxStringLength ? `${redacted.slice(0, options.maxStringLength)}…` : redacted
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    const items = value.slice(0, options.maxArrayItems).map(item => sanitizeValue(item, depth + 1, options))
    if (value.length > options.maxArrayItems) return [...items, `[${value.length - options.maxArrayItems} more items omitted]`]
    return items
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue
      if (entry === undefined || typeof entry === 'function') continue
      result[key] = sanitizeValue(entry, depth + 1, options)
    }
    return result
  }
  return undefined
}

/**
 * Deep-copies tool output into a provider-safe shape. Sensitive keys are removed,
 * embedded emails / phone numbers / tokens are redacted, long arrays and strings are bounded.
 */
export function sanitizeToolOutput<T>(value: T, options: SanitizeOptions = {}): T {
  const resolved: Required<SanitizeOptions> = {
    maxDepth: options.maxDepth ?? 7,
    maxArrayItems: options.maxArrayItems ?? 25,
    maxStringLength: options.maxStringLength ?? 500,
  }
  return sanitizeValue(value, 0, resolved) as T
}

/** Test helper: returns the first key path that looks sensitive. */
export function findSensitiveKey(value: unknown, path = '$'): string | null {
  if (value === null || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = findSensitiveKey(value[i], `${path}[${i}]`)
      if (found) return found
    }
    return null
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) return `${path}.${key}`
    const found = findSensitiveKey(entry, `${path}.${key}`)
    if (found) return found
  }
  return null
}
