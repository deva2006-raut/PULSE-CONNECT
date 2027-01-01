import { test, expect } from './support/fixtures.ts'
import { E2E_API_BASE, roleStorageState } from './support/config.ts'
import { enterWorkspace, getAccessToken } from './support/helpers.ts'

test.describe('protected views and RBAC', () => {
  test.use({ storageState: roleStorageState('donor'), roleSession: 'donor' })

  test('donor navigation hides privileged views and the API rejects admin access', async ({ page, playwright }) => {
    await enterWorkspace(page)
    const nav = page.locator('aside nav')

    await expect(nav.getByRole('button', { name: 'Donor profile', exact: true })).toBeVisible()
    await expect(nav.getByRole('button', { name: 'Admin console', exact: true })).toHaveCount(0)
    await expect(nav.getByRole('button', { name: '3D healthcare view', exact: true })).toHaveCount(0)
    await expect(nav.getByRole('button', { name: 'Command center', exact: true })).toHaveCount(0)
    await expect(nav.getByRole('button', { name: 'Predictive intelligence', exact: true })).toHaveCount(0)

    // Hiding navigation is not security: the API must reject the same request.
    const donorToken = await getAccessToken(page)
    const forbidden = await page.request.get(`${E2E_API_BASE}/admin/users?limit=5`, {
      headers: { Authorization: `Bearer ${donorToken}` },
    })
    expect(forbidden.status()).toBe(403)

    const anonymous = await playwright.request.newContext()
    try {
      const unauth = await anonymous.get(`${E2E_API_BASE}/admin/users?limit=5`)
      expect(unauth.status()).toBe(401)
    } finally {
      await anonymous.dispose()
    }
  })
})
