# PULSE CONNECT — Architecture

Tagline: **One Network. Every Lifesaving Connection.**

> This document is the Phase 1 baseline. The advanced expansion architecture is described in
> [`ADVANCED_FEATURES_ARCHITECTURE.md`](ADVANCED_FEATURES_ARCHITECTURE.md) and
> [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md) (Milestone A). Status of each
> capability is tracked in [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md).

## 1. Goals and non-goals

Goals:

- A real, secure coordination platform for blood emergencies.
- Clear separation of demo data and production data.
- Clinical safety: software coordinates; qualified professionals decide compatibility and eligibility.
- Boring, free/open-source technology that one developer can run and test.

Non-goals:

- PULSE CONNECT does not diagnose, test blood, or guarantee that blood is available.
- It does not replace hospital blood banks, emergency services or medical advice.

## 2. Repository layout

```
PULSE-CONNECT/
├── src/, public/, index.html, vite.config.ts   Web app (React 19 + TS + Vite) — existing
├── server/                                     API (Node 22 + Express 5 + TS + Prisma 7)
│   ├── prisma/                                 schema.prisma, migrations
│   ├── src/config/                             env parsing
│   ├── src/lib/                                errors, logger
│   ├── src/middleware/                         requestId, errorHandler
│   ├── src/routes/                             route modules
│   └── tests/                                  Vitest + Supertest
├── ai-service/                                 Python FastAPI service (Phase 7)
├── mobile/                                     React Native + Expo app (Phase 6)
├── docs/                                       Architecture, DB, API, security, roadmap
├── docker-compose.yml                          PostgreSQL + Redis for local development
└── .github/workflows/ci.yml                    CI
```

The web app stays at the repository root so the current working build is not broken.
New components are added as `src/features/<module>/` during the Phase 3 split.

## 3. Runtime architecture

```
Web (React/Vite)  ─┐
Android (Expo)    ─┤ HTTPS/JSON      ┌──────────────────────────┐
Admin console     ─┼───────────────► │  API (Express + TS)       │
                   │                 │  /api/v1/*                │
                   │  Socket.IO      │  JWT auth + RBAC          │
                   └────────────────►│  Zod validation           │
                                     └─────┬───────┬───────┬─────┘
                                           │       │       │
                                 ┌─────────▼──┐ ┌──▼────┐ ┌▼─────────────┐
                                 │ PostgreSQL │ │ Redis │ │ AI service    │
                                 │ (Prisma)   │ │ BullMQ│ │ (FastAPI)     │
                                 └────────────┘ └───┬───┘ └──────────────┘
                                                    │
                                          Worker process (same repo)
                                          - notification fan-out + retry
                                          - backup donor activation
                                          - reservation expiry
                                          - prediction jobs
```

Phase map of the pieces:

| Piece | Phase |
| --- | --- |
| API scaffold, schema, docker-compose, CI, docs | 1 |
| Prisma migrations, seed, health readiness, request modules | 2 |
| Auth, roles, verification, web app modular split + real login | 3 |
| SOS workflow, matching engine, notifications, TrustGuard base | 4 |
| Hospital staff, blood bank inventory, reservations, transfers | 5 |
| Expo Android app (push, SOS, donor responses) | 6 |
| FastAPI assistant + prediction service, multilingual AI | 7 |
| Voice SOS, live map, donor card, campaigns, reports | 8 |
| Full test matrix, security hardening, launch checklist | 9 |

## 4. Module boundaries (API)

Each module is a folder in `server/src/modules/<name>` with `router.ts`, `service.ts`,
`schemas.ts` (Zod) and tests. Routers do HTTP only. Services hold business rules and
database transactions. No SQL or Prisma calls in routers.

Modules: `auth`, `users`, `donors`, `patients`, `requests` (SOS), `matching`,
`notifications`, `hospitals`, `bloodbanks`, `inventory`, `transfers`, `trustguard`,
`analytics`, `admin`, `assistant`.

## 5. Key design decisions

1. **Monolith first.** One API process + one worker process. Simple to deploy on a free
   tier, easy to test. Split later only if load requires it.
2. **Demo mode is explicit.** `APP_MODE=demo|production`. In demo mode the API may use a
   seed script with clearly marked synthetic data. Production mode refuses demo seeds
   and requires real secrets.
3. **Privacy by design.** Donors are matched by coarse area + geohash, not exact address.
   Requesters see distance bands, never coordinates. Patient names and phone numbers are
   encrypted at rest and hidden from donors.
4. **SOS is an auditable state machine.** Every transition writes `RequestTimelineEntry`
   and `AuditLog`. Duplicate protection uses `idempotencyKey`, a duplicate window and
   TrustGuard rules. Matching runs in waves: primary donors, then backups.
5. **Notifications are outbox records.** A `Notification` row is written in the same
   transaction as the state change. The worker delivers and retries with backoff, so a
   provider failure never loses an alert.
6. **Medical rules are configuration, not magic.** ABO/Rh compatibility and component
   rules are constants with unit tests and a reference to the source guideline. Final
   eligibility is confirmed by blood-bank staff.
7. **AI is advisory and non-diagnostic.** The assistant extracts form fields, explains
   steps and summarizes dashboards. It has no write access and refuses diagnosis or
   transfusion decisions. Predictions are labelled `REAL`, `HISTORICAL` or `SYNTHETIC`.
8. **Socket.IO for live updates.** Request status, donor responses and admin monitoring
   push to authorised rooms only (`hospital:<id>`, `request:<id>`, `admin`).

## 6. Configuration and environments

- Local: Docker Compose PostgreSQL + Redis, `server/.env` from `server/.env.example`.
- CI: GitHub Actions, no external services required in Phase 1.
- Staging/production: a managed PostgreSQL + Redis, deployed API and static web build.
  No paid service is bought without user approval.
- Secrets live in `.env` files locally and in the hosting provider's secret store.
  `.env` is git-ignored.

## 7. Testing strategy

- API unit/integration: Vitest + Supertest against an Express app instance.
- Database tests: Vitest against a disposable PostgreSQL schema.
- Web: Vitest + Testing Library for logic, Playwright for the SOS happy path (Phase 9).
- Matching rules: table-driven tests for every blood group and component.
- CI gates every push and pull request.
