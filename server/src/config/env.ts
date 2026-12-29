import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { logger } from '../lib/logger.ts'

// Empty environment variables (for example PORT= in a shell) fall back to defaults.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(value => (value === '' || value === undefined ? undefined : value), schema)

const postgresUrl = z
  .string()
  .min(1, 'must not be empty')
  .regex(/^postgres(ql)?:\/\//, 'must start with postgresql:// or postgres://')

const secretString = z.string().min(32, 'must be at least 32 characters')

const envSchema = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production']).default('development')),
  APP_MODE: optional(z.enum(['demo', 'production']).default('demo')),
  HOST: optional(z.string().min(1).default('127.0.0.1')),
  // 0 asks the OS for a free port (valid in tests and some hosts); empty falls back to 4000.
  PORT: optional(z.coerce.number().int().min(0).max(65535).default(4000)),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error']).default('info')),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform(value =>
      value
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean),
    ),
  // PostgreSQL connection string. Required: the API needs the database to start.
  DATABASE_URL: optional(postgresUrl),
  // Dedicated schema/database for integration tests. Never points at the dev data on purpose.
  TEST_DATABASE_URL: optional(postgresUrl).optional(),
  // Redis is optional until background jobs (Phase 4) are added.
  REDIS_URL: optional(z.string().min(1)).optional(),
  // Auth secrets. Required (minimum 32 characters) when NODE_ENV=production.
  // Outside production an ephemeral random secret is generated per process.
  JWT_ACCESS_SECRET: optional(secretString).optional(),
  JWT_REFRESH_SECRET: optional(secretString).optional(),
  ACCESS_TOKEN_TTL_MINUTES: optional(z.coerce.number().int().min(1).max(120).default(15)),
  REFRESH_TOKEN_TTL_DAYS: optional(z.coerce.number().int().min(1).max(365).default(30)),
  // Phase 4: 32-byte AES-256-GCM key as 64 hex characters for sensitive fields at rest.
  // Required in production. In development/test an ephemeral key is generated if empty.
  FIELD_ENCRYPTION_KEY: optional(
    z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters (32 bytes)'),
  ).optional(),
  // Per-user SOS creation limit. Defaults to 5 per hour as in docs/SECURITY.md.
  SOS_CREATE_LIMIT_PER_HOUR: optional(z.coerce.number().int().min(1).max(1000).default(5)),
  // Phase 7 / Milestone D: optional external LLM provider. Empty means NOT_CONFIGURED.
  // Supported provider value: `openai-compatible` (requires LLM_BASE_URL, LLM_MODEL and a key).
  LLM_PROVIDER: optional(z.string().trim().min(1).max(60).optional()),
  LLM_BASE_URL: optional(z.string().trim().min(1).max(500).optional()),
  LLM_MODEL: optional(z.string().trim().min(1).max(120).optional()),
  LLM_PROVIDER_API_KEY: optional(z.string().trim().min(1).max(500).optional()),
  LLM_API_KEY: optional(z.string().trim().min(1).max(500).optional()),
  LLM_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(60000).default(15000)),
  AI_RATE_LIMIT_PER_HOUR: optional(z.coerce.number().int().min(1).max(1000).default(30)),
  AI_TOOL_TIMEOUT_MS: optional(z.coerce.number().int().min(500).max(30000).default(5000)),
  AI_CONTEXT_MESSAGES: optional(z.coerce.number().int().min(2).max(40).default(10)),
  // Milestone H: Document Intelligence. Local encrypted storage; upload limits and retention.
  DOCUMENT_STORAGE_DIR: optional(z.string().trim().min(1).max(500).default('./var/documents')),
  DOCUMENT_MAX_UPLOAD_BYTES: optional(z.coerce.number().int().min(1024).max(25 * 1024 * 1024).default(10 * 1024 * 1024)),
  DOCUMENT_RETENTION_DAYS: optional(z.coerce.number().int().min(1).max(3650).default(365)),
  DOCUMENT_SHARE_MAX_DAYS: optional(z.coerce.number().int().min(1).max(365).default(90)),
  // Optional external OCR provider. Empty means NOT_CONFIGURED; no paid provider is active by default.
  DOCUMENT_OCR_PROVIDER: optional(z.string().trim().min(1).max(60).optional()),
  DOCUMENT_OCR_BASE_URL: optional(z.string().trim().min(1).max(500).optional()),
  DOCUMENT_OCR_API_KEY: optional(z.string().trim().min(1).max(500).optional()),
  DOCUMENT_OCR_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(60000).default(15000)),
  // Milestone I: real-time network. Single-tenant deployment id scopes every channel name.
  TENANT_ID: optional(z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, 'must be 2-40 lowercase letters, digits or hyphens').default('pulse-connect')),
  REALTIME_ENABLED: optional(z.enum(['true', 'false']).default('true')).transform(value => value === 'true'),
  REALTIME_HEARTBEAT_MS: optional(z.coerce.number().int().min(5000).max(120000).default(30000)),
  REALTIME_TICKET_TTL_SECONDS: optional(z.coerce.number().int().min(5).max(120).default(30)),
  REALTIME_MAX_CONNECTIONS_PER_USER: optional(z.coerce.number().int().min(1).max(20).default(5)),
  REALTIME_STALE_AFTER_SECONDS: optional(z.coerce.number().int().min(10).max(3600).default(60)),
  // Optional Redis pub/sub fan-out. Empty means in-process delivery only.
  REALTIME_REDIS_CHANNEL: optional(z.string().trim().min(1).max(80).default('pulse:realtime:events')),
  // Milestone I: background job runner. Bounded retries; dead-letter after max attempts.
  BACKGROUND_JOBS_ENABLED: optional(z.enum(['true', 'false']).default('true')).transform(value => value === 'true'),
  BACKGROUND_JOBS_INTERVAL_MS: optional(z.coerce.number().int().min(1000).max(600000).default(15000)),
  BACKGROUND_JOB_MAX_ATTEMPTS: optional(z.coerce.number().int().min(1).max(10).default(3)),
  BACKGROUND_JOB_RETRY_BASE_MS: optional(z.coerce.number().int().min(1000).max(3600000).default(30000)),
  BACKGROUND_JOB_LOCK_TTL_MS: optional(z.coerce.number().int().min(30000).max(3600000).default(300000)),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  const issues = parsed.error.issues.map(issue => `${issue.path.join('.') || 'env'}: ${issue.message}`)
  throw new Error(`Invalid server environment:\n${issues.join('\n')}`)
}

export const env = parsed.data

// Guard rails: production mode must never run with demo defaults.
if (env.APP_MODE === 'production' && env.NODE_ENV !== 'production') {
  throw new Error('APP_MODE=production requires NODE_ENV=production')
}

if (env.NODE_ENV === 'production' && env.APP_MODE !== 'production') {
  throw new Error('NODE_ENV=production requires APP_MODE=production')
}

if (env.NODE_ENV === 'production' && (!env.JWT_ACCESS_SECRET || !env.JWT_REFRESH_SECRET)) {
  throw new Error(
    'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET are required in production (minimum 32 characters each).',
  )
}

if (env.NODE_ENV === 'production' && !env.FIELD_ENCRYPTION_KEY) {
  throw new Error('FIELD_ENCRYPTION_KEY is required in production (64 hex characters, 32 bytes).')
}

const ephemeralSecret = () => randomBytes(48).toString('base64url')
const ephemeralAccess = !env.JWT_ACCESS_SECRET
const ephemeralRefresh = !env.JWT_REFRESH_SECRET

if ((ephemeralAccess || ephemeralRefresh) && env.NODE_ENV !== 'test') {
  logger.warn(
    {},
    'JWT secrets are not set. Using ephemeral secrets for this process; sessions end on restart. Set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in server/.env.',
  )
}

export const authConfig = {
  accessSecret: env.JWT_ACCESS_SECRET ?? ephemeralSecret(),
  refreshSecret: env.JWT_REFRESH_SECRET ?? ephemeralSecret(),
  accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_MINUTES * 60,
  refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
  refreshTokenTtlMs: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
} as const

const ephemeralEncryptionKey = !env.FIELD_ENCRYPTION_KEY
if (ephemeralEncryptionKey && env.NODE_ENV !== 'test') {
  logger.warn(
    {},
    'FIELD_ENCRYPTION_KEY is not set. Using an ephemeral key for this process; encrypted fields cannot be read after restart.',
  )
}

// 32-byte key for AES-256-GCM field encryption (patient contact details).
export const fieldEncryptionKey: Buffer = env.FIELD_ENCRYPTION_KEY
  ? Buffer.from(env.FIELD_ENCRYPTION_KEY, 'hex')
  : randomBytes(32)
