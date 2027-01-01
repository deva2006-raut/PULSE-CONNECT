import { test as base, expect } from '@playwright/test'
import { roleStorageState, type E2eRole } from './config.ts'

// Refresh tokens rotate on every refresh. With one worker and shared role
// storage-state files, save the new cookie after each test so the next test
// with the same role starts with the current token instead of a revoked one.
type RoleSessionOptions = {
  roleSession?: E2eRole
}

export const test = base.extend<RoleSessionOptions>({
  roleSession: [undefined, { option: true }],
  persistRoleSession: [
    async ({ context, roleSession }, use) => {
      await use()
      if (roleSession) await context.storageState({ path: roleStorageState(roleSession) })
    },
    { auto: true },
  ],
})

export { expect }
