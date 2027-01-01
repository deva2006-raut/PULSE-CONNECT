import { test, expect } from './support/fixtures.ts'
import { roleStorageState } from './support/config.ts'
import { enterWorkspace, expectNoHorizontalOverflow } from './support/helpers.ts'

test.describe('mobile responsive layout', () => {
  test.use({
    storageState: roleStorageState('patient'),
    roleSession: 'patient',
    viewport: { width: 390, height: 844 },
  })

  test('landing and key workspace views fit a 390px mobile viewport', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: /Find the Right Blood/ })).toBeVisible()
    await expectNoHorizontalOverflow(page)

    await enterWorkspace(page)
    await expectNoHorizontalOverflow(page)
    await expect(page.locator('.topbar .data-pill')).toBeHidden()

    const views = [
      { nav: 'SOS & blood requests', heading: 'SOS & blood requests' },
      { nav: 'Documents', heading: 'Secure medical documents' },
      { nav: 'Hospitals & blood banks', heading: 'Hospitals & blood banks' },
      { nav: 'Account & sessions', heading: 'Account & sessions' },
    ]

    for (const view of views) {
      await page.getByRole('button', { name: 'Open navigation menu' }).click()
      await expect(page.locator('aside.sidebar')).toHaveClass(/sidebar-open/)
      await page.locator('aside nav').getByRole('button', { name: view.nav, exact: true }).click()
      await expect(page.getByRole('heading', { name: view.heading }).first()).toBeVisible()
      await expect(page.locator('aside.sidebar')).not.toHaveClass(/sidebar-open/)
      await expectNoHorizontalOverflow(page)
    }
  })
})
