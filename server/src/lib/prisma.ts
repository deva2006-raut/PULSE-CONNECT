import { PrismaPg } from '@prisma/adapter-pg'
import { env } from '../config/env.ts'
import { PrismaClient } from '../generated/prisma/client.ts'

const SCHEMA_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/

/**
 * Splits the Prisma-only `schema` query parameter from a PostgreSQL URL.
 * `pg` does not understand `?schema=`, so the adapter gets the schema separately.
 */
export function parsePostgresUrl(databaseUrl: string): { connectionString: string; schema?: string } {
  const parsed = new URL(databaseUrl)
  const schema = parsed.searchParams.get('schema') ?? undefined
  parsed.searchParams.delete('schema')
  return { connectionString: parsed.toString(), schema }
}

export function createPrismaClient(databaseUrl: string): PrismaClient {
  const { connectionString, schema } = parsePostgresUrl(databaseUrl)
  if (schema !== undefined && !SCHEMA_NAME.test(schema)) {
    throw new Error(`Invalid PostgreSQL schema name: ${schema}`)
  }

  // `schema` makes Prisma qualify its queries. `search_path` makes raw SQL use the
  // same schema, so `$queryRaw` and `$executeRawUnsafe` never fall back to `public`.
  const adapter = new PrismaPg(
    {
      connectionString,
      max: 10,
      connectionTimeoutMillis: 2000,
      idleTimeoutMillis: 30_000,
      ...(schema ? { options: `-c search_path=${schema}` } : {}),
    },
    schema ? { schema } : undefined,
  )
  return new PrismaClient({ adapter })
}

// Shared client for the API process. It connects lazily on the first query.
export const prisma = createPrismaClient(env.DATABASE_URL)
