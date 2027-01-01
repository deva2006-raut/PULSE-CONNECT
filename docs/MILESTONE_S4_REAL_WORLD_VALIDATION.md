# PULSE CONNECT — Milestone S4: Real-World Infrastructure & End-to-End Validation

Date: 2027-01-01

Baseline branch: `feature/milestone-s4-real-world-validation`  
Baseline commit: `374a50eedf79e67f2f50e2b1b010d112bca52bbf` (`origin/development`)  
`origin/main`: `10474d90eae9517d5d384bc5528a4e14984a1e1d` (unchanged)

This milestone validated existing functionality against local infrastructure. No new features were added. No destructive database commands, seeds, migrations, resets or pushes to `development`/`main` were run.

## Infrastructure status

- Docker Desktop was started locally; Docker Engine server version `29.8.0`.
- `pulse-postgres` (PostgreSQL `17.12`) and `pulse-redis` are healthy.
- Ports `127.0.0.1:5432` and `127.0.0.1:6379` listen and respond.
- Database `pulse_connect` is reachable; Prisma schema validation passes; 6 migrations are applied and the schema is up to date.
- Redis `PING` returned `PONG`; the API subscribed to `pulse:realtime:events`.
- Test schema `pulse_connect_test` exists with 43 tables and was used only for integration and live validation.
- Unrelated containers and volumes were not modified.

## Database safety and consistency

- Public database counts before and after validation are identical: 43 tables, 6 migration rows, `Permission=22`, `Role=7`, `RolePermission=70`, `blood_components=5`, `User=10`, `Donor=3`, `Patient=5`, `Hospital=2`, `BloodBank=2`, `BloodRequest=5`, `AuditLog=117`, `Notification=6`, `BackgroundJob=0`.
- Schema objects: 149 indexes and 73 foreign-key constraints in `public`.
- Role permission counts match the reference seed: ADMIN 22, HOSPITAL_ADMIN 12, HOSPITAL_STAFF 11, BLOOD_BANK_ADMIN 9, BLOOD_BANK_STAFF 8, DONOR 4, PATIENT 4 (total 70).
- No demo seed mode was run. No pending migration was applied.
- Test schema changed as expected during validation; the public schema did not change.

## Live backend validation

A local API process was started against `pulse_connect_test` with real PostgreSQL, real Redis, realtime enabled and background jobs enabled. A temporary super-admin and synthetic donor/patient accounts were created in the test schema only. No public or production data was used.

Verified with real persistence and authorization:

- Health and readiness return 200 with database status `up`.
- Registration creates `PENDING_VERIFICATION` accounts; login is blocked until an admin activates the account.
- Login, HttpOnly refresh cookie, refresh rotation, session list, logout and refresh revocation after logout.
- Donor profile, consent grant, availability update, donation history and digital card.
- Patient SOS creation persists the request, writes timeline entries, enforces idempotency replay, hides the encrypted contact phone in responses, and allows the requester to cancel.
- RBAC and isolation: missing token 401; donor blocked from request list 403; donor and patient blocked from admin 403; unrelated patient gets 404 for another patient's SOS; invalid UUID gets 400.
- Directories, campaigns, notifications, documents, PULSE AI status, analytics overview, digital twin, resource router, command center, transfers, TrustGuard overview/rules/scan and admin user/facility/job listings return 200.
- `/network/availability` is correctly restricted to `transfers.manage` (patient 403, admin 200).
- `/analytics/blood-demand` returns a validation error without `hospitalId`/`bloodBankId` and accepts the required query shape (validation path verified; no hospital data exists in the reset test schema).
- Malicious document upload content is rejected with 415 `UNSUPPORTED_MEDIA_TYPE`; no file is stored.
- Audit logs increased in the test schema (6 → 45) with no public schema writes.

## Redis, realtime and background jobs

- Realtime status reported `LIVE` with Redis `CONNECTED`.
- WebSocket tickets are single-use; an invalid ticket was rejected.
- Admin connected to admin + user channels; donor and patient connected to only their own user channel.
- WebSocket ping/pong worked.
- Creating an SOS delivered `sos.created` to the admin and requesting patient in real time; the unrelated donor connection did not receive it.
- Redis-unavailable fallback: a second API process with an unreachable Redis port stayed healthy (`/health` 200) and reported realtime `LIVE` with Redis `DEGRADED`, using in-process delivery.
- Real background job runner processed due test-schema jobs to `SUCCEEDED`; 2 `BACKGROUND_JOB_SUCCEEDED` audit entries exist.
- Retry/backoff and dead-letter logic is covered by 9 DB-free `jobs.queue.test.ts` tests. A real failed-job retry cycle was not executed against PostgreSQL.
- Redis reconnection after an outage and multi-instance fan-out reliability were not runtime-tested. Do not assume multi-instance reliability from this validation.

## Web application validation

The web app was run on `127.0.0.1:5173` against the local API on port `4010`. An actual headless Chromium session through Playwright Core was used (the repository's existing Playwright spec is a checklist skeleton; `@playwright/test` is not installed and no executable Playwright test exists in the repository).

Verified in the browser:

- Landing page, sign-in screen and invalid-login error state.
- Admin login opens the workspace; realtime status shows connected.
- All 15 admin navigation views loaded without failed network requests or uncaught page errors: Overview, SOS & blood requests, Hospitals & blood banks, Verified hospitals, Admin console, Predictive intelligence, Digital twin, Resource router, Donation campaigns, Command center, 3D healthcare view, Documents, Notifications, PULSE AI and Account & sessions.
- Session restores after reload through the refresh cookie, and the overview opens from the restored session.
- Logout returns to the sign-in screen.
- Mobile 390 px layout was checked on all 15 views after the CSS fix: no horizontal overflow. The mobile sidebar opens and closes as expected.
- The only console/network error observed is the expected `401` from the first anonymous `POST /auth/refresh` session probe on page load.

## Android validation

Verified:

- Mobile TypeScript typecheck passed.
- Expo Doctor passed 20/20 checks.
- Expo configuration is valid (`app.json` parsed by Expo).
- Android export passed and produced a 3.5 MB Hermes bundle.

Blocked:

- No Android SDK, `adb`, emulator or physical device is available. Runtime device/emulator validation (navigation, auth/refresh on device, voice assistant, secure token storage behavior, network-error UX) was not performed. Do not claim device testing.

## PULSE AI and providers

Configured provider status (values were inspected for presence only; no keys were printed):

- LLM: `NOT_CONFIGURED` (no provider/key set). Live PULSE AI status reported `NOT_CONFIGURED` and `configured=false`; replies use deterministic rules and live backend data.
- OCR: `NOT_CONFIGURED`; document status reported OCR unavailable and rule-based extractive summaries.
- Server STT/TTS: `NOT_CONFIGURED`; voice uses platform speech only, no audio upload/storage.
- Push (FCM), email (SMTP), SMS and maps: not configured. No external provider keys are active in the local environment.
- AI safety: prompt-injection/secret request was refused; AI provider calls are not made. Existing safety tests passed and PULSE AI remains read-only, permission-gated and non-diagnostic.

## Security findings

No Critical, High or Medium security issue was found.

Verified controls:

- Helmet security headers present (`x-content-type-options`, `x-frame-options`, CSP, HSTS, referrer policy).
- CORS allowlist rejects unknown origins without an `Access-Control-Allow-Origin` header.
- Authentication, refresh cookie settings, role/permission enforcement, cross-patient/facility isolation, input validation and audit logging are covered by real-PostgreSQL integration tests and live checks.
- No unsafe raw SQL is used in application code; the only raw query is parameterized `SELECT 1` in the health check. Prisma provides parameterized queries elsewhere.
- Upload validation rejects malicious content; document access is private and encrypted and consent-gated by existing tests.
- Rate limiting: auth integration test passed and the local auth limiter blocked logins after repeated attempts; the limiter resets on process restart.

Low findings:

1. Fixed: mobile topbar horizontal overflow at 390 px (`scrollWidth` 407 vs 390) caused by the topbar breadcrumbs, realtime status pill and action buttons. Fix in `src/layout/live.css` constrains crumbs and hides the status pill below 560 px. Verified all 15 views at 390 px have `scrollWidth=390`. No committed automated browser regression test was added because the project intentionally has no Playwright test dependency; verification was done with the live headless Chromium check above.
2. Open (accepted): an anonymous page load calls `POST /auth/refresh` and receives 401, which Chromium logs as a console error. This is the expected unauthenticated session probe and does not expose data; it was left unchanged to preserve the auth contract.
3. Open (low): a rejected CORS origin returns HTTP 500 from the generic error handler instead of 403. The request is still blocked without CORS headers; no bypass was found.
4. Open (performance note): the Vite build warns that the `CommandCenter3DLive` chunk is 603.18 kB minified (151.48 kB gzip). The chunk is lazy-loaded already; further splitting was not part of S4.

## Performance measurements (actual, local loopback)

- `GET /health`: 20 requests; min 3.3 ms, average 4.1 ms, p95 7.2 ms, max 7.2 ms.
- `GET /admin/users?limit=5`: 10 requests; min 14.2 ms, average 19.9 ms, p95 26.6 ms.
- `GET /analytics/overview`: 10 requests; min 16.2 ms, average 24.5 ms, p95 38.6 ms.
- `GET /requests`: 10 requests; min 11.1 ms, average 12.2 ms, p95 14.5 ms.
- Production web build: main JS 325.98 kB minified (91.38 kB gzip); 3D chunk 603.18 kB (151.48 kB gzip); CSS 85.69 kB (17.51 kB gzip).
- Android export bundle: 3.5 MB Hermes bytecode.

These are local single-process measurements, not production load benchmarks.

## Regression test results

- Server typecheck: passed (exit 0).
- Prisma validate: passed (schema valid; 6 migrations; database up to date).
- DB-free unit tests: 20 files, 271 tests passed.
- Full server test run (sequential; includes PostgreSQL integration on `pulse_connect_test`): 31 files, 388 tests passed.
- Backend build: passed (exit 0).
- Web lint: 0 errors, 80 warnings.
- Web build: passed (exit 0).
- Mobile typecheck: passed.
- Expo Doctor: 20/20 checks passed.
- Android export: passed.
- Existing Playwright test: not executable as a test suite (configuration and checklist skeleton only); actual browser validation was run separately with headless Chromium.

No tests were weakened or removed.

## Remaining limitations and production readiness

- Production deployment is not validated. Local development uses HTTP, ephemeral or local secrets, and demo/dev credentials; production requires real secret values and HTTPS.
- External providers (LLM, OCR, push, email, SMS, maps) are not configured and not tested against real vendor services. All graceful fallback paths are verified.
- Android device/emulator runtime validation is blocked by missing Android SDK/device.
- Redis outage recovery/reconnection and multi-instance realtime fan-out are not runtime-verified.
- Real background job failure/retry/dead-letter against PostgreSQL is not runtime-verified (covered by DB-free unit tests).
- No staging environment, load testing, penetration testing or backup/restore drill was run in S4.
- The repository's Playwright suite remains a skeleton; a real E2E suite should be added before relying on browser regression automation in CI.
