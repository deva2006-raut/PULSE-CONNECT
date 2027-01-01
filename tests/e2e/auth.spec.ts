import { test, expect } from './support/fixtures.ts'
import { roleStorageState } from './support/config.ts'
import { enterWorkspace, gotoNav, loginThroughUi } from './support/helpers.ts'

test.describe('authentication', () => {
  test('rejects invalid credentials without entering the workspace', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByLabel('Email or phone').fill('patient@demo.pulse-connect.example')
    await page.getByLabel('Password').fill('Wrong-Synthetic-Password-1')
    await page.getByRole('button', { name: /Sign in securely/ }).click()

    await expect(page.getByRole('alert')).toContainText('Invalid credentials.')
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: /Welcome/ })).toHaveCount(0)
  })

  test('signs in, signs out and clears the session', async ({ page }) => {
    await loginThroughUi(page, 'patient')
    await expect(page.getByRole('heading', { level: 1, name: /Welcome, .*Synthetic Patient/ })).toBeVisible()

    await gotoNav(page, 'Account & sessions')
    await expect(page.getByRole('heading', { name: 'Account & sessions' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Move blood where it is needed.' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: /Welcome/ })).toHaveCount(0)

    await page.reload()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open workspace' })).toHaveCount(0)
  })
})

test.describe('session restoration', () => {
  test.use({ storageState: roleStorageState('patient'), roleSession: 'patient' })

  test('restores the session from the refresh cookie after reload', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)

    await enterWorkspace(page)
    await expect(page.getByRole('heading', { level: 1, name: /Welcome, .*Synthetic Patient/ })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('button', { name: 'Open workspace' })).toBeVisible()
    await page.getByRole('button', { name: 'Open workspace' }).click()
    await expect(page.getByRole('heading', { level: 1, name: /Welcome, .*Synthetic Patient/ })).toBeVisible()
  })
})
