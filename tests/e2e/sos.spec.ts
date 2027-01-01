import { test, expect } from './support/fixtures.ts'
import { DEMO_HOSPITAL_NAME, roleStorageState } from './support/config.ts'
import { enterWorkspace, gotoNav } from './support/helpers.ts'

test.describe('SOS requests', () => {
  test.use({ storageState: roleStorageState('patient'), roleSession: 'patient' })

  test('patient creates and tracks a synthetic SOS request', async ({ page }) => {
    await enterWorkspace(page)
    await gotoNav(page, 'SOS & blood requests')
    await expect(page.getByRole('heading', { level: 1, name: 'SOS & blood requests' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Create SOS request' })).toBeVisible()

    await page.getByLabel('Blood group').selectOption('O_NEG')
    await page.getByLabel('Component').selectOption('WHOLE_BLOOD')
    await page.getByLabel('Priority').selectOption('URGENT')
    await page.getByLabel('Units required').fill('2')
    await page.getByLabel('Patient name').fill('[E2E] Synthetic SOS Patient')

    const hospitalSelect = page.getByLabel('Verified hospital (directory)')
    const hospitalValue = await hospitalSelect.locator('option', { hasText: DEMO_HOSPITAL_NAME }).getAttribute('value')
    expect(hospitalValue, 'Demo hospital should be available in the verified directory').toBeTruthy()
    await hospitalSelect.selectOption(hospitalValue as string)

    await page.getByLabel('State').fill('Maharashtra')
    await page.getByLabel('District').fill('Nagpur')
    await page.getByLabel('City (optional)').fill('Nagpur')
    await page.getByLabel('Search radius (km)').fill('25')

    await page.getByRole('button', { name: 'Create SOS request' }).click()

    const notice = page.getByText(/SOS created: /)
    await expect(notice).toBeVisible()
    const match = /SOS created: ([^\s(]+)/.exec((await notice.textContent()) ?? '')
    expect(match?.[1], 'SOS response should include a request code').toBeTruthy()
    const requestCode = match?.[1] as string

    const listItem = page.locator('.sos-item').filter({ hasText: requestCode }).first()
    await expect(listItem).toBeVisible()
    await listItem.click()

    await expect(page.getByRole('heading', { name: new RegExp(`${requestCode} ·`) })).toBeVisible()
    await expect(page.getByText('[E2E] Synthetic SOS Patient').first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Status history' })).toBeVisible()
    await expect(page.locator('.sos-timeline').first()).toBeVisible()
  })
})
