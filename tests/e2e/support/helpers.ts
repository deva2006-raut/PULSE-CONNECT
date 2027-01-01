import { expect, type Page } from '@playwright/test'
import { E2E_API_BASE, E2E_USERS, E2E_PASSWORD, type E2eRole } from './config.ts'

export async function enterWorkspace(page: Page): Promise<void> {
  await page.goto('/')
  const open = page.getByRole('button', { name: 'Open workspace' })
  await expect(open).toBeVisible()
  await open.click()
  await expect(page.getByRole('heading', { level: 1, name: /Welcome/ })).toBeVisible()
}

export async function loginThroughUi(page: Page, role: E2eRole = 'patient'): Promise<void> {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Move blood where it is needed.' })).toBeVisible()
  await page.getByLabel('Email or phone').fill(E2E_USERS[role].email)
  await page.getByLabel('Password').fill(E2E_PASSWORD)
  await page.getByRole('button', { name: /Sign in securely/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Welcome/ })).toBeVisible()
}

export async function gotoNav(page: Page, label: string): Promise<void> {
  await page.locator('aside nav').getByRole('button', { name: label, exact: true }).click()
}

export async function getAccessToken(page: Page): Promise<string> {
  const response = await page.request.post(`${E2E_API_BASE}/auth/refresh`)
  expect(response.ok(), 'Expected an active synthetic session cookie').toBeTruthy()
  const body = (await response.json()) as { accessToken?: string }
  expect(body.accessToken).toBeTruthy()
  return body.accessToken as string
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(sizes.scrollWidth, 'Page should not overflow horizontally').toBeLessThanOrEqual(sizes.clientWidth + 1)
}
