/**
 * PULSE CONNECT — End-to-End Browser Smoke Specification (Milestone Q).
 *
 * Requires:
 *  - PostgreSQL + Redis running (`docker compose up -d`)
 *  - API running on http://127.0.0.1:4000
 *  - Web running on http://127.0.0.1:5173
 *  - `@playwright/test` and browser binaries installed locally
 *
 * Uses synthetic test accounts only. Never point at production or real patient data.
 */

// NOTE: Intentionally uses a documented skeleton so `tsc` stays green without
// requiring `@playwright/test` to be installed in CI/offline environments.
export const E2E_SCENARIO_CHECKLIST = [
  'app-startup-and-landing',
  'auth-login-and-logout',
  'role-based-navigation',
  'sos-create-and-detail',
  'donor-profile-and-privacy',
  'hospital-and-blood-bank-console',
  'inventory-and-transfers',
  'document-intelligence-upload-and-consent',
  'community-campaigns-consent-and-withdrawal',
  'digital-twin-simulated-label',
  'resource-router-advisory-label',
  'command-center-no-pii',
  '3d-healthcare-network-webgl-and-fallback',
  '3d-hospital-campus-floor-selection',
] as const
