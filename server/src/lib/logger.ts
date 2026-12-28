type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const weights: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const configured = (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info'
const threshold = weights[configured] ?? weights.info

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|authorization|cookie|set-cookie|apikey|api_key|encrypted|aadhaar|panNumber|contactPhone|refreshToken|accessToken|documentContent|ocrText|summaryText)/i

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]'
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') {
    return value
  }
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redactValue(item, depth + 1))
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[REDACTED]' : redactValue(v, depth + 1)
    }
    return out
  }
  return '[UNSERIALIZABLE]'
}

function write(level: LogLevel, fields: Record<string, unknown>, message: string) {
  if (weights[level] < threshold) return
  const safeFields = redactValue(fields) as Record<string, unknown>
  const line = JSON.stringify({ level, time: new Date().toISOString(), message, ...safeFields })
  if (level === 'error') console.error(line)
  else console.log(line)
}

// Small structured logger with recursive sensitive-field redaction (Milestone K hardening).
export const logger = {
  debug: (fields: Record<string, unknown>, message: string) => write('debug', fields, message),
  info: (fields: Record<string, unknown>, message: string) => write('info', fields, message),
  warn: (fields: Record<string, unknown>, message: string) => write('warn', fields, message),
  error: (fields: Record<string, unknown>, message: string) => write('error', fields, message),
}

export { redactValue as redactLogFields }
