# PULSE CONNECT — Nine-Phase Roadmap

Target: 5–7 months for one developer with AI assistance. Each phase ends with tests,
docs and a short report. A phase is complete only when its acceptance checks pass.

Legend: ✅ done · ⏳ next · ☐ planned

> Advanced expansion: the directive milestones A–J, architecture and verified feature status are
> in [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md),
> [`ADVANCED_FEATURES_ARCHITECTURE.md`](ADVANCED_FEATURES_ARCHITECTURE.md) and
> [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md).

---

## PHASE 1 — Repository Audit and Architecture Foundation ✅

Deliverables:

- Repository audit (`docs/AUDIT.md`).
- Architecture, database, API and security design docs.
- `server/` Express + TypeScript scaffold with env validation, Helmet, CORS,
  rate limit, request IDs, error handler, logger, `/api/v1/health`.
- Prisma 7 schema for all 32 models, validated.
- Docker Compose for local PostgreSQL 17 + Redis 7.
- GitHub Actions CI (web lint/build, API schema/typecheck/tests).
- `.env` files git-ignored. Work on branch `development`.

Acceptance checks:

- [x] `prisma validate` passes.
- [x] API typecheck, build and tests pass (3 tests).
- [x] Web `npm run build` and `npm run lint` still pass.
- [x] API starts and `GET /api/v1/health` returns 200.
- [x] No destructive change to the existing web app.

Pending (carried to Phase 2): database migration execution, readiness check.

---

## PHASE 2 — Backend and Database ✅

Deliverables:

- Start PostgreSQL + Redis with Docker Compose. First migration `init` (`20261221154920_init`).
- Reference seed: roles, permissions, blood components, admin account (demo only).
- Prisma client module, database health check, readiness endpoint (`/health/ready`).
- OpenAPI 3.1 document at `/api/v1/docs`, exported to `docs/openapi.json` and checked in CI.
- Audit-log service (`server/src/services/auditLog.ts`) with integration test.
- Demo seed script (`APP_MODE=demo` only) with synthetic organisations and donors.

Acceptance checks:

- [x] `prisma migrate dev` / `migrate deploy` applies cleanly on a fresh database.
- [x] Readiness returns 503 when DB is down, 200 when up.
- [x] Migration rollback and re-apply verified on the isolated test schema.
- [x] Tests cover seed idempotency and audit-log writes (17 tests pass).

Deferred to later phases: response DTO helpers, pagination and validation middleware
arrive with the first feature endpoints in Phase 3. Redis is not in the readiness
check yet; add it in Phase 4 with the first background jobs.

---

## PHASE 3 — Authentication and User Management ⏳ (API foundation done)

Deliverables:

- [x] Register/login/refresh/logout, Argon2id passwords, rotating refresh tokens.
- [x] Roles: donor, patient/attendant, hospital staff, hospital admin, blood bank staff,
  blood bank admin, super admin (`ADMIN`).
- [x] RBAC middleware and permission seed (`requirePermission`, `requireRole`).
- [ ] Email/phone OTP verification (console/logger transport in demo, SMTP/SMS in production config).
- [ ] Password reset flow.
- [x] Login rate limit and lockout (register, login, refresh limits; 5 failures = 15 min lock).
- [x] Protected `/auth/me` and `/users/me` (profile read/update).
- [x] Session list and revocation; admin user status and role management.
- [ ] Donor profile, consent records, availability, notification preferences APIs.
- [ ] Hospital and blood-bank verification submission + admin decision.
- [ ] Web app: split `App.tsx` into feature modules, add typed API client, real auth screens
  and route guards. Remove `@ts-nocheck`. Replace fake login only.

Acceptance checks:

- [x] Auth tests: signup, login, refresh rotation, reuse detection, lockout. Password reset pending.
- [x] Authorization tests: non-admin roles cannot access admin endpoints; forged token roles are ignored.
- [ ] Web build passes without `@ts-nocheck`.
- [ ] `gitleaks`-style check: no secret in tracked files (Phase 9).

Remaining for Phase 3: OTP verification, password reset, donor/verification profile APIs and the
web app auth screens. The API authentication and user-management foundation is complete.

---

## PHASE 4 — SOS Emergency System and Donor Matching ⏳ (backend + first web integration done)

Deliverables:

- [x] SOS create/validate/dedupe/rate-limit, stored in database with timeline + audit.
- [x] Matching engine: ABO/Rh compatibility matrix, component rules, availability, consent,
  verification, distance (haversine over coarse coordinates), wave 1 + backup wave ranking.
  Response history score is not implemented yet.
- [x] Wave 1 notify → accept/decline → wave 2 backup activation → escalation (auto + manual).
- [ ] Notification outbox records + BullMQ worker with retry/backoff. Push via FCM, in-app via Socket.IO.
  Phase 4 writes `Notification` rows with status `QUEUED` only; no external calls and no worker yet.
- [x] Request cancel, confirm in progress, fulfill, expire; role-scoped request list.
  Admin SOS monitor and full hospital/patient dashboards are deferred.
- [x] Duplicate and abuse checks (idempotency, 30 minute duplicate window, TrustGuard `DUPLICATE_REQUEST`, per-user rate limit).
- [x] First web SOS screen connected to the API (`Live SOS (API)` view: login, create SOS, verify, matching,
  escalate, confirm, fulfill, cancel, expire, donor accept/decline). Demo screens keep sample data and
  show a `Demo UI · sample data` badge; the live view shows a `Live API` badge and labels synthetic
  records. Real-time updates are not implemented.

Acceptance checks:

- [x] API integration test: create SOS → verify → matching → matches/notifications queued → donor accepts →
  staff confirm → fulfill. Failure paths tested: duplicate, rate limit, expired match, decline + auto escalation,
  no-backup escalation.
- [ ] Failure path with a notification provider error and retry (no provider or worker in this phase).
- [x] Compatibility matrix tests for all 8 standard groups × 5 components plus rare/unknown groups.
  Rule source is recorded in code and docs; **clinical sign-off is still pending**.
- [x] Duplicate SOS and rate limit tests.
- [x] No endpoint exposes exact donor location or patient phone to unauthorised roles (tested).
- [x] No schema migration needed in Phase 4; existing Prisma schema and migrations unchanged.

Deferred to later phases: BullMQ worker, FCM/Socket.IO delivery, OTP auth, donor profile APIs,
admin SOS monitor, real-time web updates.

---

## PHASE 5 — Hospital and Blood Bank Management ⏳ (backend + web console done)

Deliverables:

- [x] Hospital registration and verification workflow; profile, address and contact management
  (address encrypted at rest); staff linking with roles; scoped dashboards; incoming SOS visibility.
- [x] Blood bank registration/verification, staff roles, component-wise inventory with collection,
  screening/testing status, expiry tracking and `QUARANTINED` state; reservations, release, fulfil,
  adjustment with audit logs; low-stock and near-expiry alerts.
- [x] Reservation, release and fulfil flows with atomic conditional updates inside transactions
  (concurrent reservation test proves one unit cannot be reserved twice).
- [x] Transfer request → approve/reject → dispatch → receive, for bank-to-bank and bank-to-hospital,
  plus verified network availability and per-unit traceability via `TransferItem` and audit history.
- [x] Inventory audit history (`AuditLog` actions) and dashboard APIs. CSV/PDF reports are deferred.
- [x] Web: `Hospitals & banks (API)` view backed by real endpoints (registration, verification queue,
  hospital dashboard/requests/profile/staff, blood bank dashboard/inventory/reservations/alerts,
  network and transfers). Synthetic records are labelled; no fake inventory is shown.

Acceptance checks:

- [x] Concurrent reservation test: one unit cannot be reserved twice.
- [x] Expiry sweep test marks expired units, closes overdue reservations and raises alerts.
- [x] Transfer state machine tests including invalid transitions and concurrent approvals.
- [x] Audit log entry for every facility, inventory and transfer transition.
- [x] Phase 5 migration (`20261222142924_add_inventory_quarantined_status`) is additive; no drift.

Deferred to later phases: background expiry jobs (sweep is lazy + explicit endpoint), document upload
storage, reports exports, real-time updates.

---

## PHASE 6 — Android Application ✅ (app shell + screens done; FCM push deferred)

Deliverables:

- [x] Expo React Native app (`mobile/`, Expo SDK 58, Expo Router) for patients, donors, hospital staff, blood bank staff and platform admins. Compact top bar + bottom tabs below 900 px; sidebar at 900 px and wider; runs on Android and as an Expo web preview.
- [x] Shared premium design system: `design/tokens.json` → `scripts/build-design-tokens.mjs` → `src/design/tokens.css` (web) and `mobile/src/theme/tokens.ts` (mobile); navy, teal, white and soft grey palette with red reserved for critical/emergency controls; Manrope + DM Sans; light and dark themes; reusable mobile UI primitives in `mobile/src/components/ui/` and web classes in `src/design/design-system.css`. See [`docs/DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md).
- [x] Login/session with the existing API; cookie auth on web and `expo-secure-store` refresh token on native. Role/workspace switch, account screen, light/dark/system appearance, sign-out confirmation.
- [x] Patient: home dashboard, PULSE SOS three-step wizard with acknowledgement + press-and-hold confirmation + `Idempotency-Key`, request list/detail with tracking timeline, verified hospital discovery, explicit synthetic labels.
- [x] Donor: availability toggle with confirmation, incoming emergency request cards with accept/decline confirmation, donation history, digital donor card, privacy/consent controls. New donor backend module (`/api/v1/donors/me*`) and integration tests.
- [x] Hospital staff: operational dashboard, incoming request queue, verify / start matching / escalate / confirm / fulfill / cancel / expire actions with confirmations, transfer tracking.
- [x] Blood bank staff: stock summary, low-stock alerts, reservations release/fulfill, unit reserve/quarantine/screening/discard, transfer approve/reject/dispatch/receive/cancel.
- [x] Platform admin: platform overview, verification queue with verify/reject, read-only request view.
- [x] Loading, empty, error, success and offline states (NetInfo banner); confirmations for sensitive actions; no fake live data.
- [ ] Push token registration and background/foreground notification handling with FCM (not implemented; matches appear on refresh/poll).
- [ ] Demo builds via Expo Go / EAS free tier and test-device push (no Android emulator/SDK in this environment; Android bundle export verified). Play Store publish only with user approval.

Acceptance checks:

- [x] App talks to the same API with patient, donor, hospital, blood bank and admin roles (API tests + Expo web preview against local API).
- [x] Offline/retry state shown when network fails (banner + retry actions; verified in code/typecheck, not on a physical device).
- [ ] Push received on a test device in demo mode (logged) and via FCM test project (deferred with backlog item above).

---

## PHASE 7 — AI Intelligence and Prediction

Deliverables:

- Python FastAPI service: assistant chat, form-field extraction, dashboard summaries.
- Hindi, English, Marathi first-class; other languages best-effort via existing detection.
- Safety filters: no diagnosis, no transfusion decisions, emergency referral.
- Voice SOS pipeline: speech-to-text → extract fields → confirmation screen → manual fallback.
- Demand forecasting, shortage risk, component demand, expiry risk models with
  clear `REAL | HISTORICAL | SYNTHETIC` labelling.
- Response-time analytics and city/hospital reports.

Acceptance checks:

- Assistant safety test set (diagnosis requests are refused).
- Extraction accuracy test on a labelled synthetic set.
- Predictions report data source and model version; synthetic results never shown as real.
- Service unavailable → web falls back to form without errors.

---

## PHASE 8 — Advanced Features and Analytics

Deliverables:

- Live map: verified hospitals/banks, coarse donor clusters with consent, request markers,
  privacy-preserving display.
- Digital donor card, donation history, eligibility reminders.
- Donation campaign planner and registrations.
- Rescue Chain view of escalation history.
- Admin command centre completion: user management, moderation, security monitor, reports.
- Multilingual interface for main screens.

Acceptance checks:

- Map never renders exact donor coordinates.
- Campaign and donor card APIs covered by tests.
- Admin actions write audit rows.

---

## PHASE 9 — Complete Testing, Security and Launch Preparation

Deliverables:

- Playwright E2E for SOS, auth, inventory and admin flows.
- Coverage targets: API services >= 80%, matching engine 100% of rules.
- Security: dependency audit, SAST, secret scan, OWASP API Top 10 tests.
- Load check on SOS creation and matching.
- Deployment guide (staging), backups, monitoring, incident contact.
- Pilot checklist for verified hospitals and blood banks; clinical review sign-off.

Acceptance checks:

- All CI jobs green.
- No high/critical dependency or SAST findings open.
- Staging demo with synthetic data only.
- User approval recorded before any public deployment or paid service.

---

## Timeline estimate (solo developer, part-time)

| Phase | Weeks | Notes |
| --- | --- | --- |
| 1 Audit and foundation | 1 | Done in this change |
| 2 Backend and database | 2 | Needs Docker running locally |
| 3 Auth and users | 3 | Includes web modular split |
| 4 SOS and matching | 4 | Highest risk; largest test suite |
| 5 Hospital and blood bank | 3 | |
| 6 Android app | 3 | Parallel with 5 if time allows |
| 7 AI and prediction | 4 | Needs labelled synthetic data |
| 8 Advanced features | 3 | |
| 9 Testing, security, launch prep | 4 | |
| **Total** | **~27 weeks (6–7 months)** | Matches the 5–7 month target |
