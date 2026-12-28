// Playwright E2E configuration for PULSE CONNECT Web.
// Install locally before running: npm install -D @playwright/test && npx playwright install chromium
// No browser binaries or paid services are bundled in the repository.

export default {
  testDir: './tests/e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:5173',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
}
