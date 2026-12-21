type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const weights: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const configured = (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info'
const threshold = weights[configured] ?? weights.info

function write(level: LogLevel, fields: Record<string, unknown>, message: string) {
  if (weights[level] < threshold) return
  const line = JSON.stringify({ level, time: new Date().toISOString(), message, ...fields })
  if (level === 'error') console.error(line)
  else console.log(line)
}

// Small structured logger for Phase 1. Swap for pino when log shipping is added.
export const logger = {
  debug: (fields: Record<string, unknown>, message: string) => write('debug', fields, message),
  info: (fields: Record<string, unknown>, message: string) => write('info', fields, message),
  warn: (fields: Record<string, unknown>, message: string) => write('warn', fields, message),
  error: (fields: Record<string, unknown>, message: string) => write('error', fields, message),
}
