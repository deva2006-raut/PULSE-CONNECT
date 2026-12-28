import { defineConfig } from 'vitest/config'

// DB-free unit tests (assistant, rate-limit helpers, pure rules). No globalSetup and no PostgreSQL needed.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tests/assistant.*.test.ts',
      'tests/trustguard.*.test.ts',
      'tests/analytics.*.test.ts',
      'tests/documents.*.test.ts',
      'tests/realtime.*.test.ts',
      'tests/notifications.*.test.ts',
      'tests/jobs.*.test.ts',
      'tests/ecosystem.*.test.ts',
      'tests/security.*.test.ts',
    ],
    env: {
      NODE_ENV: 'test',
      APP_MODE: 'demo',
    },
    testTimeout: 15_000,
  },
})
