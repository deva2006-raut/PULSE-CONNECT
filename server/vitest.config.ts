import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/globalSetup.ts'],
    // Integration test files share one test schema. Run files one at a time so
    // one file's reset cannot truncate tables under another file. This does not
    // protect against a separate Vitest process using the same test schema;
    // never run two integration suites against it at the same time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      APP_MODE: 'demo',
    },
  },
})
