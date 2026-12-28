# PULSE CONNECT — Implementation Roadmap (Advanced Expansion)

Status: Milestone A planning document, updated after Milestone H (Document Intelligence), Milestone I (Real-time Healthcare Network) and Milestone J (Digital Twin, Resource Router, Community Campaigns and Healthcare Command Center; documentation recovered from the archived local commit against the authoritative remote implementation)
Date: 2026-12-27  
Baseline: `development` at `2681a81` (Milestone G)  
Related: [`MASTER_PRODUCT_VISION.md`](MASTER_PRODUCT_VISION.md), [`ADVANCED_FEATURES_ARCHITECTURE.md`](ADVANCED_FEATURES_ARCHITECTURE.md), [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md), [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md), [`DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`](DOCUMENT_INTELLIGENCE_ARCHITECTURE.md), [`PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md`](PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md)

## 1. Delivery rules

- Work continues on `development`. Never push to `main`.
- Preserve Phases 1–6 and all working endpoints/screens.
- One milestone per commit (or a small sequence of commits for that milestone). Each milestone is pushed to `origin/development` only after its checks pass.
- Implement real behaviour with tests. A UI screen alone does not complete a milestone.
- Add a database migration only when the milestone needs it. Keep changes additive.
- Update `docs/API.md`, `docs/openapi.json`, architecture docs and `README.md` in the same milestone.
- No public deployment, paid service, paid AI key or real notification sending without explicit user approval.
- Each milestone report uses the 11 points requested in the directive (present before, new work, files, APIs, DB changes, security controls, automated tests, manual checks, external dependencies/costs, limitations, git status).

## 2. Dependency order and status

| Milestone | Name | Status at start of expansion | Depends on | Planned output |
| --- | --- | --- | --- | --- |
| A | Audit, architecture and design system | **In progress — these documents** | Phases 1–6 | Audit + 5 docs + design-system gap review |
| B | Complete web API integration and UI verification | **Implemented** (Playwright deferred to J) | A | Modular live web app, remove `@ts-nocheck`, browser-verified flows |
| C | Android foundation and core user journeys | **Milestone C mobile increment implemented (build-verified); device run and push blocked** | A | Full mobile parity, Android test evidence, deep links, AI entry |
| D | PULSE AI conversation engine and secure tools | **Milestone D implemented and verified (91 DB-free tests); browser/DB/device runtime blocked by environment; provider NOT_CONFIGURED** | B/C (at least one client), A | Assistant module in the Node API + read-only tools + conversation history + optional provider adapter; no separate Python service |
| E | Voice and multilingual interaction | **Milestone E implemented on `development` (133 DB-free tests pass, 42 new voice tests); browser/device runtime blocked by environment; server STT/TTS provider NOT_CONFIGURED; LLM provider NOT_CONFIGURED** | D | Platform STT/TTS adapters (web Web Speech API, Android Expo speech modules), push-to-talk voice UX, shared assistant conversations, multilingual voice resolution, privacy/safety controls and tests; no server audio handling |
| F | TrustGuard AI (security and fraud intelligence) | **Milestone F implemented on `development` (153 DB-free tests pass, 20 new TrustGuard tests); browser/device/DB runtime blocked; advisory only, human review required, no automatic enforcement** | D, existing records/tables | Modular read-only detection rules, explainable risk scoring, admin review queue with audit history, web/Android admin review UI, read-only permission-gated AI summary; no automatic ban/reject/clinical decision |
| G | Predictive Intelligence | **Implemented on `development` at `2681a81` (183 DB-free tests); browser/device/DB runtime blocked; forecasts unvalidated and advisory** | D, data from existing tables | Deterministic statistical forecasts, history snapshots, web/Android dashboards, three read-only AI tools |
| H | Document Intelligence | **Implemented on `development` (214 DB-free tests, 31 new); OCR/AI summary provider NOT_CONFIGURED; browser/device/DB runtime blocked** | existing storage/encryption/auth architecture | Secure encrypted storage, validation, classification and extraction provider interfaces, OCR/summary interfaces, consent sharing, versions, processing history, retry, deletion/retention, web/Android screens with upload, four read-only AI tools |
| I | Real-time Healthcare Network | **Implemented on `development` (249 DB-free tests, 35 new); browser/device/live PostgreSQL/Redis runtime blocked; push provider NOT_CONFIGURED** | existing API, mobile, notification rows | Authenticated WebSocket transport with scoped channels, live SOS/network events, notification centre, background jobs with retries/dead-letter, web/Android live integration, read-only AI operational status |
| J | Digital Twin, Resource Router, Community Campaigns and Command Center | **Implemented on `development` (backend, web/Android screens, four read-only AI tools; OpenAPI/docs recovered); live PostgreSQL/browser/device runtime blocked** | F, D, G/H | Simulation engine, advisory router, campaigns, aggregate Command Center |
| J | Community Connect, full testing and security audit (remaining scope) | **Partially delivered: consent-based campaigns and Command Center implemented; care journey, full E2E/security audit and pilot items remain** | All | Campaigns, E2E, security audit, pilot checklist |

Milestones can overlap in research, but code order follows the dependency column. Milestone F was delivered as TrustGuard AI on 2026-12-25. Real-time notifications, Socket.IO and background workers (previously listed under F) are deferred and were not started; FCM push delivery remains blocked on device and credential approval.

## 3. Milestone A — Audit, architecture and design system

**Goal:** establish an evidence-based baseline and architecture before adding features.

Work items:

- [x] Inspect Git state, branches and latest commits.
- [x] Inspect API routes, schema, seed, auth/RBAC, tests, migrations, docs and CI.
- [x] Inspect web and mobile clients, demo-only code and reusable components.
- [x] Write the five Milestone A documents.
- [x] Review the existing design system (`docs/DESIGN_SYSTEM.md`, Phase 6 tokens and mobile primitives); note gaps for later milestones.

Outputs:

- `docs/MASTER_PRODUCT_VISION.md`
- `docs/ADVANCED_FEATURES_ARCHITECTURE.md`
- `docs/AI_SYSTEM_ARCHITECTURE.md`
- `docs/IMPLEMENTATION_ROADMAP.md`
- `docs/FEATURE_STATUS_MATRIX.md`

Design-system review result:

- Existing: shared tokens (`design/tokens.json`), web CSS tokens, mobile theme, typography, spacing/radius/motion, light/dark themes, 10 mobile UI primitives, loading/error/empty/offline/synthetic/live states.
- Gaps for later milestones: no chat/voice components, no data-table/chart/report components for Command Center or Predictive UI, no document upload/review components, legacy web screens do not fully use shared classes, and web has no component test setup. These are added inside the milestones that need them (B, D, E, G, I).

Database changes: none.  
API changes: none.  
Tests: none added in A; baseline checks from `5daf15b` remain valid (server typecheck/build, 117 tests, mobile typecheck + web/android export, web build/lint, token and OpenAPI diff checks).  
Exit criteria: all five documents exist and match the code; audit findings are listed with statuses; no runtime behaviour changed.

## 4. Milestone B — Complete web API integration and UI verification

**Goal:** make the web app a real role-based client of the existing API, not a demo layer beside it.

Status: **Implemented on `development`** (see `docs/WEB_INTEGRATION_MATRIX.md`). All live screens use the shared session and real API data. Playwright automation and the CI browser job are deferred to Milestone J; this milestone was verified with manual browser flows against the local API.

Prerequisites: A.

Work items:

1. [x] Inspect `src/App.tsx` (single file, `// @ts-nocheck`) and split it into feature modules under `src/features/` with TypeScript enabled. Remove `@ts-nocheck`.
2. [x] Replace in-memory demo screens with live API-backed screens:
   - [x] Unified login/register with real `/auth` endpoints and route guards.
   - [x] Overview/home dashboard from role-scoped endpoints.
   - [x] Blood requests list and detail from `/requests` (reuse `SosLive` pieces).
   - [x] Receiver request form through `POST /requests` with validation and idempotency.
   - [x] Donor profile from donor and match APIs; fake donor network/tracked donors removed.
   - [x] Verified hospitals from `/hospitals`; facility network/transfers remain in `OrgLive` for authorized staff.
   - [x] Admin users/facility verification views from `/admin` endpoints.
   - [x] Pulse Assist: false "AI service ready" claims removed; honest planned placeholder shown until Milestone D.
3. [x] Remove fake counters, hardcoded names and fake notifications. Label remaining synthetic records explicitly.
4. [x] Complete state handling: loading, empty, error, success, permission denied, verification pending, synthetic and live labels.
5. [ ] Add web tests: unit tests for client/auth helpers and Playwright smoke tests for login, SOS creation, request detail and role guards. Add to CI. (Deferred to Milestone J; manual browser verification recorded for B.)
6. [x] Verify existing web styling and dark mode after migration; extend shared design-system classes where needed.

Likely APIs: mostly existing; small read-model additions only if a screen cannot be built from current endpoints (for example an admin summary endpoint).  
Database: none expected.  
Exit criteria: no `@ts-nocheck` in live web code; no fake live data on API-backed screens; web build/lint/tests pass; Playwright smoke passes against local API; screenshots recorded.

## 5. Milestone C — Android foundation and core user journeys

**Goal:** close the remaining mobile gaps on top of Phase 6.

Status: **Milestone C mobile increment implemented on `development`; build-verified only** (see [`ANDROID_INTEGRATION_MATRIX.md`](ANDROID_INTEGRATION_MATRIX.md)). Expo Doctor passes 20/20; mobile typecheck, Android Hermes bundle export and web export pass. No Android emulator/device exists on the build machine, so native run evidence is still missing. Push notifications remain blocked.

Present at baseline: Expo SDK 58 app, Expo Router, secure login/session, workspace navigation, patient SOS/requests/discover, donor home/card/privacy/matches, hospital requests/transfers, blood bank inventory/transfers, admin verify, account/theme/offline banner. Verified only by typecheck, Expo web preview and Android bundle export. No native device run.

Milestone C increment delivered (no backend or schema change):

1. [x] Central client hardening: 20 s timeout, single-flight refresh, refresh outcome triage (invalid vs network), one-shot session-expired event, logout timeout, typed `OfflineError`.
2. [x] Auth flows: dedicated pending-verification screen, `ACCOUNT_UNVERIFIED` routing, registration to pending, identifier prefill, session-ended warning, session restore and logout.
3. [x] Account screen: display-name edit via `PATCH /users/me`, active sessions list with revoke-one and sign-out-all confirmations, honest notification status, workspace/appearance controls.
4. [x] Facility management: hospital and blood-bank profile view/edit (`GET/PATCH` own facility, validation, confirmation) and staff list/link/deactivate/reactivate gated by staff-manage permissions; self-link prevented.
5. [x] Admin user management: permission-gated screen with cursor paging, search/status filter, status changes and multi-role editor using existing `/admin/users` endpoints; self account read-only.
6. [x] Notifications boundary: honest `NOT_CONFIGURED` capability module and UI card; deferred notifications backend requirements documented; no push library, fake delivery or tokens.
7. [x] Network/stale-data wording on primary screens; offline banner and online-only SOS creation; no automatic replay of emergency writes.
8. [x] Expo diagnostics: removed invalid SDK 58 config fields, moved splash to `expo-splash-screen` plugin, aligned patch versions, set `allowBackup: false`; `expo-doctor` 20/20.

Remaining work / gates:

1. [ ] Run the app on a real Android emulator/device; fix native issues (fonts, safe areas, keyboard, back button, deep links). **Blocked:** no Android SDK/adb/emulator/device on this machine.
2. [ ] Deep links: map `pulseconnect://` links and Expo Router paths for request detail, donor match and transfer notifications; validate IDs and authentication. **Partial:** login/pending route parameters exist; notification-link handling needs F and a device run.
3. [ ] Notifications: add push device registration API and Expo notification handling (depends on F provider/credentials; in-app notification list can land before push). **Blocked on deferred notifications/background work and push provider credentials.**
4. [ ] Add PULSE AI and voice entry screens after D/E, reusing shared UI primitives. **Deferred:** D/E are out of Milestone C scope.
5. [ ] Accessibility pass: labels, contrast, touch targets, screen-reader focus order; test on Android. **Not done:** no device/screen-reader test; shared primitives keep labels/hints.
6. [ ] Align any remaining mobile flows with B/D (for example care timeline, report links). **Deferred:** no new API exists.
7. [ ] Android build profile and CI export check remains; EAS/Play Store publish is a separate approval gate. **Not started:** no EAS project or credentials; no publish.

Database/API: push device registration (`PushDevice` model exists), `GET /notifications` and read endpoints planned in F.  
Exit criteria: native run evidence on an emulator/device; manual test list for each role; no password/token in plain storage; export and typecheck pass; unresolved device limits reported honestly. **Status:** all criteria pass except native run evidence, which is blocked by missing hardware/SDK.

## 6. Milestone D — PULSE AI conversation engine and secure tool integration

**Goal:** a real, grounded text assistant with conversation history and permission-safe tools.

Status: **Milestone D implemented on `development`; verification and stabilization pass completed on 2026-12-24** (see [`PULSE_AI_ARCHITECTURE.md`](PULSE_AI_ARCHITECTURE.md), [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md)).

Verification pass outcome: 91 DB-free assistant/store tests pass (up from 74; 2 defects fixed: admin "pending facility verifications" routing and role-list rendering; message ordering hardened with explicit timestamps + id tie-break). Server typecheck/build, web build/lint, mobile typecheck, Expo Doctor 20/20 and Android export pass. **Blocked by environment:** no local PostgreSQL service, Docker engine or `psql`, so migration apply/status/drift, full API integration tests and browser flows could not run; no Android SDK, adb, emulator or device, so Android runtime verification could not run. **Provider not configured:** `NOT_CONFIGURED` remains; no key, account or paid service was added. Web and Android assistant UIs are **implemented but runtime-unverified**.

Prerequisites: B or C client, A architecture.

Architecture decision: no separate `ai-service/` Python process was created. The Milestone A plan assumed FastAPI, but the directive requires avoiding unnecessary microservices and the platform already runs Node.js 22 + Express 5 + TypeScript + Zod with one Prisma client, auth/RBAC layer and audit log. The orchestrator, agents, tools, provider adapter and safety checks therefore live in `server/src/modules/assistant/`. A Python speech service remains an option for Milestone E if voice adapters need it.

Work items delivered:

1. [x] Assistant orchestration in the API (`server/src/modules/assistant/`): safety check, language detection (en/hi/mr), deterministic router, planner validation, JSON tool planning, deterministic grounded templates and optional provider adapter. (The separate FastAPI `ai-service/`, `/v1/plan`, `/v1/respond` and `AI_SERVICE_TOKEN` were not needed; auth uses the existing Bearer/RBAC middleware.)
2. [x] Agents A–G (emergency, hospital, blood_bank, donor, network, admin, general) as independently testable definitions with tool allowlists and permissions; read-only and single-agent per turn.
3. [x] Deterministic fallback composer/templates so the assistant works without any LLM key and labels every reply `DETERMINISTIC` + `NOT_CONFIGURED`.
4. [x] Optional provider adapter (`openai-compatible` only when `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_PROVIDER_API_KEY`/`LLM_API_KEY` are set). Partial config stays `NOT_CONFIGURED`; failures/policy blocks return `DEGRADED` and fixed grounded text.
5. [x] Additive migration `20261223120000_add_ai_conversations` for `AiConversation` and `AiMessage`.
6. [x] Endpoints mounted at `/api/v1/assistant`: `GET /status`, `GET/POST /conversations`, `GET/DELETE /conversations/:id`, `POST /conversations/:id/messages`. Regenerate was not required and is not implemented.
7. [x] Tool registry with 22 read-only tools mapped to existing services (13 at Milestone D; Milestone F added `get_trustguard_summary`; Milestone G added three predictive tools; Milestone H added four document tools incl. `get_document_status`; Milestone I added `get_operational_status`); permission, strict input schema, timeout, ownership/scope via services, output redaction, safe errors and metadata-only audit (`AI_TOOL_CALLED`). No write tools.
8. [x] Output policy check, emergency guidance, source/as-of footer, provider status label and `synthetic` flag (always false for real replies).
9. [x] Web chat UI (`src/features/assistant/AssistantLive.tsx`) and Android chat screen (`mobile/src/features/assistant/AssistantScreen.tsx`, route `/app/assistant`, home entry card): conversation list/new/delete, message thread, agent/provider/tool/source badges, loading/error/empty states, starter prompts, role-aware prompts, suggested-action navigation, delete history, offline-safe mobile sends.
10. [x] Safety and grounding tests (`server/npm run test:unit`, DB-free): **91 tests across safety, conversations store, provider, tools, engine and HTTP router** — permission matrix, cross-user isolation, tool-only facts, refusal list, clinical safety, injection, redaction, tool timeout, provider errors, rate limit, write refusal, audit-without-content, multilingual, exact operational questions and store ordering. Synthetic fixtures only.
11. [x] OpenAPI updated to 0.6.0 (`docs/openapi.json`); architecture, agent/tool matrix, security/safety, feature matrix and README updated.

Remaining / blocked in D:

1. [ ] Live PostgreSQL migration apply/status/drift, existing API integration suites and browser flow of the assistant: **blocked by environment** — no local PostgreSQL service or Windows service exists, 127.0.0.1:5432 refuses connections, Docker engine is unavailable and `psql` is missing. The full `npm test` stops at `globalSetup`. No reset/drop was attempted.
2. [ ] Real LLM provider verification: **not done (provider not configured)** — no credentials and no paid account allowed; provider stays `NOT_CONFIGURED`.
3. [ ] Android device/emulator run of the assistant screen: **blocked by environment** — no Android SDK, adb, emulator or device; typecheck, Expo Doctor 20/20 and Android export pass only and are not device evidence.
4. [ ] Write tools and write-confirmation cards: **explicitly out of D**. Data-changing intents return navigation guidance only.
5. [ ] Voice/STT/TTS and full translation review: **Milestone E**.

No write tools in D. Data-changing intents return navigation or "use the request form" guidance.  
External dependencies: none required; optional LLM provider key needs user approval (not configured).  
Exit criteria status: API DB-free unit/HTTP/store tests pass (91/91); DB-backed integration tests and browser/device evidence are blocked by local infrastructure; unauthorized users are refused; no AI service DB access; docs/OpenAPI updated.

## 7. Milestone E — Voice and multilingual interaction

**Goal:** safe voice conversation in Hindi, English and Marathi on top of the existing PULSE AI text assistant.

Status: **Milestone E implemented on `development` on 2026-12-24** (see [`PULSE_VOICE_AI_ARCHITECTURE.md`](PULSE_VOICE_AI_ARCHITECTURE.md), [`VOICE_PROVIDER_MATRIX.md`](VOICE_PROVIDER_MATRIX.md), [`VOICE_PRIVACY_AND_SECURITY.md`](VOICE_PRIVACY_AND_SECURITY.md)). Verification snapshot: 133 DB-free tests pass across 8 files (42 new voice tests); server typecheck/build, web build/lint, mobile typecheck, Expo Doctor 20/20 and Android export pass. **Blocked by environment:** no browser runtime evidence (no PostgreSQL/Docker, API cannot start) and no Android device/emulator evidence (no SDK/adb/device). **Provider not configured:** server STT/TTS remain `NOT_CONFIGURED`; no account, key or paid speech service was added. Real browser/device speech and recognition accuracy are **implemented but runtime-unverified**.

Work items and outcome:

1. [x] Language layer: existing `detectLanguage` + new server/client `VoiceLanguageResolver` supporting `en`/`hi`/`mr` locales and mixed Hindi-English foundation; tests in both server and client cores. No new language claimed beyond en/hi/mr.
2. [x] STT/TTS provider interfaces: `SpeechToTextProvider`, `TextToSpeechProvider`, `AudioSessionManager`, `VoiceLanguageResolver`; web platform Web Speech API adapters, Android `expo-speech-recognition` (STT) and `expo-speech` (TTS) adapters; server providers intentionally `NOT_CONFIGURED`; no audio upload endpoint.
3. [x] Voice UI state machine: idle, listening (pulse/animation, indicator, elapsed timer, max 30 s), review (editable transcript, Send/Cancel), speaking/paused, cancelled, error/retry; text fallback always present. Microphone released on stop, tab hide/pagehide or app background and on unmount.
4. [x] Voice uses the existing assistant API and read-only tools only: shared conversations, RBAC, audit without content, medical safety refusals. Write intents stay navigation guidance; no voice command executes a write. Future write actions need explicit confirmation (not in E).
5. [x] Server surface kept to read-only status: `GET /api/v1/assistant/voice/status` + `voice` block in `/assistant/status`; no `/transcribe` or synthesis endpoint, so no audio is accepted or retained by the server.
6. [x] Tests (42 new, deterministic mocks only): permission denied/granted, STT/TTS not configured, STT/TTS success/failure, unsupported language, Hindi/Marathi/English/mixed transcription wiring, empty transcript, recording cancellation, playback pause/resume/stop/cancel, timeout/network, conversation integration, unauthorized tool requests, medical safety refusal, audio cleanup, no background recording, rate limit, audit without transcript.
7. [x] Privacy/consent text and disclosure in web and Android voice UIs; `VOICE_PRIVACY_AND_SECURITY.md`, `VOICE_PROVIDER_MATRIX.md`, `PULSE_VOICE_AI_ARCHITECTURE.md`; OpenAPI, feature matrix and README updated.

External dependencies / blockers: PostgreSQL/Docker not available locally (no browser/API runtime check, full integration suite still blocked); no Android SDK/adb/emulator/device (no device runtime check); platform speech services may be cloud-based and their accuracy/voices vary by browser/device; Android STT needs a development build (not Expo Go); optional paid server STT/TTS is not enabled without explicit approval.  
Exit criteria status: text fallback works in builds and tests; voice logic works through tested adapters with mocks; consent, cancel, cleanup and failure paths are covered by tests; no continuous or background recording; real browser/Android runtime evidence remains blocked by environment. Milestone F was not started at the time of Milestone E (later delivered as TrustGuard AI).

## 8. Milestone F — TrustGuard AI (implemented as advisory human review)

**Goal:** explainable security and fraud-intelligence signals for human administrators, with no automatic punishment.

Prerequisites: existing database records, auth/RBAC/audit (Phases 3–4), existing admin console. Milestone G was not started.

Status: **implemented and tested at logic/HTTP level** on `development` (commit after `6ec7aef`); browser, Android device and live PostgreSQL runtime checks are blocked by environment.

Work items:

- [x] Existing data audit: reused `TrustFlag` and `AuditLog` with no schema migration; no new environment variables; preserved Milestone C `DUPLICATE_REQUEST` flags and all earlier milestones.
- [x] Modular read-only rules in `server/src/modules/trustguard/rules.ts` (version `trustguard-rules-v1`): suspicious account activity (failed logins/lockout), unusual login/session activity (hashed IP diversity/session volume from `RefreshToken`), suspicious SOS request patterns (request volume/duplicate-suspect requests), duplicate donor activity signals (same-date donation records/rapid accepts; never clinical eligibility), abnormal blood-bank inventory activity (quarantine/discard, reservation release and rapid unit-add audit actions per bank).
- [x] Explainable risk scoring: per-rule highest contribution, capped sum 1.0, severity thresholds 0.35/0.60/0.85, advisory recommendation, reasons + safe evidence, `advisoryOnly: true`, `automaticAction: 'NONE'`, `enforcement: 'HUMAN_APPROVAL_REQUIRED'`.
- [x] Admin review queue APIs under `/api/v1/admin/trust-guard`: overview, rules, scan (per-admin rate limit), cursor list with strict filters, detail with safe subject summary and audit investigation history, review, on-demand account risk. All routes require authentication and `flags.review`; facility staff are denied and cannot cross facility boundaries.
- [x] Human review workflow: `START_REVIEW`, `ESCALATE`, `CONFIRM`, `CLEAR_FALSE_POSITIVE`, `REOPEN`; notes 3–600 characters mandatory; invalid transitions 409; flag update + audit insert in one transaction; false-positive handling with suppression inside the rule window; every decision audited with previous/new status and notes. TrustGuard code has no enforcement endpoint and never calls user/request/session/inventory updates.
- [x] Privacy/minimisation: no patient/donor contact or clinical fields in rules or outputs; raw `TrustFlag.details` never returned; detail exposes only safe account id/status/created and request code/type/status/priority/created; no raw IPs/user agents in flags; review history exposes safe fields only.
- [x] Web admin UI: TrustGuard AI tab in `AdminConsole.tsx` + `TrustGuardPanel.tsx` (overview cards, rule catalogue, scan confirmation, backend filters, queue, detail/reasons/evidence/history, transition-limited decision form with required notes, false-positive/reopen support).
- [x] Android admin UI: `mobile/src/features/admin/TrustGuardScreen.tsx` + route `/app/trustguard` + AdminHome entry for `flags.review` (summary cards, scan confirmation sheet, status chips, queue cards, detail/history, decision chips, notes prompt sheet).
- [x] PULSE AI integration: 14th read-only tool `get_trustguard_summary` (`flags.review`), admin agent allowlist, deterministic routing; aggregate counts only (no subjects/evidence/notes); ban/suspend and flag-review wording returns navigation guidance only; AI cannot enforce or decide flags.
- [x] Tests (20 new, synthetic fixtures + fake Prisma only): every rule threshold/false positive, per-bank isolation, scoring boundaries/cap, scan dedupe/audit/no enforcement, legacy flag explanation, 401/403 for seven non-reviewer roles including facility admins, admin access, full review transitions, notes validation, false-positive/reopen, 7-decision audit history, safe detail, queue filters/cursor, risk view, scan rate limit, AI summary permission and aggregate-only checks.
- [x] Docs/OpenAPI: `docs/TRUSTGUARD_AI.md`, regenerated `docs/openapi.json` v0.6.0 (86 paths / 98 operations), updated `FEATURE_STATUS_MATRIX.md`, `AI_AGENT_TOOL_MATRIX.md`, `AI_SECURITY_AND_SAFETY.md`, `PULSE_AI_ARCHITECTURE.md`, `API.md` and README.

External dependencies / blockers: no PostgreSQL/Docker → API/browser runtime, full integration suite and live Prisma TrustGuard queries were not run; no Android SDK/adb/device → UI is build/typecheck only; no real production abuse data → thresholds are synthetic heuristics with no accuracy claim; scan is manual and bounded (no worker/scheduler); no paid services or credentials used.  
Exit criteria status: real, tested rules and human-reviewed queue work through APIs and builds; automatic enforcement, auto-ban, SOS auto-rejection and clinical decisions are explicitly absent and tested; live runtime evidence remains blocked by environment.  
Deferred to later work (not started): real-time notifications, Socket.IO, outbox delivery, BullMQ/Redis workers (previously listed under Milestone F).

## 9. Milestone G — Predictive Intelligence (delivered)

**Delivered in Milestone G:** the Predictive Intelligence Engine and forecasting module. It was built inside the existing backend as `server/src/modules/analytics/*` (pure calculations, service, strict schemas, permission-protected router), with `/api/v1/analytics` APIs for overview, blood demand, inventory depletion, hospital demand, donor availability, emergency demand, forecast detail and authorized history. It adds a web Predictive Intelligence dashboard, an Android `/app/predictive` screen, three read-only PULSE AI tools (`get_predictive_overview`, `get_blood_demand_forecast`, `get_inventory_forecast`) and the docs `PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md`, `FORECASTING_METHODS.md` and `PREDICTION_DATA_LIMITATIONS.md`. Forecasts are deterministic (`pulse-forecast-v1`), need 14 complete history days, mark insufficient data and missing inventory, use the existing `Prediction` model for snapshots, and never change operations. Snapshot: 183 DB-free server tests pass. Live PostgreSQL, browser and Android-device runtime checks remain blocked by environment.

The command-centre items below remain planned and were **not** delivered in Milestone G.

**Goal (remaining):** professional network analytics and a real admin operations view.

Prerequisites: F for live events (basic read views can start after B), D for AI summaries.

Work items:

1. `analytics` and `reports` modules with scoped read models: facility counts, aggregate component availability, open transfers, request turnaround, donor response times, fulfilment rates, facility status.
2. `GET /network/availability` extension if needed for filters; recommendations deferred to I.
3. Admin command centre endpoints (overview, alerts, system health, report list) with strict admin permissions. Add `audit.read` usage and report exports with CSV injection protection.
4. Web Command Center UI with real charts/tables and state handling; mobile admin overview refresh; optional AI summary from D with source links.
5. TrustGuard summary exists in the admin console from Milestone F; network command-centre panels can reuse aggregate counts only. Advisory TrustGuard flags never become automatic enforcement.
6. Tests for scope, permission, aggregation correctness and export safety.

Database: optional summary/materialized read models only if measured slow; otherwise query real tables.  
Exit criteria: every widget shows real API data; non-admins get 403/404; reports export correctly and are audited.

## 10. Milestone H — Predictive Analytics (TrustGuard delivered in Milestone F)

**Goal:** honest prediction models. TrustGuard AI is no longer part of H; it was implemented as advisory human review in Milestone F.

Status: the forecasting baseline was delivered ahead in **Milestone G** as an in-backend deterministic engine (`pulse-forecast-v1`), not an `ai-service` training pipeline. See [`PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md`](PREDICTIVE_INTELLIGENCE_ARCHITECTURE.md) and [`FORECASTING_METHODS.md`](FORECASTING_METHODS.md). The remaining H items below (real training/evaluation on verified production data, model cards, drift metrics, a separate service) are still planned.

Prerequisites: D (ai-service), data from existing tables; deferred jobs/realtime work is not required for the synthetic prediction baseline.

Work items:

1. Prediction service in `ai-service`:
   - Document datasets/features and synthetic data generation for training/evaluation.
   - Baselines: moving average, seasonal naive, simple regression/gradient boosting where suitable.
   - Output with scope, component, group, horizon, predicted units, shortage risk, confidence/uncertainty, `dataSource` (`SYNTHETIC` initially), model version, explanation and limitations.
   - Model cards, evaluation on time split, model versioning, drift metrics design.
   - `analytics` module prediction endpoints and optional persisted `Prediction` rows.
2. TrustGuard AI was delivered in Milestone F (`docs/TRUSTGUARD_AI.md`): modular rules, risk scoring, admin queue, review history and no automatic enforcement. No TrustGuard work remains in H.
3. UI: prediction panels labelled with data source (`SYNTHETIC` initially), confidence, model version and limitations; no accuracy claim without evaluation output. Admin TrustGuard UI already exists from F.
4. Tests: prediction contract, evaluation fixture, data-source/confidence/limitation display rules, scope/permission. TrustGuard tests exist in the Milestone F DB-free suite.

External dependencies: none for the synthetic prediction baseline. Real-data training waits for verified production data and approval.  
Exit criteria: evaluation report is reproducible; predictions show source/version/confidence and limitations; no automated decision or punishment from predictions.

## 11. Milestone I — Digital Twin, Resource Router, Document Intelligence

**Goal:** simulation, resource recommendations and secure document workflows.

Prerequisites: D, G/H data; deferred notification/background work if needed.

Work items:

1. **Digital Twin:** `simulations` module + `SimulationScenario`/`SimulationRun` migration; deterministic scenario engine reading snapshots only; demand spike, shortage, supply delay, allocation and transfer comparison; simulation dashboards/reports clearly marked `Simulation · synthetic data`; tests prove no operational table writes.
2. **Resource Router:** read-only recommendation endpoint using verified facilities, authorised/aggregate stock, component requirement, transfer status and coarse distance where permitted; ranked options with reasons and disclaimers; staff approve actual transfer via existing `POST /transfers`.
3. **Document Intelligence:** `documents` module + tables; local storage adapter outside web root; upload validation (MIME/size/type), checksum, access logs; OCR/classification job in ai-service via adapter (or disabled with clear state); admin review queue linked to existing verification workflow; expiry reminders via worker; human decision only.
4. UI for documents (upload for facility verification, admin review) and simulations/recommendations; state labels and permission checks.
5. Security tests: unauthorized document access, path traversal, wrong MIME, oversize, review permission, audit rows; simulation isolation; router scope.

External dependencies: OCR stack choice and malware scanning are environment dependencies; no paid storage enabled.  
Exit criteria: no auto-approval of documents; simulations cannot mutate data; transfer still human-approved.

## 11b. Milestone H — Document Intelligence

Status: **Implemented on `development` (214 DB-free tests across 14 files, 31 new document tests); runtime checks blocked by environment.**

Delivered:

1. [x] Additive Prisma migration `20261226120000_add_documents`: `MedicalDocument`, `DocumentVersion`, `DocumentExtraction`, `DocumentShare`, `DocumentAccessLog`, `DocumentType`, `DocumentStatus`.
2. [x] Private `LocalEncryptedDocumentStorage` (AES-256-GCM, opaque keys, outside web root, no public URLs), raw upload with strict size cap, validation against disallowed MIME/type, extension mismatch, double extensions, magic-byte mismatch and malicious active/archive/executable content.
3. [x] Deterministic classification (lab report, prescription, discharge summary, medical certificate, blood report, other) and structured extraction v2 (`pulse-doc-fields-v2`): document date, issuing facility, report type, test names/values/units, explicit reference ranges, missing and uncertain fields; provider interfaces for classification and extraction; no invented values.
4. [x] Provider-independent OCR, classification, extraction and summary interfaces; OCR and AI summary default `NOT_CONFIGURED`; OCR failure status `FAILED` with retry; summaries labelled `DETERMINISTIC` / AI with limitations; `isSummarySafe` blocks diagnosis, prescription, medication recommendation and treatment advice; no clinical decisions.
5. [x] Explicit owner-consent sharing to a user or facility with bounded expiry and immediate revocation; staff access requires `documents.read` + active consent + active staff link; admin also needs consent; unauthorized access returns 404 and is logged.
6. [x] Separate status, extraction and summary endpoints; version history and web version upload; processing status and per-version processing history; metadata-only access log; audit trail; deletion of encrypted bytes with metadata retained and 410 on expired retention.
7. [x] Web screen `src/features/documents/DocumentsLive.tsx` (filters, readable structured fields, processing history, version upload, sharing/consent, error/retry states) and Android screen `/app/documents` (secure upload with `expo-document-picker`, offline banner, category filter, processing history, sharing/consent).
8. [x] Four read-only PULSE AI tools (21 total at Milestone H; 22 after Milestone I adds `get_operational_status`): `get_my_documents`, `get_shared_documents`, `get_document_summary`, `get_document_status`; explains extracted fields, summaries, processing status and missing/uncertain fields; no raw OCR text; write intents blocked.
9. [x] OpenAPI v0.9.0, `docs/DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`, `docs/DOCUMENT_SECURITY_AND_PRIVACY.md`, `docs/OCR_PROVIDER_MATRIX.md`, README, feature matrix, API, AI matrix/safety and env example updated.
10. [ ] Runtime verification against PostgreSQL, browser, Android device and a real OCR provider — **blocked by environment** (no PostgreSQL/Docker, no Android SDK/device, no OCR provider/credentials). Optional anti-malware scanner not integrated.

Details: [`DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`](DOCUMENT_INTELLIGENCE_ARCHITECTURE.md). Milestone I was not started.

## 12. Milestone J — Community Connect, full testing and security audit

**Goal:** community features and launch-readiness evidence.

**Delivered on `origin/development` in Milestone J:** additive migration `20261228120000_add_milestone_j_ecosystem` (`DigitalTwinSimulation`, `SimulationDataMode`, campaign consent fields); `/api/v1/digital-twin` (overview, simulations, detail, compare; labelled `SIMULATED`, no operational writes); `/api/v1/resource-router/recommendations` (advisory only, `automaticAction: "NONE"`, human approval required); `/api/v1/campaigns` (explicit consent with `consentGranted`, `consentVersion`, `consentGrantedAt`, organizer status transitions, attendance status updates, audit history); `/api/v1/command-center/summary` (aggregate-only, TrustGuard summary gated by `flags.review`); four read-only PULSE AI tools (`get_digital_twin_summary`, `get_resource_recommendations`, `get_community_campaigns`, `get_command_center_summary`, 26 total); web and Android screens. Documentation: [`DIGITAL_TWIN_ARCHITECTURE.md`](DIGITAL_TWIN_ARCHITECTURE.md), [`RESOURCE_ROUTER_ARCHITECTURE.md`](RESOURCE_ROUTER_ARCHITECTURE.md), [`HEALTHCARE_COMMAND_CENTER.md`](HEALTHCARE_COMMAND_CENTER.md), [`COMMUNITY_CAMPAIGNS.md`](COMMUNITY_CAMPAIGNS.md). Still not part of the delivered campaign module: care-journey completion, awareness content moderation, notification preference changes, full E2E/security audit and pilot checklist items below. Campaign `confirmedDonations` counts staff-set `ATTENDED` registrations only and is not proof of a blood donation.

Prerequisites: all prior milestones needed for the selected release scope.

Work items:

1. Community Connect: campaigns for verified blood banks/hospitals, public/verified listing, donor registration/attendance, campaign analytics, awareness content with moderation, consent-based communications, preferences. Reuse `DonationCampaign` and `CampaignRegistration`; add fields only if needed.
2. Care Journey completion: patient profile, history/timeline, document links, reminders/preferences, multilingual assistant access.
3. Full test pass: Playwright E2E for critical flows, API integration/unit coverage, Python tests, worker tests; CI covers all jobs.
4. Security audit: dependency audit, SAST, secret scan, OWASP API Top 10 tests, authorization/tenant tests, upload tests, rate-limit checks.
5. Basics load check on SOS creation, matching and AI message path.
6. Documentation: staging guide, backups, monitoring, incident contact, pilot checklist, clinical sign-off record, DPDP review record.
7. Only after approval: staging deployment or Android publishing. No public launch in this milestone by default.

Exit criteria: CI green; no open high/critical security findings in scope; evidence attached; approved pilot checklist; explicit user approval before any public deployment or paid service.

## 13. Cross-cutting risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| AI leaks data across roles/facilities | High | API-owned tool registry + per-tool scope tests + redacted context |
| AI invents live counts or gives clinical advice | High | Tool-only grounding, safety checks, refusal list, output validation, deterministic fallback |
| Web migration breaks existing demo UI | Medium | Replace screen by screen, keep live SOS/Org views stable, build/lint/Playwright at each step |
| Redis/worker complexity | Medium | Outbox idempotency, retries, tests, graceful shutdown, local Redis |
| Push/FCM cannot be verified | Medium | Adapter boundary; in-app realtime first; report blocked status honestly |
| Documents or OCR auto-approve wrongly | High | Human review only; OCR values shown as suggestions; audit |
| Prediction claims without real data | High | `SYNTHETIC` label, model cards, no accuracy claims before evaluation |
| Digital Twin writes real data | High | Read-only snapshot, separate tables, tests block mutations |
| No clinical sign-off | High | Keep rules advisory; block production use of clinical rules until approved |
| No Android device/emulator | Medium | Native testing is a C/F gate; report as blocked until hardware exists |
| Scope too large for one change | High | Milestone-by-milestone commits with exit checks; no milestone marked complete on UI alone |

## 14. Definition of done for every milestone

A milestone is complete only when:

1. Real functionality is merged on `development`.
2. Automated tests cover the new rules and permission paths and pass in CI.
3. OpenAPI and docs are updated and generated files match.
4. Security and privacy controls are implemented and tested.
5. A working demonstration is shown or its evidence is attached.
6. Unresolved dependencies and limitations are stated plainly.
7. Backward compatibility is verified with existing tests.
8. Commit message and report follow the 11-point format; `main` is untouched.


## 11c. Milestone I — Real-time Healthcare Network

Status: **Implemented on `development` (249 DB-free tests across 17 files, 35 new realtime/notification/job tests); browser, Android-device, live PostgreSQL and Redis runtime checks blocked by environment; push provider NOT_CONFIGURED by design.**

Delivered:

1. [x] Additive Prisma migration `20261227120000_add_realtime_notifications_jobs`: `NotificationPreference` and `BackgroundJob` (unique `dedupeKey`, bounded payload/result, retry and lock fields).
2. [x] Authenticated realtime transport on the existing HTTP server (`ws`, path `/api/v1/realtime/ws`): one-time 30 s tickets from `POST /api/v1/realtime/ticket`, ticket consumed before database principal reload (ACTIVE status, current roles/permissions, active staff links), per-user connection cap, heartbeat ping/pong, staleness metadata, closed inbound protocol (`ping`/`ack` only; 3 invalid frames → close 1008), optional Redis pub/sub fan-out (`REDIS_URL`) with in-process fallback, status endpoint and kill switch.
3. [x] Tenant/facility/user-scoped channels (`t:<TENANT_ID>:user|hospital|blood_bank|admin`) with strict event schemas; no patient/donor personal or clinical data in events; duplicate event-id protection; spoofing/invalid input rejected.
4. [x] Live SOS events from the request service: creation, status changes, donor responses, hospital acknowledgement, escalation, cancellation and fulfilment; only authorized recipients; no dispatch claims.
5. [x] Network events: inventory changes and reservation updates (bank channel), transfers (party + admin channels), facility verification changes, operational alerts; existing RBAC and facility isolation preserved.
6. [x] Notification centre APIs under `/api/v1/notifications`: list with unread count, unread-count, read/unread, read-all, preferences (GET/PUT), encrypted push-device records, delivery history, sanitized output. Push/email/SMS provider stays `NOT_CONFIGURED`; such notifications become `FAILED` and never claim delivery.
7. [x] Background job queue/workers/runner: `notification.deliver`, `sos.expire`, `inventory.expiry_check`, `operational.alerts`; idempotent dedupe keys, bounded retries with exponential backoff, dead-letter for non-retryable/exhausted jobs, stale `RUNNING` recovery, no irreversible automatic actions; read-only `GET /api/v1/admin/jobs`.
8. [x] Web: `RealtimeProvider` (ticket, WebSocket, heartbeat watchdog, backoff reconnect, online/visibility handling, stale detection), top-bar live/reconnecting/offline/unavailable indicator, stale note, notification bell with unread badge and preview, Notifications view (inbox, filters, mark read/unread, read-all, history, preferences), live SOS list/detail refresh and facility/inventory refresh on authorized events.
9. [x] Android: `RealtimeProvider` with AppState background pause/resume and NetInfo offline handling, connection pill and stale banner, notification bell with unread badge, `/app/notifications` screen (inbox, filters, read/unread, read-all, history, preferences), live SOS list/detail and donor invitation refresh, updated notification boundary copy.
10. [x] PULSE AI: 22nd read-only `get_operational_status` tool reporting realtime, notification and job status with `LIVE`/`CACHED`/`STALE`/`UNAVAILABLE`; no writes or emergency actions.
11. [x] Docs: `REALTIME_NETWORK_ARCHITECTURE.md`, `NOTIFICATION_DELIVERY_MATRIX.md`, `BACKGROUND_JOB_OPERATIONS.md`; README, roadmap, feature matrix, API, OpenAPI v0.10.0 (122 paths), AI and security docs updated.
12. [x] Tests: `realtime.hub.test.ts` (16), `notifications.api.test.ts` (10), `jobs.queue.test.ts` (9) cover unauthorized connections, ticket reuse/TTL, cross-user/facility/tenant isolation, event spoofing, duplicate events, reconnection safety, notification privacy, retry/idempotency/dead-letter and safe payloads.
13. [x] Verification: server typecheck/build and 249 unit tests pass; web build and lint pass (0 errors); mobile typecheck, Expo Doctor (20/20) and Android export pass. Full PostgreSQL integration suite still stops at test database setup (no PostgreSQL). Redis fan-out, browser WebSocket sessions and Android device runtime were not executed (not available). Milestone J not started.
