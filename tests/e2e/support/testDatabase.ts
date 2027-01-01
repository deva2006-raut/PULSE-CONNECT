import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const TEST_SCHEMA = 'pulse_connect_test'
const EXPECTED_DATABASE = 'pulse_connect'
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const SERVER_ENV_PATH = path.join(fileURLToPath(new URL('../../../server/', import.meta.url)), '.env')

function readDatabaseUrlFromServerEnv(): string | undefined {
  if (!existsSync(SERVER_ENV_PATH)) return undefined
  const contents = readFileSync(SERVER_ENV_PATH, 'utf8')
  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*DATABASE_URL\s*=\s*(.*?)\s*$/.exec(line)
    if (!match) continue
    let value = match[1] ?? ''
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (value) return value
  }
  return undefined
}

function parsePostgresUrl(value: string, label: string): URL {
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
 * Resolves the E2E target database. E2E tests only run on the local
 * `pulse_connect` database and the dedicated `pulse_connect_test` schema.
 * Public schemas, remote hosts, other databases and non-test environments are
 * rejected so the browser suite cannot read or wipe development data.
 *
 * Order: E2E_DATABASE_URL, TEST_DATABASE_URL, server/.env DATABASE_URL.
 * When the value comes from server/.env, the schema is switched to
 * `pulse_connect_test` automatically.
 */
export function resolveE2eDatabaseUrl(): string {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('E2E database access requires NODE_ENV=test.')
  }

  const explicit = process.env.E2E_DATABASE_URL || process.env.TEST_DATABASE_URL
  let target: URL

  if (explicit !== undefined && explicit !== '') {
    target = parsePostgresUrl(explicit.trim(), process.env.E2E_DATABASE_URL ? 'E2E_DATABASE_URL' : 'TEST_DATABASE_URL')
  } else {
    const base = readDatabaseUrlFromServerEnv()
    if (!base) {
      throw new Error('Set E2E_DATABASE_URL or TEST_DATABASE_URL, or provide DATABASE_URL in server/.env.')
    }
    target = parsePostgresUrl(base, 'DATABASE_URL')
    target.searchParams.set('schema', TEST_SCHEMA)
  }

  const host = target.hostname.toLowerCase()
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error('E2E tests must use a local PostgreSQL host (localhost, 127.0.0.1 or ::1).')
  }

  const database = decodeURIComponent(target.pathname.replace(/^\/+/, ''))
  if (database !== EXPECTED_DATABASE) {
    throw new Error(`E2E tests must use the "${EXPECTED_DATABASE}" database.`)
  }

  const schema = target.searchParams.get('schema')
  if (!schema || schema === 'public') {
    throw new Error(`E2E tests must select the dedicated "${TEST_SCHEMA}" schema, never public.`)
  }
  if (schema !== TEST_SCHEMA) {
    throw new Error(`E2E tests must use the "${TEST_SCHEMA}" schema.`)
  }

  return target.toString()
}
