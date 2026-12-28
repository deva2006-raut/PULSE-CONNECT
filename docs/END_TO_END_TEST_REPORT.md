# PULSE CONNECT — End-to-End Test Report (Milestone K)

Date: 2026-12-28  
Branch: `development`

## Automated Results Executed in Milestone K

| Suite / Check | Result | Exact Counts / Notes |
| --- | --- | --- |
| Server unit tests (`vitest run --config vitest.unit.config.ts`) | **PASSED** | 19/19 test files, **266/266 tests passed**, 0 failed, 0 skipped (3.84 s) |
| Server TypeScript check (`tsc -p tsconfig.json --noEmit`) | **PASSED** | 0 errors |
| Server production build (`tsc -p tsconfig.json`) | **PASSED** | 0 errors |
| Web lint (`oxlint`) | **PASSED** | 0 errors, 78 pre-existing warnings (263 files) |
| Web production build (`tsc -b && vite build`) | **PASSED** | 1,868 modules transformed, built in 1.24 s |
| Mobile TypeScript check (`tsc --noEmit`) | **PASSED** | 0 errors |
| Android bundle export (`expo export --platform android`) | **PASSED** (from Milestone J baseline) | 1,352 modules, `.hbc` bundle 3.5 MB |
| Prisma schema validate & generate | **PASSED** (from Milestone J baseline) | Prisma Client 7.10.1 |
| Source secret scan | **PASSED** | 0 matches |

## New Milestone K Security & Hardening Tests
File: `server/tests/security.hardening.test.ts` (6 tests, all passing):
- Recursive sensitive-field redaction in `logger.ts` (`password`, `accessToken`, `refreshToken`, `authorization`, `cookie`, `ocrText`, `summaryText`).
- `isAdminActor` denies `users.manage`-only callers from bypassing facility isolation.
- `compareSimulations` rejects duplicate simulation IDs (`400`) and masks cross-tenant IDs as `404` (no existence oracle).
- `createCampaign` rejects specifying both hospital and blood bank organizers (`400`).
- `updateRegistrationStatus` blocks confirming `ATTENDED` on a `CANCELLED` campaign (`409`).
- Confirms all 26 registered PULSE AI tools are strictly `readOnly: true`.

## Blocked / Not Executed Tests
- **PostgreSQL integration tests** (`server/tests/integration/*`): **Blocked** — `psql` unavailable and Docker Desktop daemon not running (`npipe:////./pipe/docker_engine` not found).
- **Live browser E2E tests (Playwright)**: **Blocked** — no live PostgreSQL-backed API server available.
- **Android emulator / physical device runtime tests**: **Blocked** — Android SDK, `adb`, and emulator unavailable (`ANDROID_HOME` unset).
- **Live Redis multi-instance fan-out**: **Blocked** — Docker/Redis unavailable.
- **Live external provider tests** (LLM, OCR, push, SMS, email): **Not configured**.
