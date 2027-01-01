import { mkdirSync } from 'node:fs'
import { test as setup, expect } from '@playwright/test'
import {
  E2E_API_BASE,
  E2E_AUTH_DIR,
  E2E_PASSWORD,
  E2E_USERS,
  roleStorageState,
  type E2eRole,
} from './support/config.ts'

const ROLES = Object.keys(E2E_USERS) as E2eRole[]

setup('create synthetic role sessions', async ({ request }) => {
  mkdirSync(E2E_AUTH_DIR, { recursive: true })
  for (const role of ROLES) {
    const response = await request.post(`${E2E_API_BASE}/auth/login`, {
      data: { identifier: E2E_USERS[role].email, password: E2E_PASSWORD },
    })
    expect(response.ok(), `Synthetic login failed for ${role}`).toBeTruthy()
    await request.storageState({ path: roleStorageState(role) })
  }
})
