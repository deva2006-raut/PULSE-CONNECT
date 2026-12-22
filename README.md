# 🩸 Pulse Connect

**PULSE CONNECT** is an AI-powered healthcare emergency and blood resource intelligence
ecosystem. Tagline: **One Network. Every Lifesaving Connection.**

It connects patients, attendants, hospitals, blood banks and verified donors through
smart matching, multilingual assistance and location-based search across India.

> Coordination support only. PULSE CONNECT never replaces hospitals, blood banks,
> emergency services or medical advice. Qualified professionals confirm compatibility,
> donor eligibility and every transfusion decision.

## Repository layout

| Path | What it is | Status |
| --- | --- | --- |
| `src/`, `public/`, `index.html`, `vite.config.ts` | React 19 + TypeScript + Vite web app | Existing demo UI (in-memory data, demo mode) |
| `server/` | Node.js + Express 5 + TypeScript + Prisma 7 API | Phase 5: JWT auth, RBAC, SOS requests, donor matching, hospitals, blood banks, inventory, transfers, network availability |
| `docs/` | Audit, architecture, database, API, security, 9-phase roadmap, costs | Phase 5 (OpenAPI JSON in `docs/openapi.json`) |
| `docker-compose.yml` | Local PostgreSQL 17 + Redis 7 for development | Phase 1 |
| `.github/workflows/ci.yml` | CI: web lint/build, API migrate, schema/typecheck/tests, OpenAPI diff check | Phase 2 |
| `ai-service/`, `mobile/` | FastAPI AI service, Expo Android app | Planned (Phases 6–7) |

Development branch: `development`. `main` holds the original demo UI.
Phase 1 audit with the full findings: [`docs/AUDIT.md`](docs/AUDIT.md).
Database setup, migrations and seed: [`docs/DATABASE.md`](docs/DATABASE.md).
API reference and live docs: [`docs/API.md`](docs/API.md).
Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md). Costs: [`docs/COSTS.md`](docs/COSTS.md).

## Tech stack

| Layer | Technology |
| --- | --- |
| Web | React 19, TypeScript, Vite |
| API | Node.js 22+, Express 5, TypeScript, Zod, Prisma 7 |
| Database | PostgreSQL 17 |
| Queue / cache | Redis 7 + BullMQ (planned; no jobs yet) |
| Realtime | Socket.IO (planned) |
| AI | Python FastAPI (Phase 7) |
| Android | React Native + Expo (Phase 6) |
| Tests | Vitest + Supertest (API), Vitest + Playwright (web, Phase 9) |

## Run the web app

Prerequisites: Node.js 22+, npm.

```shell
npm install
npm run dev       # http://localhost:5173
npm run build
npm run lint
```

## Run the API

Prerequisites: Node.js 22+, npm, Docker Desktop (PostgreSQL 17 for local use).

```shell
docker compose up -d          # from the repository root: PostgreSQL 17 + Redis 7
cd server
npm install
cp .env.example .env          # local values only; never commit .env
npm run prisma:generate
npm run prisma:migrate:deploy # apply migrations
npm run db:seed               # reference data + synthetic demo data (APP_MODE=demo)
npm run typecheck
npm test
npm run dev                   # http://127.0.0.1:4000/api/v1/health
```

Endpoints (live now):

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/health` | Liveness plus real database status. Always 200; `status` is `ok` or `degraded`. |
| `GET /api/v1/health/ready` | Readiness. 200 when the database answers, 503 when it does not. |
| `GET /api/v1/docs` | OpenAPI 3.1 document. |
| `POST /api/v1/auth/register` | Register a donor or patient account (status `PENDING_VERIFICATION`). |
| `POST /api/v1/auth/login` | Email or phone + password. Returns a 15-minute access token and a refresh cookie. |
| `POST /api/v1/auth/refresh` | Rotate the refresh token. Reuse revokes the session family. |
| `POST /api/v1/auth/logout` | Revoke the current session and clear the cookie. |
| `GET /api/v1/auth/me` | Current user, roles and permissions. |
| `GET/DELETE /api/v1/auth/sessions` | List or revoke all sessions. |
| `DELETE /api/v1/auth/sessions/:id` | Revoke one session. |
| `GET/PATCH /api/v1/users/me` | Read or update own profile (full name). |
| `GET /api/v1/admin/users` | List users (requires `users.manage`). |
| `PATCH /api/v1/admin/users/:id/status` | Activate, suspend or deactivate an account. |
| `PATCH /api/v1/admin/users/:id/roles` | Replace account roles. |
| `POST /api/v1/admin/hospitals/:id/staff` | Link an account as active hospital staff (requires `hospital_staff.manage`). |
| `GET /api/v1/hospitals` | Verified hospital directory (minimal fields, Bearer token required). |
| `POST /api/v1/requests` | Create an SOS request (`Idempotency-Key` required, rate limited, duplicate check, encrypted contact phone). |
| `GET /api/v1/requests` | Role-scoped request list. |
| `GET /api/v1/requests/:id` | Request detail with matches (anon donor labels, coarse distance band) and timeline. |
| `GET /api/v1/requests/:id/timeline` | Status history. |
| `GET /api/v1/requests/:id/matches` | Donor candidate summaries (no donor identity or exact location). |
| `POST /api/v1/requests/:id/verify` | Hospital staff verify a pending request (`requests.verify`). |
| `POST /api/v1/requests/:id/matching` | Start matching, wave 1 + queued backups (`requests.coordinate`). |
| `POST /api/v1/requests/:id/escalate` | Activate queued backup candidates (`requests.coordinate`). |
| `POST /api/v1/requests/:id/confirm` | Confirm coordination in progress. |
| `POST /api/v1/requests/:id/fulfill` | Record units fulfilled by hospital staff. |
| `POST /api/v1/requests/:id/cancel` | Cancel by requester, hospital staff or admin. |
| `POST /api/v1/requests/:id/expire` | Expire an open request (hospital staff or admin). |
| `GET /api/v1/matches` | Matches offered to the caller's own donor profile (no patient identity). |
| `POST /api/v1/matches/:id/accept` | Donor accepts an open match. |
| `POST /api/v1/matches/:id/decline` | Donor declines; triggers backup wave when wave 1 is exhausted. |
| `POST /api/v1/hospitals/register`, `GET /api/v1/hospitals/mine`, `GET/PATCH /api/v1/hospitals/:id` | Hospital registration (PENDING), owned list, profile/address/contact management. |
| `GET /api/v1/hospitals/:id/dashboard`, `GET /api/v1/hospitals/:id/requests` | Hospital dashboard and incoming SOS requests for authorized staff. |
| `GET/POST /api/v1/hospitals/:id/staff`, `PATCH /api/v1/hospitals/:id/staff/:staffId` | Hospital staff list, linking, role and active state. |
| `POST /api/v1/blood-banks/register`, `GET /api/v1/blood-banks/mine`, `GET/PATCH /api/v1/blood-banks/:id` | Blood bank registration, owned list, profile management. |
| `GET /api/v1/blood-banks/:id/dashboard`, `GET/POST/PATCH /api/v1/blood-banks/:id/staff...` | Blood bank dashboard and staff management. |
| `GET/POST /api/v1/blood-banks/:bankId/inventory`, `GET .../summary`, `GET .../alerts`, `POST .../expire` | Component-wise inventory, filters, summary, low-stock/near-expiry alerts, expiry sweep. |
| `GET .../inventory/reservations`, `POST .../reservations/:id/release` or `/fulfill`, `GET .../units/:unitId`, `POST .../units/:unitId/screening`, `/quarantine`, `/discard`, `/adjust`, `/reserve` | Reservations and audited stock transitions with atomic validation. |
| `POST/GET /api/v1/transfers`, `GET /api/v1/transfers/:id`, `GET /api/v1/transfers/:id/history` | Create/list transfers, read details, read transfer audit history. |
| `POST /api/v1/transfers/:id/approve`, `/reject`, `/dispatch`, `/receive`, `/cancel` | Transfer workflow actions with party checks and unit holds. |
| `GET /api/v1/network/availability` | Verified facility network with aggregate component availability only. |
| `GET /api/v1/admin/hospitals`, `/admin/blood-banks`, `POST /api/v1/admin/hospitals/:id/verification`, `/admin/blood-banks/:id/verification` | Facility verification queue and decisions (`verifications.review`). |

### Authentication quick start

1. Set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `server/.env` (32+ characters each).
   Generate them with `openssl rand -base64 48`. In production they are required.
   If they are empty in development, the API uses an ephemeral secret and sessions end on restart.
2. Demo seed accounts have no password. Create the first Super Admin:

```shell
cd server
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password-1' npm run auth:create-admin
```

3. Log in with `POST /api/v1/auth/login` as `{ "identifier": "you@example.com", "password": "..." }`.
   Use the returned `accessToken` as `Authorization: Bearer <token>`.
   New self-registered accounts stay `PENDING_VERIFICATION` until a Super Admin activates them.

### Phase 4 SOS quick start

1. Set `FIELD_ENCRYPTION_KEY` in `server/.env` to 64 random hex characters
   (for example `openssl rand -hex 32`). It encrypts the optional SOS contact phone.
   Production requires it; development falls back to an ephemeral key with a warning.
2. Optional: `SOS_CREATE_LIMIT_PER_HOUR` (default `5`) sets the per-user SOS creation limit.
3. In the web app, open the sidebar item **Live SOS (API)**. It calls the real API at
   `VITE_API_BASE_URL` (default `http://localhost:4000/api/v1`). The other screens are
   demo UI with in-memory sample data and show a `Demo UI · sample data` badge.
4. Flow: patient creates SOS (`PENDING`) → hospital staff linked to that hospital verifies
   (`VERIFIED`) → staff starts matching (`MATCHING`; candidates and queued `Notification` rows are
   created) → donor accepts in **My donor matches** (`MATCHED`) → staff confirms (`IN_PROGRESS`) →
   staff marks fulfilled (`FULFILLED`). Decline/expiry of all wave-1 matches activates backups.
5. To link a staff account to a hospital, log in as Super Admin and call
   `POST /api/v1/admin/hospitals/:id/staff` with `{ "userId": "..." }`.
6. Use synthetic test data only. The app proposes candidates only; qualified hospital and
   blood-bank staff confirm compatibility, eligibility and every transfusion decision. No real
   SMS, email or push notification is sent in Phase 4.

### Phase 5 hospital and blood bank quick start

1. Apply migrations (`npm run prisma:migrate:deploy`) and regenerate the client (`npm run prisma:generate`).
   The only Phase 5 migration is `20261222142924_add_inventory_quarantined_status` (adds the
   `QUARANTINED` value to `InventoryStatus`).
2. In the web app, open **Hospitals & banks (API)**. Sign in with an account that has permission
   (for example the Super Admin created above).
3. Register a hospital or blood bank. It starts `PENDING`; the creator becomes its admin staff.
   As Super Admin, verify it from the verification queue or with
   `POST /api/v1/admin/hospitals/:id/verification` / `POST /api/v1/admin/blood-banks/:id/verification`.
4. Blood bank admins add synthetic units, record screening results, reserve/release stock,
   run the expiry sweep and view low-stock/near-expiry alerts. Unscreened units stay `QUARANTINED`.
5. Verified facilities appear in the network. Hospital or blood bank staff can create a transfer
   request for their own organisation; the sending blood bank approves and dispatches it; the
   receiving organisation confirms receipt. Every step is audited.
6. Inventory numbers are stock records only, not clinical compatibility or transfusion advice.
   Seed/demo records are labelled `Synthetic demo`; no real notifications are sent.

Roles seeded: `DONOR`, `PATIENT`, `HOSPITAL_STAFF`, `HOSPITAL_ADMIN`, `BLOOD_BANK_STAFF`,
`BLOOD_BANK_ADMIN`, `ADMIN` (Super Admin). See [`docs/API.md`](docs/API.md) and
[`docs/SECURITY.md`](docs/SECURITY.md).

Generated OpenAPI file: `docs/openapi.json`. Run `npm run docs:openapi` in `server/`
after you change the API definition. CI fails when the file is out of date.

## Environment variables

| File | Purpose |
| --- | --- |
| `.env.example` | Web app: `VITE_LOCATION_API_URL`, `VITE_API_BASE_URL` |
| `server/.env.example` | API: mode, port, CORS, `DATABASE_URL`, `TEST_DATABASE_URL`, Redis, JWT, `FIELD_ENCRYPTION_KEY` (also encrypts facility addresses), `SOS_CREATE_LIMIT_PER_HOUR`, push, AI |
| `.env` (web) | `VITE_API_BASE_URL` for the Live SOS API view (default `http://localhost:4000/api/v1`) |

Copy each example to `.env` locally. `.env` files are git-ignored. Never commit secrets.

## Demo mode vs production mode

- `APP_MODE=demo` (default): legacy web screens use in-memory sample data (badge `Demo UI · sample data`).
  The **Live SOS (API)** and **Hospitals & banks (API)** screens read real database records through
  the API (badge `Live API data`) and mark seeded synthetic records with `Synthetic demo` labels.
  API seeds use synthetic records only.
- `APP_MODE=production`: requires `NODE_ENV=production`, refuses demo seed data and
  requires real secrets. No public deployment without owner approval.

## Connect

- [LinkedIn — Devanshu Raut](https://www.linkedin.com/in/devanshu-raut-632167334/)
- License: MIT
