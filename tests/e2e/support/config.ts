import { fileURLToPath } from 'node:url'
import os from 'node:os'
import path from 'node:path'

export const E2E_WEB_URL = 'http://127.0.0.1:4173'
export const E2E_API_URL = 'http://127.0.0.1:4010'
export const E2E_API_BASE = `${E2E_API_URL}/api/v1`

// Kept outside the project folder and removed by global teardown.
export const E2E_DOCUMENT_STORAGE_DIR = path.join(os.tmpdir(), 'pulse-connect-e2e-documents')

export const E2E_AUTH_DIR = fileURLToPath(new URL('../.auth/', import.meta.url))

export type E2eRole = 'admin' | 'patient' | 'donor' | 'hospital' | 'bloodbank'

export const E2E_PASSWORD = 'Synthetic-E2E-Password-2026'

// Every account uses the reserved .example domain and synthetic data only.
// Demo accounts come from the demo seed; the hospital and blood bank admins
// are created by tests/e2e/support/seedE2eData.ts.
export const E2E_USERS: Record<E2eRole, { email: string; fullName: string }> = {
  admin: { email: 'admin@demo.pulse-connect.example', fullName: '[DEMO] Platform Admin' },
  patient: { email: 'patient@demo.pulse-connect.example', fullName: '[DEMO] Synthetic Patient' },
  donor: { email: 'donor1@demo.pulse-connect.example', fullName: '[DEMO] Synthetic Donor One' },
  hospital: { email: 'e2e.hospital@demo.pulse-connect.example', fullName: '[E2E] Synthetic Hospital Admin' },
  bloodbank: { email: 'e2e.bloodbank@demo.pulse-connect.example', fullName: '[E2E] Synthetic Blood Bank Admin' },
}

export const DEMO_HOSPITAL_NAME = '[DEMO] Nagpur Central Hospital'
export const DEMO_BLOOD_BANK_NAME = '[DEMO] Nagpur Central Blood Bank'
export const DEMO_HOSPITAL_REGISTRATION = 'DEMO-HOSP-0001'
export const DEMO_BLOOD_BANK_LICENSE = 'DEMO-BB-0001'

export function roleStorageState(role: E2eRole): string {
  return path.join(E2E_AUTH_DIR, `${role}.json`)
}
