import { test, expect } from './support/fixtures.ts'
import { roleStorageState } from './support/config.ts'
import { enterWorkspace, gotoNav } from './support/helpers.ts'

test.describe('donor workflows', () => {
  test.use({ storageState: roleStorageState('donor'), roleSession: 'donor' })

  test('donor manages availability and consent and opens offered matches', async ({ page }) => {
    await enterWorkspace(page)
    await gotoNav(page, 'Donor profile')
    await expect(page.getByRole('heading', { level: 1, name: 'Your donor profile' })).toBeVisible()
    await expect(page.getByText(/ready for matching/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Donor coordination card' })).toBeVisible()

    await page.getByRole('button', { name: 'UNAVAILABLE', exact: true }).click()
    await expect(page.getByText('Availability updated to UNAVAILABLE.')).toBeVisible()

    page.once('dialog', dialog => void dialog.accept())
    await page.getByRole('button', { name: 'AVAILABLE', exact: true }).click()
    await expect(page.getByText('Availability updated to AVAILABLE.')).toBeVisible()

    const notificationConsent = page.locator('.consent-row').filter({ hasText: 'NOTIFICATIONS' })
    await expect(notificationConsent).toContainText('Not granted')
    await notificationConsent.getByRole('button', { name: 'Grant', exact: true }).click()
    await expect(page.getByText('NOTIFICATIONS consent granted.')).toBeVisible()
    await expect(notificationConsent).toContainText('Granted')

    page.once('dialog', dialog => void dialog.accept())
    await notificationConsent.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect(page.getByText('NOTIFICATIONS consent revoked.')).toBeVisible()
    await expect(notificationConsent).toContainText('Not granted')

    await page.getByRole('button', { name: 'Offered matches', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'SOS & blood requests' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'My donor matches' })).toBeVisible()
  })
})
