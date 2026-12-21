import 'dotenv/config'

const TEST_SCHEMA = 'pulse_connect_test'

/**
 * Integration tests run in a separate PostgreSQL schema (`pulse_connect_test`).
 * Set TEST_DATABASE_URL to override. Otherwise the schema is added to DATABASE_URL.
 * A URL without a schema, or with `public`, is rejected so tests cannot wipe dev data.
 */
export function resolveTestDatabaseUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL
  let target: string
  if (explicit) {
    target = explicit
  } else {
    const base = process.env.DATABASE_URL
    if (!base) {
      throw new Error('DATABASE_URL (or TEST_DATABASE_URL) must be set for integration tests.')
    }
    const url = new URL(base)
    url.searchParams.set('schema', TEST_SCHEMA)
    target = url.toString()
  }

  const schema = new URL(target).searchParams.get('schema')
  if (!schema || schema === 'public') {
    throw new Error('TEST_DATABASE_URL must select a dedicated non-public schema (for example ?schema=pulse_connect_test).')
  }
  return target
}

// Truncating these parent tables with CASCADE clears all 32 tables in the test schema.
const TABLES_CASCADE = [
  '"User"',
  '"Role"',
  '"Permission"',
  '"blood_components"',
  '"Hospital"',
  '"BloodBank"',
  '"AuditLog"',
  '"DonationCampaign"',
  '"Prediction"',
]

export async function resetTestDatabase(client: {
  $executeRawUnsafe: (query: string) => Promise<number>
}): Promise<void> {
  await client.$executeRawUnsafe(`TRUNCATE TABLE ${TABLES_CASCADE.join(', ')} RESTART IDENTITY CASCADE`)
}
