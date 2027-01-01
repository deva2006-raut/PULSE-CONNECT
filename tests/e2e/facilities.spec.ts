import { test, expect } from './support/fixtures.ts'
import { DEMO_BLOOD_BANK_NAME, DEMO_HOSPITAL_NAME, roleStorageState } from './support/config.ts'
import { enterWorkspace, gotoNav } from './support/helpers.ts'

test.describe('hospital staff console', () => {
  test.use({ storageState: roleStorageState('hospital'), roleSession: 'hospital' })

  test('hospital admin sees the linked hospital dashboard and incoming SOS section', async ({ page }) => {
    await enterWorkspace(page)
    await gotoNav(page, 'Hospitals & blood banks')
    await expect(page.getByRole('heading', { level: 1, name: 'Hospitals & blood banks' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Hospital registration & profile' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'My hospitals' })).toBeVisible()

    await expect(page.getByText('Registration number: DEMO-HOSP-0001')).toBeVisible()
    await expect(page.locator('select.org-select')).toContainText(DEMO_HOSPITAL_NAME)
    await expect(page.getByText('VERIFIED', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Profile, address and contact' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Incoming SOS requests' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Hospital staff' })).toBeVisible()
  })
})

test.describe('blood bank admin console', () => {
  test.use({ storageState: roleStorageState('bloodbank'), roleSession: 'bloodbank' })

  test('blood bank admin sees the linked blood bank, inventory and staff screens', async ({ page }) => {
    await enterWorkspace(page)
    await gotoNav(page, 'Hospitals & blood banks')
    await expect(page.getByRole('heading', { level: 1, name: 'Hospitals & blood banks' })).toBeVisible()

    await page.getByRole('button', { name: 'Blood banks & inventory', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Blood bank registration' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'My blood banks' })).toBeVisible()
    await expect(page.getByText('This is a seeded synthetic blood bank.')).toBeVisible()
    await expect(page.getByText('Blood bank').or(page.getByText(DEMO_BLOOD_BANK_NAME)).first()).toBeVisible()

    await expect(page.getByRole('heading', { name: 'Component-wise inventory' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Add stock / collection' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Active reservations' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Low-stock alerts' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Blood bank staff' })).toBeVisible()
    await expect(page.getByText('No inventory units yet. Add a synthetic test unit to start.')).toBeVisible()
  })
})
