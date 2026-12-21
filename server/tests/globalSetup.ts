import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveTestDatabaseUrl } from './helpers/testDatabase.ts'

// Applies migrations to the dedicated test schema before the test files run.
// The development database is never touched by tests.
export default function setup() {
  const serverDir = fileURLToPath(new URL('..', import.meta.url))
  const prismaCli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url))
  const testDatabaseUrl = resolveTestDatabaseUrl()

  try {
    execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
      cwd: serverDir,
      env: { ...process.env, DATABASE_URL: testDatabaseUrl },
      stdio: 'pipe',
    })
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString() ?? ''
    throw new Error(
      `Could not prepare the test database. Is PostgreSQL running (docker compose up -d)?\n${stderr}`,
    )
  }
}
