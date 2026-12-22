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
| `server/` | Node.js + Express 5 + TypeScript + Prisma 7 API | Phase 3: JWT auth, refresh sessions, RBAC, users, admin |
| `docs/` | Audit, architecture, database, API, security, 9-phase roadmap, costs | Phase 3 (OpenAPI JSON in `docs/openapi.json`) |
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
| Queue / cache | Redis 7 + BullMQ (Phase 2+) |
| Realtime | Socket.IO (Phase 4+) |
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

Roles seeded: `DONOR`, `PATIENT`, `HOSPITAL_STAFF`, `HOSPITAL_ADMIN`, `BLOOD_BANK_STAFF`,
`BLOOD_BANK_ADMIN`, `ADMIN` (Super Admin). See [`docs/API.md`](docs/API.md) and
[`docs/SECURITY.md`](docs/SECURITY.md).

Generated OpenAPI file: `docs/openapi.json`. Run `npm run docs:openapi` in `server/`
after you change the API definition. CI fails when the file is out of date.

## Environment variables

| File | Purpose |
| --- | --- |
| `.env.example` | Web app: `VITE_LOCATION_API_URL`, `VITE_API_BASE_URL` |
| `server/.env.example` | API: mode, port, CORS, `DATABASE_URL`, `TEST_DATABASE_URL`, Redis, JWT, encryption, push, AI |

Copy each example to `.env` locally. `.env` files are git-ignored. Never commit secrets.

## Demo mode vs production mode

- `APP_MODE=demo` (default): the UI shows clearly labelled sample data. Future API seeds
  use synthetic records only.
- `APP_MODE=production`: requires `NODE_ENV=production`, refuses demo seed data and
  requires real secrets. No public deployment without owner approval.

## Connect

- [LinkedIn — Devanshu Raut](https://www.linkedin.com/in/devanshu-raut-632167334/)
- License: MIT
