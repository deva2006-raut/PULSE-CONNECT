import { test, expect } from './support/fixtures.ts'
import { roleStorageState } from './support/config.ts'
import { enterWorkspace, gotoNav } from './support/helpers.ts'

test.describe('loading and error states', () => {
  test.use({ storageState: roleStorageState('patient'), roleSession: 'patient' })

  test('shows a loading state while the directory request is pending', async ({ page }) => {
    await enterWorkspace(page)
    const pattern = '**/api/v1/hospitals?limit=50'

    await page.route(pattern, async route => {
      await new Promise(resolve => setTimeout(resolve, 900))
      await route.continue()
    })

    await gotoNav(page, 'Verified hospitals')
    await expect(page.getByRole('heading', { level: 1, name: 'Verified hospitals' })).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Loading hospitals' })).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Loading hospitals' })).toHaveCount(0, { timeout: 15_000 })

    await page.unroute(pattern)
  })

  test('shows an error state when the directory API fails', async ({ page }) => {
    await enterWorkspace(page)
    const pattern = '**/api/v1/hospitals?limit=50'

    await page.route(pattern, route =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'TEST_UNAVAILABLE', message: 'Synthetic directory failure.' },
          requestId: 'e2e-loading-error',
        }),
      }),
    )

    await gotoNav(page, 'Verified hospitals')
    await expect(page.getByRole('alert')).toContainText('Synthetic directory failure.')
    await expect(page.getByRole('status').filter({ hasText: 'Loading hospitals' })).toHaveCount(0)

    await page.unroute(pattern)
  })
})
