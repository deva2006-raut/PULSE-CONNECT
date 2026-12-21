import 'dotenv/config'
import { z } from 'zod'

// Empty environment variables (for example PORT= in a shell) fall back to defaults.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(value => (value === '' || value === undefined ? undefined : value), schema)

const postgresUrl = z
  .string()
  .min(1, 'must not be empty')
  .regex(/^postgres(ql)?:\/\//, 'must start with postgresql:// or postgres://')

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
