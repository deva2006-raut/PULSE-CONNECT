import 'dotenv/config'

const TEST_SCHEMA = 'pulse_connect_test'
const EXPECTED_DATABASE = 'pulse_connect'
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

function parseDatabaseUrl(value: string, label: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} is not a valid PostgreSQL URL.`)
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${label} must use the postgres or postgresql protocol.`)
  }
  return url
}

/**
 * Integration tests run in a separate PostgreSQL schema (`pulse_connect_test`)
 * on the local `pulse_connect` database. TEST_DATABASE_URL can override the
 * URL, but it must still select the local test database and schema.
 * Public schemas, remote hosts, other databases and non-test environments are
 * rejected so tests cannot wipe development or production data.
 *
 * Limitation: one shared test schema. The Vitest config runs files one at a
 * time, but two separate test processes running at the same time can truncate
 * each other's rows. Do not run two integration suites against the same schema.
 */
export function resolveTestDatabaseUrl(): string {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Integration database access requires NODE_ENV=test.')
  }

  const explicit = process.env.TEST_DATABASE_URL
  let target: URL
  if (explicit !== undefined && explicit !== '') {
    if (explicit.trim() === '') {
      throw new Error('TEST_DATABASE_URL is set but empty. Remove it or provide a valid local test URL.')
    }
    target = parseDatabaseUrl(explicit.trim(), 'TEST_DATABASE_URL')
  } else {
    const base = process.env.DATABASE_URL
    if (!base) {
      throw new Error('DATABASE_URL or TEST_DATABASE_URL must be set for integration tests.')
    }
    target = parseDatabaseUrl(base, 'DATABASE_URL')
    target.searchParams.set('schema', TEST_SCHEMA)
  }

  const host = target.hostname.toLowerCase()
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error('Integration tests must use a local PostgreSQL host (localhost, 127.0.0.1 or ::1).')
  }

  const database = decodeURIComponent(target.pathname.replace(/^\/+/, ''))
  if (database !== EXPECTED_DATABASE) {
    throw new Error(`Integration tests must use the "${EXPECTED_DATABASE}" database.`)
  }

  const schema = target.searchParams.get('schema')
  if (!schema || schema === 'public') {
    throw new Error(`Integration tests must select the dedicated "${TEST_SCHEMA}" schema, never public.`)
  }
  if (schema !== TEST_SCHEMA) {
    throw new Error(`Integration tests must use the "${TEST_SCHEMA}" schema.`)
  }

  return target.toString()
}

// TRUNCATE ... CASCADE clears every child table that references these parent
// tables. BackgroundJob has no foreign keys, so it must be listed explicitly.
// The statement targets only the verified test schema selected by the client.
const TABLES_TO_TRUNCATE = [
  '"BackgroundJob"',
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
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Resetting the test database requires NODE_ENV=test.')
  }
  await client.$executeRawUnsafe(`TRUNCATE TABLE ${TABLES_TO_TRUNCATE.join(', ')} RESTART IDENTITY CASCADE`)
}
