# PULSE CONNECT — Feature Status Matrix

Audit date: 2026-12-23  
Baseline: `development` at `5daf15b` (Phase 6); web rows updated after Milestone B; mobile rows updated after Milestone C (2026-12-23); assistant rows added after Milestone D and updated after the Milestone D verification pass and Milestone E (2026-12-24). Verification snapshot: 133 DB-free assistant/voice/store tests pass across 8 files; voice uses platform speech on web/Android and server STT/TTS are `NOT_CONFIGURED`; PostgreSQL/Docker and Android device browser runtime checks are blocked by environment; LLM provider remains `NOT_CONFIGURED`.  
Scope: status verified from the repository code, tests, OpenAPI file, mobile source and documentation. No status is taken from a previous report without a code check. Milestone B details: [`WEB_INTEGRATION_MATRIX.md`](WEB_INTEGRATION_MATRIX.md). Milestone C details: [`ANDROID_INTEGRATION_MATRIX.md`](ANDROID_INTEGRATION_MATRIX.md). Milestone D details: [`PULSE_AI_ARCHITECTURE.md`](PULSE_AI_ARCHITECTURE.md), [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md). Milestone E details: [`PULSE_VOICE_AI_ARCHITECTURE.md`](PULSE_VOICE_AI_ARCHITECTURE.md), [`VOICE_PROVIDER_MATRIX.md`](VOICE_PROVIDER_MATRIX.md), [`VOICE_PRIVACY_AND_SECURITY.md`](VOICE_PRIVACY_AND_SECURITY.md).

## Status definitions

| Status | Meaning |
| --- | --- |
| **IMPLEMENTED** | Real code and automated tests exist; the feature works through the API/mobile/web with the stated limits. |
| **PARTIALLY IMPLEMENTED** | Real code exists for some paths, but important parts are missing or only work on one client. |
| **PLANNED** | No runtime implementation exists. Schema-only models may exist. |
| **BLOCKED** | Work needs an external dependency, approval, credentials or hardware that is not available. |
| **SIMULATED** | A UI or sample exists with fake, in-memory or canned data; it is not a real backend feature. |

## 1. Platform, identity and security

| Capability | Status | Evidence | Gap / next step |
| --- | --- | --- | --- |
| API foundation (Express 5, TypeScript, Zod, Helmet, CORS, request IDs, error handler, health/ready) | IMPLEMENTED | `server/src/app.ts`, `server/src/routes/health.ts`, `server/tests/health.test.ts` | None for current scope |
| PostgreSQL schema and migrations | IMPLEMENTED | `server/prisma/schema.prisma` (34 models incl. `AiConversation`/`AiMessage`, 30 enums), additive migrations incl. `20261223120000_add_ai_conversations` | New tables only with later milestones; assistant Prisma queries not run against live DB in D (PostgreSQL down) |
| Registration, login, refresh rotation, logout, sessions | IMPLEMENTED | `server/src/modules/auth/*`, `server/tests/integration/auth.test.ts` (29 tests) | OTP and password reset missing |
| RBAC with DB-loaded roles and permissions | IMPLEMENTED | `server/src/middleware/auth.ts`, `server/src/db/seed.ts` (7 roles, 20 permissions, 52 links) | Distinct doctor/emergency-team roles not defined |
| Account administration (status, roles, staff linking) | IMPLEMENTED | `server/src/modules/admin/router.ts` | TrustGuard and audit admin APIs planned |
| Facility isolation and ownership checks | IMPLEMENTED | `server/src/modules/{hospitals,bloodbanks,inventory,transfers,network}` + tests | Must be repeated for every new module |
| Encryption at rest (contact phone, addresses, donor address, verification refs) | IMPLEMENTED | `server/src/lib/encryption.ts`, `server/src/lib/errors.ts` | Document storage and new sensitive fields need the same care |
| Audit log | IMPLEMENTED | `server/src/services/auditLog.ts`, audit tests | Audit read API not implemented; `audit.read` permission exists |
| Rate limiting and lockout | IMPLEMENTED | `server/src/middleware/rateLimit.ts`, auth/request tests; per-user AI message limit (default 30/hour) in assistant router with HTTP 429 test (applies to voice transcripts too); voice status is a read-only metadata endpoint | Upload and export rate limits planned; no server audio endpoint exists in E |
| Input validation and safe errors | IMPLEMENTED | Zod schemas in every module, `errorHandler` | Continue for new endpoints |
| Email/phone OTP verification | PLANNED | `OtpCode` model and enum exist; no routes/service | Needed for real onboarding |
| Password reset | PLANNED | No code | Needs OTP/email transport |
| Secret handling and `.env` separation | IMPLEMENTED | `.gitignore`, env validation, `.env.example` files | Use host secret store in deployment |
| Automated security audit (SAST, dependency, secret scan) | PLANNED | Not present | Milestone J |
| DPDP/healthcare legal review | BLOCKED | Not performed | Needs qualified review before real deployment |

## 2. Core coordination modules

| Capability | Status | Evidence | Gap / next step |
| --- | --- | --- | --- |
| SOS request creation, tracking, cancel, expire | IMPLEMENTED | `server/src/modules/requests/*`, `server/tests/integration/sos.test.ts` (18 tests) | Timeout worker and realtime planned in F |
| SOS duplicate detection | IMPLEMENTED | Duplicate window + TrustGuard `DUPLICATE_REQUEST` flag, tests | No review queue or scoring yet |
| Donor matching engine (compatibility, consent, waves, backups) | IMPLEMENTED | `compatibility.ts` v2026.1, `service.ts` (wave 1/2 size 3, 30-minute TTL), tests | Clinical sign-off missing; timeout activation is lazy |
| Donor accept/decline and automatic backup activation | IMPLEMENTED | `server/src/modules/matches/*`, SOS tests | Realtime events and response analytics missing |
| Donor self-service (profile, availability, consents, history, card) | IMPLEMENTED | `server/src/modules/donors/*`, `donors.test.ts` (3 tests) | `POST /donors/blackout` not implemented |
| Hospital directory and registration | IMPLEMENTED | `server/src/modules/hospitals/*`, `facilities.test.ts` | None for current scope |
| Hospital staff linking and dashboard/requests | IMPLEMENTED | `server/src/modules/hospitals/*`, `facilities.test.ts` | Staff activity summaries for AI planned in D |
| Blood bank registration, profile, staff and dashboard | IMPLEMENTED | `server/src/modules/bloodbanks/*`, `facilities.test.ts` | None for current scope |
| Component inventory, screening, quarantine, expiry sweep | IMPLEMENTED | `server/src/modules/inventory/*`, `inventory.test.ts` (5 tests) | Background expiry job planned in F |
| Reservations (reserve, release, fulfil) with concurrency safety | IMPLEMENTED | `inventory/service.ts`, concurrency test | None for current scope |
| Low-stock and near-expiry alerts | IMPLEMENTED | `inventory/rules.ts`, `inventory.test.ts` | Report export planned in G |
| Transfers (request, approve, reject, dispatch, receive, cancel) | IMPLEMENTED | `server/src/modules/transfers/*`, `transfers.test.ts` (6 tests) | Realtime and recommendations planned |
| Verified network aggregate availability | IMPLEMENTED | `server/src/modules/network/router.ts`, `transfers.test.ts` | Analytics, facility status and reports planned in G |
| Facility verification queue and decisions | IMPLEMENTED | `server/src/modules/admin/router.ts`, `facilities.test.ts` | Document upload/OCR review planned in I |
| Clinical compatibility/eligibility sign-off | BLOCKED | Code marks rules as pending clinical sign-off in docs | Needs documented approval from qualified professionals |
| Rescue Chain workflows (waves, backups, escalation, timeline) | PARTIALLY IMPLEMENTED | Wave 1/2, accept/decline, manual escalate, auto backup on decline, timeline, duplicate flag | No timeout worker, no response-time analytics, no dedicated rescue view, no escalation recommendation |

## 3. Clients and design system

| Capability | Status | Evidence | Gap / next step |
| --- | --- | --- | --- |
| Mobile app foundation (Expo SDK 58, Expo Router, secure session, workspaces) | IMPLEMENTED | `mobile/src/app/*`, `mobile/src/api/client.ts` (20 s timeout, single-flight refresh, session-expiry event), `mobile/src/auth/AuthContext.tsx`, `mobile/app.json` (SDK 58 splash plugin, `allowBackup: false`); typecheck, expo-doctor 20/20 and Android/web export pass | Native run on Android device not done; provider request timeout is fixed at 20 s |
| Mobile auth journeys (login, registration, pending verification, session restore, expiry, logout) | IMPLEMENTED | `mobile/src/app/{login,pending}.tsx`, `mobile/src/api/client.ts`, `mobile/src/auth/AuthContext.tsx`; pending route on register and on 403 `ACCOUNT_UNVERIFIED`; "Session ended" warning after invalid refresh | Build-verified only (Milestone C); no emulator/device run; OTP and password reset missing in API |
| Mobile patient journeys (home, SOS wizard, requests, detail, discover) | IMPLEMENTED | `mobile/src/features/{home,sos,requests,discover}`; SOS submit guarded by `onlineOnly`, idempotency key, no automatic replay; stale-data banners marked out of date | Build-verified only for Milestone C edits; no emulator/device run |
| Mobile donor journeys (availability, matches, card, privacy) | IMPLEMENTED | `mobile/src/features/{home/donor,donor}` | Build-verified only; `POST /donors/blackout` does not exist; no emulator/device run |
| Mobile hospital journeys (dashboard, request actions, transfers, facility profile, staff) | IMPLEMENTED | `mobile/src/features/{home,requests,transfers,facility/FacilityScreen.tsx}`; `GET/PATCH /hospitals/:id`, `GET/POST/PATCH /hospitals/:id/staff` gated by `hospital_staff.manage` | Build-verified only; staff linking needs an account ID (no user search in screen); no emulator/device run |
| Mobile blood bank journeys (inventory, alerts, reservations, transfers, facility profile, staff) | IMPLEMENTED | `mobile/src/features/{home,inventory,transfers,facility/FacilityScreen.tsx}`; `GET/PATCH /blood-banks/:id`, staff endpoints gated by `bloodbank_staff.manage` | Build-verified only; no emulator/device run; background expiry job in F |
| Mobile admin journeys (overview, verify, users/roles/status) | IMPLEMENTED | `mobile/src/features/{home/AdminHome,admin/VerifyScreen,admin/UsersScreen}`; user list with cursor paging, status actions and 7-role editor via `/admin/users`; self-account read-only | Build-verified only; Command Center, TrustGuard queue and reports missing; audit read API missing; no emulator/device run |
| Mobile account, profile and session management | IMPLEMENTED | `mobile/src/features/account/AccountScreen.tsx`; `PATCH /users/me` display-name edit, `GET /auth/sessions`, revoke one/all with confirmation, sign out all, workspace and theme controls | Build-verified only; no emulator/device run |
| Mobile push notifications | BLOCKED | `mobile/src/notifications/notificationBoundary.ts` reports `available: false`, `NOT_CONFIGURED` and the reason in Account; no push library, registration code, simulated push or delivery claim | Needs F backend (push device registration, notification read APIs, outbox sender), FCM/Expo credentials, test device, user approval |
| Android device/emulator testing | BLOCKED | No Android SDK, adb, emulator or device in this environment; Expo Doctor, typecheck and Android bundle export pass but do not replace a device run | Needs Android Studio/device or EAS build plus test device |
| Deep links | PARTIALLY IMPLEMENTED | `scheme: pulseconnect` in `mobile/app.json`; Expo Router paths exist; `/login?identifier=` and `/pending` parameters implemented and validated | No tested link handling for requests/matches/transfers; no emulator/device run |
| Shared design tokens and themes (web + mobile) | IMPLEMENTED | `design/tokens.json`, `scripts/build-design-tokens.mjs`, `src/design/*`, `mobile/src/theme/*`, `docs/DESIGN_SYSTEM.md` | Extend for new UI components |
| Mobile UI primitives and states | IMPLEMENTED | `mobile/src/components/ui/*` (10 components incl. loading/error/empty states, sheets, hold-to-confirm) | Add chat/voice/chart/upload components in later milestones |
| Web auth, session and role-gated shell | IMPLEMENTED | `src/auth/AuthContext.tsx`, `src/features/auth/AuthScreen.tsx`, `src/layout/AppShell.tsx`, `src/layout/navigation.ts`; browser-verified login/logout/refresh/register/pending error | OTP and password reset missing; automated tests deferred |
| Web live SOS screen (list, detail, create, matches, actions) | IMPLEMENTED | `src/features/sos/SosLive.tsx`, `src/api/client.ts`; browser-verified patient create and detail | Timeout worker, realtime events and notifications (Milestone F) |
| Web hospital/blood-bank console | IMPLEMENTED | `src/features/org/OrgLive.tsx` now uses the shared session; browser-verified hospital dashboard, bank inventory and network/transfers | No background expiry job; TrustGuard/report views planned in G/H |
| Web live screens (overview, donor profile, verified hospitals, admin console, account) | IMPLEMENTED | `src/features/{overview,donor,directory,admin,account}/*`; browser-verified role-scoped data, donor availability, admin queue/users and sessions | Missing donor profile PATCH, public blood-bank directory, audit log read, TrustGuard queue and cursor UI; see `WEB_INTEGRATION_MATRIX.md` |
| Legacy web demo screens (`seedRequests`, `seedCentres`, fake donors/notifications/admin data) | REMOVED | `src/App.tsx` rewritten without `@ts-nocheck`; old in-memory screens deleted | None |
| Web PULSE AI assistant | IMPLEMENTED BUT RUNTIME-UNVERIFIED (provider NOT_CONFIGURED by default) | `src/features/assistant/AssistantLive.tsx`, `src/features/assistant/VoicePanel.tsx`, `src/features/assistant/voice/*`, `src/layout/AppShell.tsx`, `src/features/overview/OverviewLive.tsx`; conversation list/new/delete, message thread, agent/provider/tool/source badges, starter prompts, navigation guidance, push-to-talk voice panel with permission status, live transcription, editable review, send/cancel, reply playback (play/pause/resume/stop/speed), language selector, read-aloud per reply; `npm run build` and `lint` pass (0 errors, 48 warnings) | **Blocked by environment:** no local PostgreSQL service or Docker engine, so the API could not start and no browser flow (login, text send, voice permission/microphone/speaker, refresh, delete, Hindi/Marathi voice UI) was run; browser speech support varies (Firefox lacks SpeechRecognition; voices depend on OS); free-form answers limited without a configured LLM provider |
| Mobile PULSE AI assistant | IMPLEMENTED BUT RUNTIME-UNVERIFIED (provider NOT_CONFIGURED by default) | `mobile/src/features/assistant/AssistantScreen.tsx`, `mobile/src/features/assistant/voice/*` (`VoiceControls.tsx`, native adapters, core), `mobile/src/app/app/assistant.tsx`, Home entry card in `mobile/src/features/home/HomeScreen.tsx`; text chat plus push-to-talk voice card (mic permission via runtime dialog, listening timer/animation, live transcription, editable review, send/cancel, playback play/pause/resume/stop/speed, language chips, read-aloud toggle and per-reply speaker); `npm run typecheck`, `expo-doctor` 20/20 and `export:android` pass | **Blocked by environment:** no Android SDK, adb, emulator or device; Android export is not device testing; STT needs a development build with `expo-speech-recognition` (Expo Go shows NOT_CONFIGURED); Hindi/Marathi voices depend on device TTS data; free-form answers limited without a configured LLM provider |
| Web integration tests / Playwright | PLANNED | Manual browser verification recorded in Milestone B report; no Playwright dependency or CI web test job yet | Automated Playwright suite and CI job in Milestone J |
| Web accessibility audit | PARTIALLY IMPLEMENTED | Labels, aria-current/aria-label, focus-visible styles, confirmation dialogs, responsive mobile menu verified at 390 px; no formal audit | Full accessibility audit and automated checks in Milestones C/J |

## 4. Advanced intelligence capabilities

| Capability | Status | Evidence | Gap / next step |
| --- | --- | --- | --- |
| PULSE AI text assistant | IMPLEMENTED AND TESTED (logic); runtime blocked; provider NOT_CONFIGURED | `server/src/modules/assistant/*` mounted at `/api/v1/assistant`; grounded deterministic replies from read-only tools; verification pass: **91 DB-free tests pass across 6 files**; server typecheck/build pass; web + mobile build-verified | **Blocked by environment:** PostgreSQL/Docker missing so no live API, browser flow or real DB-backed tool run; no Android device; no real LLM provider; no write actions |
| Optional AI provider adapter (OpenAI-compatible) | IMPLEMENTED AND TESTED WITH FAKE FETCH; provider NOT_CONFIGURED | `provider.ts`: config resolver, NOT_CONFIGURED provider, strict-plan/compose adapter with timeout, degraded fallback; 10 provider tests incl. missing API key → no HTTP request, invalid output, HTTP/network/timeout, secret safety | No live provider call verified; needs user-approved credentials; only `openai-compatible` supported |
| Multi-agent orchestrator (A–G specialist agents) | IMPLEMENTED AND TESTED | `agents.ts` registry (A emergency, B hospital, C blood_bank, D donor, E network, F admin, G general), deterministic router, engine orchestration; 45 engine tests incl. exact operational questions for patient, donor, hospital staff, blood bank staff and administrator | One agent per turn; no cross-agent chaining; LLM plan validated against deterministic allowlist; admin phrase "Show pending facility verifications." routing fixed in verification pass |
| Secure AI tool/DB retrieval with RBAC and facility scope | IMPLEMENTED AND TESTED (registry/tools); live DB runtime blocked | `tools.ts` closed registry with 13 read-only tools mapped to existing services; permission + strict schema + timeout + redaction + safe-error checks; 10 tool tests incl. donor cross-target input rejection; patient/donor denial tests | Read-only projections only; no write tools; handlers calling Prisma-backed services are runtime-unverified because PostgreSQL is unavailable |
| AI conversation history and user privacy controls | IMPLEMENTED AND TESTED (store contract + HTTP); live DB runtime blocked | `AiConversation`/`AiMessage` migration; owner-scoped list/get/message/hard-delete via `conversations.ts`; redacted stored text/title; explicit increasing message timestamps + id tie-break; 5 store contract tests + HTTP isolation tests | Migration apply/status/drift and live Prisma queries blocked by environment; no rename/regenerate/export |
| AI report generation and operational summaries | PLANNED | No report or AI module | Milestones D/G |
| PULSE Voice AI (STT, TTS, microphone consent, interruption, playback, multilingual voice, privacy) | IMPLEMENTED AND TESTED (logic with mocks, 42 new tests); browser/device runtime **blocked by environment**; server STT/TTS **provider not configured** | `server/src/modules/assistant/voice.ts` (provider contracts, NOT_CONFIGURED server providers, language resolver, limits, audio session manager, `GET /assistant/voice/status`); `src/features/assistant/VoicePanel.tsx` + `src/features/assistant/voice/*` (Web Speech API adapters + pure core); `mobile/src/features/assistant/voice/*` (`expo-speech` TTS, lazy `expo-speech-recognition` STT, pure core); `android.permission.RECORD_AUDIO` + config plugin in `mobile/app.json`; 133 DB-free tests pass | **Blocked by environment:** no browser run (PostgreSQL/Docker missing) and no Android device/emulator; real microphone/speaker, speech accuracy and Hindi/Marathi voices are runtime-unverified; no paid provider or account; no audio upload/storage; no voice write actions (text chat always works) |
| Multilingual PULSE AI (Hindi, English, Marathi, more) | PARTIALLY IMPLEMENTED AND TESTED (text + voice routing foundation) | `safety.ts` `detectLanguage` (Devanagari + Latin hints), engine/HTTP language tests (incl. Hindi/Marathi replies and history language preservation); voice language resolver supports `en`/`hi`/`mr` locales and mixed Hindi-English foundation in server + web + mobile cores with mock provider wiring | Data list headings still English; needs native review; speech recognition/pronunciation accuracy for en/hi/mr and mixed speech is not tested; real browser/device language UI not runtime-tested; more languages not claimed |
| Network Intelligence analytics and network reports | PARTIALLY IMPLEMENTED | Verified directory + aggregate availability API; no analytics/reports | Milestone G |
| Facility status monitoring and onboarding workflow | PARTIALLY IMPLEMENTED | Registration, pending/verified states, verification queue | Operational status dashboard/monitoring planned in G |
| Resource Router (recommendations, human-approved transfers) | PLANNED | No recommendation code | Milestone I |
| PULSE Predict (demand, shortage, expiry, trends) | PLANNED | `Prediction` model + enums only; no Python service or API | Milestone H |
| Model versioning, evaluation, confidence, drift monitoring | PLANNED | No model code or evaluation data | Milestone H |
| PULSE TrustGuard rule engine and risk scoring | PARTIALLY IMPLEMENTED | Duplicate SOS rule writes `TrustFlag` (`DUPLICATE_REQUEST`) | More rules, scoring, queue, review history in H |
| TrustGuard admin review queue and investigation history | PLANNED | `TrustFlag` review fields exist; `flags.review` permission seeded; no endpoints/UI | Milestone H |
| Care Journey (profile, history, timeline, documents, reminders) | PARTIALLY IMPLEMENTED | Patient profile in schema; SOS history/timeline via requests; donor history/card; no care timeline/documents/reminders | Milestones B/I/J |
| Digital Twin simulation | PLANNED | No simulation code, tables or UI | Milestone I |
| Document upload, OCR, classification, metadata extraction | PLANNED | `VerificationRecord.documentRefEncrypted` text reference only | Milestone I |
| Document verification workflow and expiry reminders | PARTIALLY IMPLEMENTED | Manual facility verification exists; no documents, OCR, access log or reminders | Milestone I |
| PULSE Command Center | PARTIALLY IMPLEMENTED | Admin APIs (users, verification) and mobile admin overview; no global dashboard/alerts/reports/health view | Milestone G |
| Community Connect (campaigns, camps, volunteers, awareness) | PLANNED | `DonationCampaign`, `CampaignRegistration` models exist; no APIs/UI | Milestone J |
| Real-time updates (Socket.IO) | PLANNED | No socket dependency or server | Milestone F |
| Background workers (BullMQ/Redis) | PLANNED | Redis in Compose and `REDIS_URL` env only; no code | Milestone F |
| Notification outbox and delivery adapters | PARTIALLY IMPLEMENTED | `Notification` rows created as `QUEUED`; `Notification`/`PushDevice` models exist | No sender, retry worker, provider adapters or push registration; Milestone F |
| In-app/email/SMS/push delivery | PLANNED | No provider code; no real notifications sent | Milestone F; push delivery blocked on FCM/device |

## 5. Testing, docs and delivery

| Capability | Status | Evidence | Gap / next step |
| --- | --- | --- | --- |
| API automated tests | IMPLEMENTED | 11 files, 117 tests passing at `5daf15b` (Vitest + Supertest, real PostgreSQL test schema) | Add tests for every new module |
| Mobile typecheck and bundle export | IMPLEMENTED | `npm run typecheck`, Expo export web + Android pass | No component/E2E tests yet |
| Web build and lint | IMPLEMENTED | `tsc -b && vite build` and `oxlint` pass, 0 errors / 39 warnings | Warnings remain; no unit/E2E tests |
| CI pipeline | IMPLEMENTED | `.github/workflows/ci.yml`: web, API, mobile jobs; OpenAPI and token diff checks | Add Python, Redis worker and E2E jobs with later milestones |
| OpenAPI specification | IMPLEMENTED | `docs/openapi.json` v0.5.0, 74 paths / 84 operations | Update in every API milestone |
| Architecture, API, DB, security, design docs | IMPLEMENTED | `docs/ARCHITECTURE.md`, `API.md`, `DATABASE.md`, `SECURITY.md`, `DESIGN_SYSTEM.md` | This expansion adds the 5 Milestone A docs |
| Milestone A audit/architecture docs | IMPLEMENTED | This commit adds `MASTER_PRODUCT_VISION.md`, `ADVANCED_FEATURES_ARCHITECTURE.md`, `AI_SYSTEM_ARCHITECTURE.md`, `IMPLEMENTATION_ROADMAP.md`, `FEATURE_STATUS_MATRIX.md` | Keep updated each milestone |
| External provider costs | BLOCKED | No paid service approved or purchased | Needs explicit user approval before any paid provider |

## 6. Summary notes

- The strongest real layer today is the API and database: auth/RBAC, SOS/matching, donor self-service, facilities, inventory, transfers and verification have integration tests.
- The Android app covers the core journeys, account/session management, facility profile/staff and admin user management, and shares the design system. Milestone C changes are build-verified only: native device/emulator testing and push are not done.
- Milestone B replaced the web demo layer with live API-backed screens; remaining web gaps (tests, Playwright, some profile/directory endpoints) are listed in `WEB_INTEGRATION_MATRIX.md`.
- Every advanced capability in directive sections 3–16 is either PLANNED or has only a schema/base fragment, except the Rescue Chain, Network Intelligence, TrustGuard and document verification pieces marked PARTIALLY IMPLEMENTED above. No advanced UI is counted as complete.
- Synthetic demo UI exists only in the legacy web demo screens. It must stay labelled until replaced and must never be connected to a claim of live data.
