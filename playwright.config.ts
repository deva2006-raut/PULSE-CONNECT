import { defineConfig, devices } from '@playwright/test'
import {
  E2E_API_BASE,
  E2E_API_URL,
  E2E_DOCUMENT_STORAGE_DIR,
  E2E_WEB_URL,
} from './tests/e2e/support/config.ts'
import { resolveE2eDatabaseUrl } from './tests/e2e/support/testDatabase.ts'

// The test runner and global setup always use the test environment.
// The web and API server processes get explicit env values below.
process.env.NODE_ENV = 'test'
const testDatabaseUrl = resolveE2eDatabaseUrl()

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: 'test-results',
  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',
  fullyParallel: false,
  // Files share one isolated test schema, so run one worker at a time.
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: E2E_WEB_URL,
    headless: true,
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'chromium',
      testIgnore: /auth\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
    },
  ],
  webServer: [
    {
      command: 'node server/node_modules/tsx/dist/cli.mjs server/src/server.ts',
      url: `${E2E_API_URL}/api/v1/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        APP_MODE: 'demo',
        HOST: '127.0.0.1',
        PORT: '4010',
        LOG_LEVEL: 'error',
        DATABASE_URL: testDatabaseUrl,
        TEST_DATABASE_URL: testDatabaseUrl,
        CORS_ORIGINS: E2E_WEB_URL,
        DOCUMENT_STORAGE_DIR: E2E_DOCUMENT_STORAGE_DIR,
        // Non-empty because env validation requires a URL. Realtime uses the
        // in-process hub if Redis is unavailable; background jobs stay off.
        REDIS_URL: 'redis://127.0.0.1:6399',
        REALTIME_ENABLED: 'true',
        BACKGROUND_JOBS_ENABLED: 'false',
        SOS_CREATE_LIMIT_PER_HOUR: '50',
      },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort',
      url: E2E_WEB_URL,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        VITE_API_BASE_URL: E2E_API_BASE,
      },
    },
  ],
})
