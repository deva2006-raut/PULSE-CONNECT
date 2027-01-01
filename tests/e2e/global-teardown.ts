import { rmSync } from 'node:fs'
import { E2E_AUTH_DIR, E2E_DOCUMENT_STORAGE_DIR } from './support/config.ts'

export default function globalTeardown() {
  rmSync(E2E_DOCUMENT_STORAGE_DIR, { recursive: true, force: true })
  rmSync(E2E_AUTH_DIR, { recursive: true, force: true })
}
