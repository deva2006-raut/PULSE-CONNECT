import { test, expect } from '@playwright/test'

test.describe('landing page', () => {
  test('shows the landing page and navigates to auth screens', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: /Find the Right Blood/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Find blood now' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Become a donor' })).toBeVisible()

    await page.getByRole('button', { name: 'How it works' }).click()
    await expect(page.locator('#how-it-works')).toBeInViewport()
    await page.getByRole('button', { name: 'Safety & privacy' }).click()
    await expect(page.locator('#safety')).toBeInViewport()
    await page.getByRole('button', { name: 'FAQ' }).click()
    await expect(page.locator('#faq')).toBeInViewport()

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Move blood where it is needed.' })).toBeVisible()

    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByLabel('Full name')).toBeVisible()

    await page.getByRole('button', { name: 'Back to home' }).click()
    await expect(page.getByRole('heading', { level: 1, name: /Find the Right Blood/ })).toBeVisible()
  })
})
