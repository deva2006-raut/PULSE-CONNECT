import { test, expect } from './support/fixtures.ts'
import {
  DEMO_BLOOD_BANK_NAME,
  DEMO_HOSPITAL_NAME,
  E2E_USERS,
  roleStorageState,
} from './support/config.ts'
import { enterWorkspace, gotoNav } from './support/helpers.ts'

test.describe('admin console', () => {
  test.use({ storageState: roleStorageState('admin'), roleSession: 'admin' })

  test('admin reviews facilities and lists users with roles', async ({ page }) => {
    await enterWorkspace(page)
    await gotoNav(page, 'Admin console')
    await expect(page.getByRole('heading', { level: 1, name: 'Admin console' })).toBeVisible()

    await expect(page.getByRole('tab', { name: /Facility verification/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /TrustGuard AI/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /Users & roles/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Facility verification queue' })).toBeVisible()

    // Default filter is PENDING; switch to all statuses to verify synthetic facilities appear.
    await page.getByLabel('Status').selectOption('')
    await expect(page.getByText(DEMO_HOSPITAL_NAME).first()).toBeVisible()
    await expect(page.getByText(DEMO_BLOOD_BANK_NAME).first()).toBeVisible()
    await expect(page.getByText('VERIFIED').first()).toBeVisible()

    await page.getByRole('tab', { name: /Users & roles/ }).click()
    await expect(page.getByRole('heading', { name: 'Users & roles' })).toBeVisible()
    await expect(page.getByText(E2E_USERS.admin.email).first()).toBeVisible()
    await expect(page.getByText(E2E_USERS.patient.email).first()).toBeVisible()
    await expect(page.getByText(E2E_USERS.donor.email).first()).toBeVisible()
    await expect(page.getByText('Your own account cannot be changed here.')).toBeVisible()
  })
})
