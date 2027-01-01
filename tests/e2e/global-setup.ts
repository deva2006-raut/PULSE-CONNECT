import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { E2E_DOCUMENT_STORAGE_DIR } from './support/config.ts'
import { resolveE2eDatabaseUrl } from './support/testDatabase.ts'

const SERVER_DIR = fileURLToPath(new URL('../../server/', import.meta.url))
const PRISMA_CLI = path.join(SERVER_DIR, 'node_modules', 'prisma', 'build', 'index.js')
const TSX_CLI = path.join(SERVER_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const SEED_SCRIPT = fileURLToPath(new URL('./support/seedE2eData.ts', import.meta.url))

function redact(text: string, databaseUrl: string): string {
  const parsed = new URL(databaseUrl)
  const password = decodeURIComponent(parsed.password)
  let safe = text
  if (password) safe = safe.replaceAll(password, '***')
  safe = safe.replace(/postgres(?:ql)?:\/\/[^\s"']+/g, 'postgresql://***')
  return safe
}

function runNodeScript(script: string, args: string[], env: NodeJS.ProcessEnv, label: string, databaseUrl: string) {
  try {
    execFileSync(process.execPath, [script, ...args], {
      cwd: SERVER_DIR,
      env,
      stdio: 'pipe',
    })
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString() ?? ''
    throw new Error(`${label} failed. Is local PostgreSQL running for pulse_connect?\n${redact(stderr, databaseUrl)}`)
  }
}

export default function globalSetup() {
  process.env.NODE_ENV = 'test'
  const testDatabaseUrl = resolveE2eDatabaseUrl()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    APP_MODE: 'demo',
    DATABASE_URL: testDatabaseUrl,
    TEST_DATABASE_URL: testDatabaseUrl,
  }

  runNodeScript(PRISMA_CLI, ['migrate', 'deploy'], env, 'Test-schema migration', testDatabaseUrl)

  rmSync(E2E_DOCUMENT_STORAGE_DIR, { recursive: true, force: true })
  runNodeScript(TSX_CLI, [SEED_SCRIPT], env, 'Synthetic E2E fixture setup', testDatabaseUrl)
}
