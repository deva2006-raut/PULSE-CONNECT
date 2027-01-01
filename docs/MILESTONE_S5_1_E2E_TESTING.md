# PULSE CONNECT — Milestone S5.1 Executable Browser E2E Testing

Date: 2027-01-01

## What the suite covers

Playwright runs real Chromium tests against the Vite web app and the live Express API:

- Landing page and navigation to sign-in and registration.
- Valid login, invalid login, logout and session restoration from the refresh cookie.
- Protected views and RBAC: hidden privileged navigation and API 401/403 checks.
- SOS creation with synthetic data and tracking through request detail and status history.
- Donor profile, availability, consent grant/revoke and offered matches.
- Hospital admin and blood bank admin console screens.
- Document ownership and access restrictions for another role and anonymous callers.
- Admin console facility verification queue and users/roles list.
- Mobile 390px responsive layouts and navigation.
- Loading and API error states using controlled browser route responses.

All names, emails and records are synthetic. Emails use the reserved `.example` domain. No real patient data is used.

## Safety and database isolation

- The suite never points at the public schema. `tests/e2e/support/testDatabase.ts` accepts only a local host, database `pulse_connect`, and schema `pulse_connect_test`.
- URL resolution order: `E2E_DATABASE_URL`, then `TEST_DATABASE_URL`, then `DATABASE_URL` from `server/.env` with the schema changed to `pulse_connect_test`.
- Global setup runs `prisma migrate deploy` against that test schema only, resets the test schema, seeds synthetic demo data and sets synthetic test passwords.
- Tests start their own API on `127.0.0.1:4010` and web app on `127.0.0.1:4173`. They do not use an existing public API or public database.
- Redis is not required. Realtime uses the API's in-process fallback and background jobs are disabled for the test run. The API uses a non-production Redis address on an unused local port. Document files go to a temporary folder and are removed after the run.
- Local role session files are written to ignored `tests/e2e/.auth/` and removed after the run.
- Never run this suite against production or staging. Never set `E2E_DATABASE_URL` to a remote host or public schema.

## Local execution

Prerequisites:

1. Node.js 22 or newer.
2. Local PostgreSQL running with the project database. For example, start only PostgreSQL from the compose file.
3. Install dependencies and the Chromium browser once:

```bash
npm install
npx playwright install chromium
```

Run the suite from the repository root:

```bash
npm run e2e
```

Other commands:

```bash
npm run e2e:headed   # watch the browser locally
npm run e2e:report   # open the HTML report from the last run
```

The test runner starts and stops the API and web servers automatically. The default first-time PostgreSQL setup uses `server/.env` `DATABASE_URL`; only the `pulse_connect_test` schema is migrated, reset and seeded.

Optional overrides:

- `E2E_DATABASE_URL` or `TEST_DATABASE_URL`: full local test URL. It must use loopback, `pulse_connect`, and schema `pulse_connect_test`.
- `CI`: set automatically in GitHub Actions.

## Failure artifacts

Playwright captures:

- A screenshot on failure.
- A trace for failed tests, retained in `test-results/`.
- An HTML report in `playwright-report/`.

Open the report with `npm run e2e:report`.

## Continuous integration

`.github/workflows/ci.yml` has a dedicated `e2e` job with a local PostgreSQL service. CI installs root and server dependencies, generates the Prisma client, installs Chromium with system dependencies, and runs `npm run e2e`. On failure, the workflow uploads `playwright-report` and `test-results` as artifacts.

## Limitations

- Browser tests cover Chromium only.
- Mobile tests use a mobile viewport in Chromium, not a physical Android device.
- Redis reconnection, multi-instance realtime and real background job failure cycles are not part of this S5.1 browser suite.
- External providers remain unconfigured and are not tested.
- No production deployment or public database is used or validated by this suite.
