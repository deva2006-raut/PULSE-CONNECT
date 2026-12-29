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
| `src/`, `public/`, `index.html`, `vite.config.ts` | React 19 + TypeScript + Vite web app | Existing demo UI (in-memory data, demo mode) + Live SOS and Hospitals & banks API views |
| `design/`, `scripts/build-design-tokens.mjs`, `src/design/`, `mobile/src/theme/` | Shared design tokens and styles (web CSS + mobile theme) | Phase 6 design system |
| `server/` | Node.js + Express 5 + TypeScript + Prisma 7 API | Phase 6: JWT auth, RBAC, SOS requests, donor matching, donors self-service, hospitals, blood banks, inventory, transfers, network availability |
| `mobile/` | React Native + Expo app (Expo Router, Android + web preview) | Phase 6: patient, donor, hospital, blood bank and admin workspaces |
| `docs/` | Audit, architecture, database, API, security, design system, 9-phase roadmap, costs | Phase 6 (OpenAPI JSON in `docs/openapi.json`) |
| `docker-compose.yml` | Local PostgreSQL 17 + Redis 7 for development | Phase 1 |
| `.github/workflows/ci.yml` | CI: web lint/build + token check, API schema/typecheck/tests/OpenAPI check, mobile typecheck + Expo export | Phase 6 |
| `ai-service/` | FastAPI AI service | Planned (Phase 7) |

Development branch: `development`. `main` holds the original demo UI.
Phase 1 audit with the full findings: [`docs/AUDIT.md`](docs/AUDIT.md).
Database setup, migrations and seed: [`docs/DATABASE.md`](docs/DATABASE.md).
API reference and live docs: [`docs/API.md`](docs/API.md).
Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md). Costs: [`docs/COSTS.md`](docs/COSTS.md).
Design system: [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md). Phase 6 screenshots: [`docs/screenshots/phase6/`](docs/screenshots/phase6/).
Advanced expansion (Milestone A): [`docs/MASTER_PRODUCT_VISION.md`](docs/MASTER_PRODUCT_VISION.md), [`docs/ADVANCED_FEATURES_ARCHITECTURE.md`](docs/ADVANCED_FEATURES_ARCHITECTURE.md), [`docs/AI_SYSTEM_ARCHITECTURE.md`](docs/AI_SYSTEM_ARCHITECTURE.md), [`docs/IMPLEMENTATION_ROADMAP.md`](docs/IMPLEMENTATION_ROADMAP.md), [`docs/FEATURE_STATUS_MATRIX.md`](docs/FEATURE_STATUS_MATRIX.md).  
Milestone B web integration: [`docs/WEB_INTEGRATION_MATRIX.md`](docs/WEB_INTEGRATION_MATRIX.md).  
Milestone C Android integration: [`docs/ANDROID_INTEGRATION_MATRIX.md`](docs/ANDROID_INTEGRATION_MATRIX.md).  
Milestone D PULSE AI: [`docs/PULSE_AI_ARCHITECTURE.md`](docs/PULSE_AI_ARCHITECTURE.md), [`docs/AI_AGENT_TOOL_MATRIX.md`](docs/AI_AGENT_TOOL_MATRIX.md), [`docs/AI_SECURITY_AND_SAFETY.md`](docs/AI_SECURITY_AND_SAFETY.md).  
Milestone E PULSE Voice AI: [`docs/PULSE_VOICE_AI_ARCHITECTURE.md`](docs/PULSE_VOICE_AI_ARCHITECTURE.md), [`docs/VOICE_PROVIDER_MATRIX.md`](docs/VOICE_PROVIDER_MATRIX.md), [`docs/VOICE_PRIVACY_AND_SECURITY.md`](docs/VOICE_PRIVACY_AND_SECURITY.md). Milestone E adds push-to-talk voice input and spoken replies on top of the same PULSE AI engine: web uses the browser Web Speech API; Android uses `expo-speech` for replies and `expo-speech-recognition` for input (needs a development build; Expo Go shows STT NOT_CONFIGURED). PULSE servers accept and store no audio; server STT/TTS remain `NOT_CONFIGURED` with no keys or paid services. Recognition/synthesis text supports English, Hindi and Marathi locales with a mixed Hindi-English foundation; real speech accuracy is not claimed. Milestone E snapshot (2026-12-24): **133 DB-free assistant/voice/store tests pass** across 8 files.  
Milestone F TrustGuard AI: [`docs/TRUSTGUARD_AI.md`](docs/TRUSTGUARD_AI.md). Milestone F adds an advisory, human-reviewed security and fraud-intelligence module on existing data: five read-only rules (suspicious account activity, duplicate donor activity signals, suspicious SOS request patterns, abnormal blood-bank inventory activity, unusual login/session activity), explainable capped risk scoring, existing `TrustFlag` + `AuditLog` reuse with no migration, admin-only `/api/v1/admin/trust-guard` APIs (`flags.review`), web TrustGuard tab and Android `/app/trustguard` admin screen with scan, queue, safe detail/history and notes-required review decisions, plus the 14th read-only AI tool `get_trustguard_summary` (aggregate counts only, permission-gated). TrustGuard never automatically bans accounts, rejects SOS requests, changes inventory/sessions or makes clinical eligibility decisions; every review decision is audited. Automated snapshot (2026-12-25): **153 DB-free assistant/voice/TrustGuard/store tests pass** across 10 files (`cd server && npm run test:unit`; 20 new TrustGuard tests, synthetic fixtures only); server build/typecheck, web build/lint (0 errors / 51 warnings), mobile typecheck, Expo Doctor 20/20 and Android export pass. Browser TrustGuard UI, Android device/emulator UI and live PostgreSQL runtime checks are blocked by environment (no PostgreSQL/Docker for API/browser; no Android SDK/device), and the LLM provider remains `NOT_CONFIGURED`. Run tests with `cd server && npm run test:unit` (no PostgreSQL needed); the full `npm test` suite needs PostgreSQL.  
Milestone G Predictive Intelligence: [`docs/PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md`](docs/PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md), [`docs/FORECASTING_METHODS.md`](docs/FORECASTING_METHODS.md), [`docs/PREDICTION_DATA_LIMITATIONS.md`](docs/PREDICTION_DATA_LIMITATIONS.md).  
Milestone H Document Intelligence: [`docs/DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`](docs/DOCUMENT_INTELLIGENCE_ARCHITECTURE.md), [`docs/DOCUMENT_SECURITY_AND_PRIVACY.md`](docs/DOCUMENT_SECURITY_AND_PRIVACY.md), [`docs/OCR_PROVIDER_MATRIX.md`](docs/OCR_PROVIDER_MATRIX.md). Milestone H adds private encrypted document storage (AES-256-GCM, opaque storage keys outside the web root, no public URLs), upload validation against disallowed types, oversize files, double extensions, magic-byte mismatch and malicious content/archives, deterministic classification (lab report, prescription, discharge summary, medical certificate, blood report, other), provider-independent OCR, classification, structured extraction and summary interfaces (`NOT_CONFIGURED` for OCR/AI by default, no paid services), structured extraction v2 (document date, issuing facility, report type, test names/values/units, explicit reference ranges, missing and uncertain fields; never invents values), labelled rule-based summaries kept separate from extracted data with an AI safety guard, explicit owner-consent sharing to users or facilities with bounded expiry and immediate revocation, hospital/blood-bank staff access only with `documents.read` + active consent + active staff link, version history and version upload, processing status and per-version history endpoints, retry, deletion with retained audit metadata, metadata-only access logs (`server/src/modules/documents/*`, `/api/v1/documents`), a web Documents workspace (filters, readable structured fields, processing history, version upload, consent controls) and an Android `/app/documents` screen (secure upload with `expo-document-picker`, offline banner, filters, history, consent controls), plus four read-only PULSE AI document tools: `get_my_documents`, `get_shared_documents`, `get_document_summary`, `get_document_status` (21 total). Document contents are never logged; no document diagnoses, prescribes or makes clinical decisions. Milestone H snapshot (2026-12-26): **214 DB-free server tests pass** across 14 files (31 new document tests); server typecheck/build, web build, mobile typecheck/Expo Doctor/Android export and OpenAPI v0.9.0 export pass; browser, Android-device, live PostgreSQL and real OCR/AI provider runtime checks remain blocked. Milestone G adds a deterministic, advisory statistical forecasting engine (`server/src/modules/analytics/*`, model `pulse-forecast-v1`, damped recent moving average) that forecasts blood-component demand, inventory depletion and expiry, hospital demand, emergency activity trend and aggregate donor availability. It adds permission-protected `/api/v1/analytics` APIs (`analytics.read`), a web Predictive Intelligence dashboard, an Android `/app/predictive` screen and three read-only PULSE AI tools. Forecasts are unvalidated, need 14 complete history days, mark missing inventory and insufficient data explicitly, and never change inventory, requests, donors, priority or clinical decisions. Milestone G snapshot (2026-12-25): **183 DB-free server tests pass** across 12 files (30 new analytics unit and API tests); server typecheck/build, web build/lint, mobile typecheck, Expo Doctor and Android export are verified as reported in the milestone report. Browser, Android-device and live PostgreSQL runtime checks remain blocked where those services are unavailable.

Milestone I Real-Time Healthcare Network: [`docs/REALTIME_NETWORK_ARCHITECTURE.md`](docs/REALTIME_NETWORK_ARCHITECTURE.md), [`docs/NOTIFICATION_DELIVERY_MATRIX.md`](docs/NOTIFICATION_DELIVERY_MATRIX.md), [`docs/BACKGROUND_JOB_OPERATIONS.md`](docs/BACKGROUND_JOB_OPERATIONS.md). Milestone I adds authenticated WebSocket real-time transport (one-time 30 s tickets, database-reloaded principals, tenant/facility/user-scoped channels, heartbeat, staleness and reconnect with new tickets), live SOS events (`sos.created`, `sos.status_changed`, `sos.donor_responded`, `sos.hospital_acknowledged`, `sos.escalated`, `sos.cancelled`, `sos.fulfilled`), network events (`inventory.changed`, `reservation.updated`, `transfer.updated`, `facility.verification_changed`, `operational.alert`) with safe ID-only payloads and strict schemas, a per-user notification centre (list, unread count, read/unread, read-all, preferences, delivery history, safe error codes; push/email/SMS remain `NOT_CONFIGURED` and are never simulated), DB-backed idempotent background jobs (`notification.deliver`, `sos.expire`, `inventory.expiry_check`, `operational.alerts`) with bounded retries, backoff, dead-letter, stale-lock recovery and read-only admin listing, optional Redis pub/sub fan-out with in-process fallback, web live indicator/notification centre/live SOS and facility refresh, Android realtime provider with AppState/NetInfo lifecycle, unread badge, notification centre and live SOS refresh, and a 22nd read-only PULSE AI tool `get_operational_status` (LIVE/CACHED/STALE/UNAVAILABLE). Milestone I snapshot (2026-12-27): **249 DB-free server tests pass** across 17 files (35 new); server typecheck/build, web build/lint (0 errors, 67 warnings), mobile typecheck, Expo Doctor (20/20) and Android export pass; OpenAPI v0.10.0 (122 paths). Browser, Android-device, live PostgreSQL, Redis fan-out and real push provider runtime checks remain blocked/unavailable.

Milestone J Digital Twin, Resource Router, Command Center and Community Campaigns: [`docs/DIGITAL_TWIN_ARCHITECTURE.md`](docs/DIGITAL_TWIN_ARCHITECTURE.md), [`docs/RESOURCE_ROUTER_ARCHITECTURE.md`](docs/RESOURCE_ROUTER_ARCHITECTURE.md), [`docs/HEALTHCARE_COMMAND_CENTER.md`](docs/HEALTHCARE_COMMAND_CENTER.md), [`docs/COMMUNITY_CAMPAIGNS.md`](docs/COMMUNITY_CAMPAIGNS.md). Milestone J adds deterministic Digital Twin scenarios (`DigitalTwinSimulation`, `SimulationDataMode`; observed baseline labelled `LIVE_HISTORICAL`, simulation output labelled `SIMULATED`; saved runs write only the simulation table and audit log), advisory-only Resource Router recommendations (`automaticAction: "NONE"`, human approval required; haversine distance only with valid coordinates), consent-based community campaigns (explicit `consentGranted: true`, `consentVersion`, `consentGrantedAt`, status workflow and audit history; attendance is never treated as proof of a blood donation) and an aggregate-only Healthcare Command Center summary (`/command-center/summary`, TrustGuard counts only with `flags.review`). PULSE AI now has 26 read-only tools; Milestone J adds `get_digital_twin_summary`, `get_resource_recommendations`, `get_community_campaigns` and `get_command_center_summary`. No route dispatches resources or writes `DonationRecord`. Milestone J documentation snapshot (2026-12-28): **271 DB-free server tests pass across 20 files**; OpenAPI v0.11.0 (133 paths) and `docs/openapi.json` exported. Browser, Android-device and live PostgreSQL runtime checks remain blocked by environment.


## Tech stack

| Layer | Technology |
| --- | --- |
| Web | React 19, TypeScript, Vite |
| API | Node.js 22+, Express 5, TypeScript, Zod, Prisma 7 |
| Database | PostgreSQL 17 |
| Queue / cache | Redis 7 + BullMQ (planned; no jobs yet) |
| Realtime | Socket.IO (planned) |
| AI | Python FastAPI (Phase 7) |
| Android | React Native 0.88 + Expo SDK 58 + Expo Router (Phase 6); TypeScript strict |
| Design system | Shared tokens: `design/tokens.json` → CSS variables + RN theme; Manrope + DM Sans; light and dark |
| Tests | Vitest + Supertest (API), Vitest + Playwright (web, Phase 9) |

## Run the web app

Prerequisites: Node.js 22+, npm.

```shell
npm install
npm run dev       # http://localhost:5173
npm run build
npm run lint
npm run design:tokens  # regenerate CSS + mobile tokens from design/tokens.json
```

## Run the mobile app

Milestone C adds account profile editing and active-session management, a pending-verification screen, hospital/blood-bank facility profile and staff management, admin user/role/status management, a hard 20-second API timeout, single-flight token refresh, session-expiry handling and honest offline/stale-data states. Push notifications are not enabled: the app shows `Not configured` and the exact backend gap (see [`docs/ANDROID_INTEGRATION_MATRIX.md`](docs/ANDROID_INTEGRATION_MATRIX.md)). No Android emulator/device run has been done. Milestone D adds the PULSE AI text assistant: an entry card on the Home screen opens `/app/assistant` for a grounded, read-only chat with conversation history, starter prompts and suggested navigation. It is build-verified only and uses no write tools or voice.

Prerequisites: Node.js 22+, npm, the API running locally. For a real Android device or emulator, install Android Studio / Expo Go separately.

```shell
cd mobile
npm install
npm run typecheck
npx expo-doctor    # Expo diagnostics (20/20 in Milestone C)
npm run web       # Expo web preview (also works as a quick UI check)
npm run android   # requires an Android emulator or connected device
npm run export:web      # static export to mobile/dist
npm run export:android  # Android bundle check
```

The API base URL comes from `EXPO_PUBLIC_API_BASE_URL` (default `http://10.0.2.2:4000/api/v1` for the Android emulator; use your computer's LAN IP for a physical device, for example `EXPO_PUBLIC_API_BASE_URL=http://192.168.1.20:4000/api/v1`). For the web preview against a local API use `EXPO_PUBLIC_API_BASE_URL=http://127.0.0.1:4000/api/v1`.

Sign in with the same accounts as the web app. The mobile app has no demo/mock data layer: every screen calls the live API and shows loading, empty, error, offline and synthetic-demo states. Sign out from **Account**. Do not commit `.env` values or tokens.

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
| `GET /api/v1/documents/status` | Document Intelligence capability status (OCR and summary provider status, limits, limitations). |
| `POST/GET /api/v1/documents` | Upload an encrypted PDF/PNG/JPEG document (`documents.manage.own`) or list own document metadata. |
| `GET /api/v1/documents/shared` | Documents shared by active owner consent (`documents.read`). |
| `GET/DELETE /api/v1/documents/:id` | Document detail with labelled extraction/summary; delete removes encrypted bytes and revokes shares. |
| `GET /api/v1/documents/:id/content` | Authenticated download (no public URLs; audited). |
| `POST /api/v1/documents/:id/retry` | Retry processing after failure or OCR `NOT_CONFIGURED`. |
| `GET/POST /api/v1/documents/:id/versions` | Version history or upload a new encrypted version. |
| `POST/GET /api/v1/documents/:id/share`, `DELETE /api/v1/documents/:id/shares/:shareId` | Consent-based sharing with bounded expiry and immediate revocation. |
| `GET /api/v1/documents/:id/access-log` | Metadata-only access log for the owner or an administrator. |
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
| `GET /api/v1/donors/me` | Own donor profile with availability, verification, coarse area, `matchingReady` and consents (`donors.manage.self`). |
| `PATCH /api/v1/donors/me/availability` | Set `AVAILABLE`, `UNAVAILABLE` or `DO_NOT_DISTURB`; `AVAILABLE` requires matching consents (409 `CONSENT_REQUIRED`). |
| `GET/POST /api/v1/donors/me/consents` | List effective consents or grant/revoke one; revoking a matching consent sets availability to `UNAVAILABLE`. |
| `GET /api/v1/donors/me/donations`, `GET /api/v1/donors/me/card` | Own donation history and digital donor card data. |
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

### Phase 6 mobile quick start

1. Start the API and keep the database up. The mobile app uses the same auth and API as the web app.
2. Open the app (`cd mobile && npm run web` for the browser preview, or `npm run android` with an emulator/device). Sign in with a patient, donor, hospital staff, blood bank staff or admin account.
3. Use **Account → Workspace** to switch workspaces when an account holds more than one role, and **Appearance** to switch light/dark/system.
4. Patient: open **SOS**, complete the three steps, tick the acknowledgement, then press and hold the red confirm button for 1.4 seconds. Request tracking is under **Requests**.
5. Donor: **Home** shows incoming requests and the availability switch (both ask for confirmation); **Donor card** and **Privacy** hold the card, donation history and consent controls.
6. Staff workspaces: hospital staff verify and coordinate requests; blood bank staff manage inventory/alerts/reservations and transfers; platform admins verify pending facilities under **Verify**.
7. Design tokens are shared with the web app: edit `design/tokens.json`, run `npm run design:tokens`, and commit the regenerated `src/design/tokens.css` and `mobile/src/theme/tokens.ts`. See [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md).

Roles seeded: `DONOR`, `PATIENT`, `HOSPITAL_STAFF`, `HOSPITAL_ADMIN`, `BLOOD_BANK_STAFF`,
`BLOOD_BANK_ADMIN`, `ADMIN` (Super Admin). See [`docs/API.md`](docs/API.md) and
[`docs/SECURITY.md`](docs/SECURITY.md).

Generated OpenAPI file: `docs/openapi.json`. Run `npm run docs:openapi` in `server/`
after you change the API definition. CI fails when the file is out of date.

## Environment variables

| File | Purpose |
| --- | --- |
| `.env.example` | Web app: `VITE_LOCATION_API_URL`, `VITE_API_BASE_URL` |
| `server/.env.example` | API: mode, port, CORS, `DATABASE_URL`, `TEST_DATABASE_URL`, Redis, JWT, `FIELD_ENCRYPTION_KEY` (also encrypts facility addresses), `SOS_CREATE_LIMIT_PER_HOUR`, push, AI, `TENANT_ID`, `REALTIME_*` (enabled, heartbeat, ticket TTL, connection cap, stale window, optional `REDIS_URL`/channel) and `BACKGROUND_*` (enabled, interval, max attempts, retry base, lock TTL) |
| `.env` (web) | `VITE_API_BASE_URL` for the Live SOS API view (default `http://localhost:4000/api/v1`) |

Copy each example to `.env` locally. `.env` files are git-ignored. Never commit secrets.

## Demo mode vs production mode

- `APP_MODE=demo` (default): legacy web screens use in-memory sample data (badge `Demo UI · sample data`).
  The **Live SOS (API)** and **Hospitals & banks (API)** screens read real database records through
  the API (badge `Live API data`) and mark seeded synthetic records with `Synthetic demo` labels.
  The Phase 6 Expo app always reads the live API and labels records that look synthetic with `Synthetic demo`.
  API seeds use synthetic records only.
- `APP_MODE=production`: requires `NODE_ENV=production`, refuses demo seed data and
  requires real secrets. No public deployment without owner approval.

## Connect

- [LinkedIn — Devanshu Raut](https://www.linkedin.com/in/devanshu-raut-632167334/)
- License: MIT
