# PULSE CONNECT — Advanced Features Architecture

Status: Milestone A target design  
Date: 2026-12-23  
Baseline: `development` at `5daf15b`  
Related: [`ARCHITECTURE.md`](ARCHITECTURE.md) (Phase 1 baseline), [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md), [`DATABASE.md`](DATABASE.md), [`SECURITY.md`](SECURITY.md)

This document describes how the advanced expansion fits into the existing system. It does not claim that planned modules exist. `FEATURE_STATUS_MATRIX.md` holds the current status of each item.

## 1. Design constraints

1. **Keep the existing monolith.** One Express API process in `server/`. Add one worker process and one Python AI service when Milestones D/F/H need them.
2. **Keep one source of truth.** PostgreSQL through Prisma remains the only business database. Web, Android, worker and AI service never get a second operational database.
3. **Keep authorization in the API.** AI agents, voice commands, workers and simulations never call Prisma directly for user actions. They call API-owned tools or services with the acting user's context.
4. **Keep backward compatibility.** Existing v1 endpoints and mobile screens keep working while new modules are added.
5. **Free/local first.** Redis, BullMQ, Socket.IO and the Python service run locally. Push, SMS, email and paid LLM providers stay behind adapters and disabled by default.
6. **Additive database changes.** New tables/columns arrive only with a feature and a migration. Existing 32 models and 29 enums stay valid.

## 2. Runtime architecture: current and target

Current at `5daf15b`:

```
Web (React/Vite)  ──┐  HTTPS/JSON (Bearer + HttpOnly refresh cookie)
Expo Android/Web  ──┼──────────────►  Express API /api/v1  ──►  PostgreSQL 17 (Prisma)
                    │                  JWT + DB-loaded RBAC        ▲
                    └── no realtime    Zod + audit + rate limits   │
                                                                   │
                                   Redis 7 (Docker, currently unused)
                                   Python AI service (does not exist yet)
```

Target after Milestones D–I:

```
Web (React/Vite) ─┐
Android (Expo)   ─┤ HTTPS/JSON + Socket.IO (WSS)     ┌──────────────────────────────┐
                  ├─────────────────────────────────►│ Express API /api/v1          │
Admin/Command Ctr ┘                                  │ - authn/authz (DB RBAC)      │
                                                     │ - tool gateway for AI        │
                                                     │ - audit + confirmations      │
                                                     │ - REST + Socket.IO gateway   │
                                                     └───┬──────────┬───────────┬───┘
                                                         │          │           │
                                              ┌──────────▼──┐  ┌────▼─────┐  ┌──▼──────────────┐
                                              │ PostgreSQL  │  │ Redis 7  │  │ ai-service      │
                                              │ (Prisma)    │  │ queues + │  │ FastAPI (Python)│
                                              │ single SoT  │  │ pub/sub  │  │ orchestrator,   │
                                              └─────────────┘  └────┬─────┘  │ STT/TTS, ML     │
                                                                     │        └──┬──────────────┘
                                                                ┌────▼─────┐     │ adapters only
                                                                │ Worker   │     ▼
                                                                │ (BullMQ) │  LLM/STT/TTS provider
                                                                │ outbox,  │  (local/free or none)
                                                                │ expiry,  │
                                                                │ jobs     │
                                                                └──────────┘
```

## 3. Component inventory

| Component | Location | Current state | Target role |
| --- | --- | --- | --- |
| Web app | `src/` (root) | Live SOS + hospitals/banks console; legacy demo screens in `src/App.tsx` | Full role dashboards, PULSE AI chat/voice, Command Center |
| Mobile app | `mobile/` | Phase 6 core journeys, Expo Router, tokens | Add AI, voice, push, deep links, Android tests |
| API | `server/` | 74 paths / 84 operations, 117 tests | Add assistant, analytics, trustguard, reports, documents, campaigns, simulations modules |
| Database | PostgreSQL 17 + Prisma 7 | 32 models, 29 enums, 2 migrations | Add only the tables needed by new modules |
| Cache/queue | Redis 7 in `docker-compose.yml` | Not used by code; `REDIS_URL` optional | BullMQ queues, Socket.IO adapter, short-lived caches |
| Worker | none | Not implemented | Notification delivery, match expiry, reservations, predictions, OCR, simulations |
| Realtime | none | Not implemented; REST polling only | Socket.IO server with authenticated rooms |
| AI service | `ai-service/` | Does not exist | FastAPI orchestrator, tool planning, STT/TTS adapters, prediction/ML, OCR helpers |
| Notification adapters | none | `Notification` rows written as `QUEUED` only | Local/console + in-app first; push/email/SMS adapters disabled by default |
| Object storage | none | Verification references stored as encrypted text | Local filesystem adapter for development; pluggable storage later |

## 4. Backend module map

### Existing modules (keep and extend)

| Module | Path | Responsibility |
| --- | --- | --- |
| Auth / Users / Admin | `server/src/modules/auth`, `users`, `admin` | Sessions, accounts, roles, staff linking, facility verification queue |
| Requests | `server/src/modules/requests` | SOS lifecycle, matching engine, timelines, duplicate flag |
| Matches | `server/src/modules/matches` | Donor list, accept, decline, backup activation |
| Donors | `server/src/modules/donors` | Own profile, availability, consents, donations, card |
| Hospitals / Blood banks | `server/src/modules/hospitals`, `bloodbanks`, `facilities` | Registration, profiles, staff, dashboards |
| Inventory | `server/src/modules/inventory` | Units, screening, reservations, alerts, lazy expiry sweep |
| Transfers / Network | `server/src/modules/transfers`, `network` | Transfer workflow, verified network aggregate availability |

### Planned modules (add only when their milestone starts)

| Module | Milestone | Responsibility | Initial endpoints (proposed) |
| --- | --- | --- | --- |
| `assistant` | D | Conversations, messages, tool registry, AI service calls, safe responses | `GET/POST /assistant/conversations`, `GET/DELETE /assistant/conversations/:id`, `POST /assistant/conversations/:id/messages`, `POST /assistant/voice/transcribe` (E) |
| `analytics` | G/H | Scoped operational summaries, regional analytics, predictions read API | `GET /analytics/overview`, `/analytics/demand`, `/analytics/shortage-risk`, `/analytics/expiry-risk`, `/analytics/response-times` |
| `trustguard` | H | Explainable rules, risk scores, review queue, investigation history | `GET /admin/trust/flags`, `GET /admin/trust/flags/:id`, `POST /admin/trust/flags/:id/review`, `POST /admin/trust/rules/evaluate` (admin only) |
| `reports` | G | Role-scoped operational reports and CSV/JSON export | `GET /reports/requests`, `/reports/inventory`, `/reports/network`, `GET /reports/:id/export` |
| `documents` | I | Upload metadata, access log, OCR jobs, human review | `POST /documents`, `GET /documents/:id`, `GET /documents/:id/file`, `POST /documents/:id/review`, `GET /admin/documents/queue` |
| `simulations` | I | Digital Twin scenarios and runs (simulation-only) | `GET/POST /simulations/scenarios`, `POST /simulations/scenarios/:id/run`, `GET /simulations/runs/:id` |
| `resource-router` | I | Ranked coordination recommendations (read-only) | `POST /resource-router/recommendations` |
| `campaigns` | J | Verified donation campaigns, camps, volunteer registration, analytics | `GET/POST /campaigns`, `GET /campaigns/:id`, `POST /campaigns/:id/register`, `GET /campaigns/:id/analytics` |

Router rules stay the same as Phases 1–6: routers do HTTP and validation; services hold rules and transactions; no SQL in routers; every response uses an explicit DTO.

## 5. Identity, RBAC and facility isolation

Every new endpoint and AI tool uses the existing `authenticate` middleware, which reloads the user, roles, permissions and staff links from PostgreSQL on each request.

Required checks for every tool or endpoint:

1. **Authenticated and ACTIVE** user.
2. **Permission** check through `requirePermission` or the same `hasPermission` rule in the service.
3. **Scope** check: own record (`userId`), facility staff link (`HospitalStaff` / `BloodBankStaff` active), or platform admin (`requests.read.any` / `verifications.review` / `users.manage` as applicable).
4. **Tenant isolation:** facility A staff never receive facility B data, including through AI summaries, analytics, reports or simulations.
5. **Audit row** for reads of sensitive aggregates, exports, reviews and all writes.

Existing seeded permissions that future milestones should use before adding new ones: `analytics.read`, `flags.review`, `audit.read`, `donations.manage`, `donations.read` is not seeded; a new permission needs a seed update and migration-free reference data change. New permissions should be added only with the milestone that needs them (for example document review), with tests proving least privilege.

Roles: current seed has 7 roles and 20 permissions. A distinct doctor role or emergency-team role is not added in Milestone A. If clinical staff need a separate role later, add it with explicit permission mapping and a migration/seed update.

## 6. PULSE AI boundary and tool gateway

Authorization stays inside the API. The AI service does not connect to PostgreSQL.

Request flow for a text message:

1. Client calls `POST /api/v1/assistant/conversations/:id/messages` with the access token.
2. API authenticates, rate limits, stores the user message and builds a minimal context: active workspace, permission codes, coarse facility scope, language hint and recent allowed turns. It does not send password hashes, tokens, full phone numbers or exact donor coordinates.
3. API calls `ai-service` `/v1/plan` with the message, redacted context and the **filtered tool catalogue** allowed for this user. The AI service selects one specialist agent and returns either a final answer, a refusal, a navigation action or a list of tool calls.
4. API validates each tool call against its own registry: tool exists, permission allowed, input schema valid, scope allowed. It executes read-only tools through existing service functions and builds privacy-safe DTOs.
5. API sends tool results to `ai-service` `/v1/respond` for a language-matched answer, or uses a deterministic template fallback when the AI provider is unavailable.
6. API validates the output policy, stores the assistant message with `agent`, `toolCalls`, `dataSources`, `synthetic` flag and model metadata, and returns it.

For write actions (create SOS, accept match, approve transfer, verify facility, reject document):

- The AI returns an **action proposal** only. It must not execute a mutation.
- The client shows a confirmation card with exact fields and effect.
- The user confirms; the client calls the existing REST endpoint with existing permissions, validation and idempotency. The audit trail records the human action, not an AI action.

Detailed agent and prompt rules: [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md).

## 7. Realtime and background jobs

### Socket.IO

- Add `socket.io` on the API server (Milestone F).
- Authenticate the handshake with the access token (Bearer in `auth` payload). Load roles/permissions from the database at connect and on room join.
- Rooms: `user:<userId>` (notifications, match alerts), `request:<requestId>` (request members only), `hospital:<hospitalId>` and `bloodbank:<bloodBankId>` (active staff only), `admin` (admin permission only).
- Server emits events only after a committed transaction: `request:updated`, `match:notified`, `match:response`, `request:escalated`, `inventory:alert`, `transfer:updated`, `notification:new`, `trust:flag`.
- Event payloads contain IDs and safe summary fields only. Clients re-fetch detail with the normal API to get full authorised data.
- Optional Redis adapter later for multiple API instances. Local development uses one process.

### BullMQ worker and outbox

`Notification` rows already exist with `QUEUED`, `SENT`, `DELIVERED`, `FAILED`, `attemptCount`, `nextAttemptAt` and `dedupeKey`. Use this as the outbox.

- Queue names: `notifications`, `request-timeouts`, `reservation-expiry`, `document-ocr`, `predictions`, `trust-evaluate`, `simulations` (add only when the milestone starts).
- Worker process: separate entry file (for example `server/src/worker.ts`) using the same Prisma client and service layer.
- Notification jobs: pick `QUEUED`/retryable rows, call a provider adapter, update status only on provider evidence. Retry with exponential backoff; mark `FAILED` and keep the error summary; never log secrets.
- Provider adapters: `InAppProvider` (writes realtime event), `ConsoleNotificationProvider` (local/test logging, marked as not delivered to an external user), `PushProvider`, `EmailProvider`, `SmsProvider`. External adapters stay disabled unless env config and user approval exist.
- Idempotency: jobs use `Notification.id` or dedupe keys; repeated jobs must not duplicate sends or status changes.
- Failure recovery: stale `PROCESSING` jobs return to the queue through visibility/lock settings; admin replay endpoint is planned with audit.

### Request timeout jobs

Current matching sets a 30-minute `expiresAt` on wave-1 matches and expires lazily when a donor responds or staff calls `/expire`. Milestone F adds a scheduled job that finds expired `NOTIFIED` matches, marks them expired, activates backups through the existing escalation function and emits timeline/realtime events. This closes the Rescue Chain gap without changing clinical rules.

## 8. Network Intelligence and Resource Router

Existing building blocks: verified hospital directory, blood bank network availability (aggregate counts only), facility profiles, transfers, dashboards.

Planned:

- **Network read models:** verified facility counts by region, aggregate availability by component and blood group, open transfers, facility operational status (active/onboarding/pending verification) with no private stock leak to unauthorised roles.
- **Coordination insights:** hospital-to-hospital and bank-to-bank shared requests/transfer summaries, scoped to the caller's facilities or admin. Cross-facility patient data is never shown without permission.
- **Reports:** request turnaround, donor response times, fulfilment rates, transfer cycle times, stock alerts. All aggregate; no individual donor location.
- **Resource Router:** a read-only recommendation service. Inputs are verified facilities, aggregate or caller-authorised stock, component requirement, transfer status and coarse distance where coordinates exist and permission allows. Output is ranked options with reasons and a disclaimer. Actual transfer creation stays in `POST /transfers` by authorised staff with confirmation.

## 9. Rescue Chain extension

Current behaviour at `5daf15b`:

- Wave 1 up to 3 `NOTIFIED` donors; wave 2 up to 3 `BACKUP_QUEUED` donors; response window 30 minutes (`MATCH_TTL_MINUTES`).
- Accept cancels other open matches and moves the request to `MATCHED` (`DONOR_RESPONDED`).
- Decline or expired response triggers backup activation when wave 1 is exhausted; manual `/escalate` activates queued backups.
- Duplicate request window 30 minutes; TrustGuard `DUPLICATE_REQUEST` flag.

Planned additions:

- Timeout worker (above) so expiry does not need a user action.
- Rescue Chain view of every match wave and escalation event in the timeline, with response times.
- Intelligent candidate ordering explanation (existing score = compatibility + location + distance; keep rules versioned).
- Response-time analytics and escalation recommendations (advisory only).
- Reliable cancellation/fulfilment events on Socket.IO and queued notifications.
- Never auto-confirm clinical compatibility or transfusion.

## 10. TrustGuard architecture

Current (Milestone F, 2026-12-25): TrustGuard AI is implemented as an advisory, human-reviewed module in `server/src/modules/trustguard/*`, reusing `TrustFlag` and `AuditLog` with no migration. It has five modular read-only rules (account anomaly, duplicate donor activity, suspicious SOS pattern, abnormal inventory activity, login/session anomaly), explainable capped risk scoring, an admin-only review queue (`/api/v1/admin/trust-guard`, `flags.review`), web and Android admin UIs, required review notes, false-positive clearing/reopen, audit history for every decision and a permission-gated read-only AI summary tool (`get_trustguard_summary`, aggregate counts only). It never bans accounts, rejects SOS requests, changes inventory/sessions or makes clinical decisions automatically. The existing `DUPLICATE_REQUEST` SOS flag is preserved and reviewable. See [`TRUSTGUARD_AI.md`](TRUSTGUARD_AI.md).

Original target ideas still open for later work (not all implemented):

- **Rule engine:** deterministic, versioned rules with severity and score. Candidate rules: duplicate SOS, rapid SOS creation, repeated failed logins/lockouts, new facility with mismatched registration data, inventory adjustments/discards by the same actor in a short window, unusual transfer cancellations or rejections, abnormal cross-facility access attempts (403 spikes), over-threshold reservation holds.
- **Risk score:** 0–1 style score with rule contributions shown as reasons. Rule thresholds stay configurable constants with tests. No ML model is called "validated" without evaluation.
- **Queue and review:** admin-only list, detail with subject history, review actions (`UNDER_REVIEW`, `CLEARED_FALSE_POSITIVE`, `CONFIRMED`, `ESCALATED`) and notes. Every decision writes `TrustFlag` fields and `AuditLog`.
- **No automatic punishment:** flags never suspend, ban or delete an account automatically. Human admins make consequential decisions through existing admin endpoints. Wording uses "risk signal", never "fraudster".
- **Investigation history:** read model over flags + audit rows for the subject; access restricted by `flags.review` / `users.manage`.

## 11. Predictive Analytics architecture

Milestone H adds `ai-service/` FastAPI with a prediction module.

- **Inputs:** historical requests, donor responses, inventory units, transfers, donations and campaigns. Real historical data is not available in the repository. Therefore the first version uses only synthetic or seeded data and labels every output `SYNTHETIC`.
- **Models:** start with explainable baselines (moving average / seasonal naive / simple regression or gradient boosting on small tabular features). Document features, target, horizon, segmentation and preprocessing.
- **Output contract:** scope (`CITY`, `DISTRICT`, `STATE`, `HOSPITAL`, `BLOOD_BANK`), component, blood group, horizon days, predicted units, shortage risk, confidence/uncertainty interval, data source (`REAL`, `HISTORICAL`, `SYNTHETIC`), model version, explanation and limitations.
- **Registry and evaluation:** store model version and evaluation metrics in the repository and/or `Prediction` rows; add a model card for each model. Time-based split for evaluation. Never publish accuracy numbers without a reproducible evaluation run.
- **Drift monitoring:** planned metrics over input distributions and prediction error once real data exists. Until then, show "no real-world validation".
- **API:** `analytics` module exposes predictions only to `analytics.read` with facility scope; admin sees platform aggregates. No individual-level prediction about donors.
- **UI:** labels must state simulated/synthetic origin. Charts show confidence bands and "not a clinical forecast".

## 12. Digital Twin architecture

- **Scope:** offline, read-only simulation of hospital and blood bank operations for training and planning.
- **Isolation:** simulation reads a snapshot into its own memory/namespace; it never writes to operational tables and has no endpoint that mutates inventory, requests or transfers.
- **Scenarios:** demand spike, shortage, supply delay, transfer route comparison, allocation policy. Deterministic seeded randomness so runs repeat.
- **Storage (planned):** `SimulationScenario` and `SimulationRun` tables (definition JSON, parameters, summary result, `synthetic: true`, createdBy) — add only in Milestone I.
- **UI:** simulation dashboards clearly marked `Simulation · synthetic data`, with reports. No physical device or hospital system connection.

## 13. Document Intelligence architecture

Current: `VerificationRecord.documentRefEncrypted` stores a text reference; admin verification queue exists. No upload, storage, OCR or document review API exists.

Target (Milestone I):

- `StorageAdapter` interface with `LocalStorageAdapter` for development (outside `public/`, random object keys) and a future S3-compatible adapter. No paid storage without approval.
- Upload pipeline: authenticated multipart upload -> size limit, MIME allowlist (PDF/JPEG/PNG), extension check, generated key -> malware scan hook (local stub or ClamAV if available; otherwise quarantine state and manual review) -> metadata row + access log -> async OCR job.
- `documents` module and planned tables: `Document` (owner, facility, type, status, storage key, checksum, expiry, access metadata) and `DocumentExtraction` (OCR text, fields, confidence, model version) and `DocumentAccessLog`.
- OCR/classification in `ai-service` worker via adapter (local Tesseract if available; otherwise disabled and reported). Results are suggestions only.
- Verification workflow: extracted fields are compared with facility registration fields and shown to a human admin. Admin approves/rejects using the existing verification endpoint with notes. No automatic approval.
- Expiry reminders: job for document expiry; in-app notification first.

## 14. Care Journey and Community Connect

Existing schema: `Patient`, `BloodRequest`, `DonationRecord`, `DonationCampaign`, `CampaignRegistration`, `Notification`, `PushDevice`.

Care Journey (Milestone B/I): patient profile API, request history, timeline, hospital coordination history, linked document records (consent-controlled), reminders/preferences. It does not add diagnosis or treatment advice.

Community Connect (Milestone J): campaign CRUD for verified blood banks/hospitals (`donations.manage`), public/verified listing, donor registration, attendance tracking, campaign analytics, awareness content with moderation, notification preferences and consent. Use `DonationCampaign` and `CampaignRegistration` models already in the schema; add only missing fields if necessary.

## 15. Command Center

Admin-only aggregation surface (Milestone G) built from real data:

- Request overview, hospital and blood bank network status, inventory alerts, transfer monitoring, TrustGuard alerts (H), system health (`/health` plus worker/queue lag), audit/report summaries, AI-generated summaries with links to source records.
- Every widget maps to a permission-checked endpoint. No fake counters. System health shows real database status; queue metrics appear only when Redis/worker exist.
- Web primary; mobile compact overview where useful.

## 16. Planned database changes (additive only)

| Milestone | Candidate tables / changes | Reason |
| --- | --- | --- |
| D | `AiConversation`, `AiMessage` (user, role/workspace, language, content, agent, tool metadata, synthetic flag) | Conversation history and privacy controls |
| F | indexes/columns on `Notification` if provider fields are insufficient; `MatchStatus` expiry already exists; optional `JobRun` audit table | Outbox worker reliability |
| H | `PredictionEvaluation`, `ModelRegistry` or file-based model cards; `TrustRuleVersion` optional | Evaluation and explainability |
| I | `Document`, `DocumentExtraction`, `DocumentAccessLog`, `SimulationScenario`, `SimulationRun` | Document and Digital Twin features |
| J | campaign extensions if needed; `CampaignRegistration` already exists | Community Connect |

No schema change is proposed in Milestone A. Every future migration must be additive where possible and tested on the test schema.

## 17. Security controls for new surfaces

- All new endpoints: `authenticate` + permission + scope + Zod validation + rate limit where costly (AI, voice, uploads, simulations).
- AI prompts/responses: no secrets, tokens, password hashes, exact donor coordinates or patient phone. Log metadata, not raw sensitive content.
- Prompt injection defense: retrieved database text and document text are data, never instructions; tools are allowlisted; no free-form SQL.
- File uploads: allowlist, size cap, stored outside web root, no executable content, access logs, short-lived signed access.
- Realtime rooms join by authenticated user and ownership checks; never broadcast patient names to donors or stock details outside authorised rooms.
- Worker jobs use the same service-layer checks; service actors carry explicit system actor identity and audit rows say "worker" or "system", never a human user.
- Export endpoints rate limited and audited; CSV formula injection escaping.
- Secrets stay in `.env` / host secret store; no keys in Git or mobile bundles.

## 18. Local development and rollout

- Docker Compose already runs PostgreSQL 17 and Redis 7 locally. The worker and Socket.IO can run in the API process first for development, then as separate processes.
- `ai-service/` runs with Python 3.12+ and FastAPI in a virtual environment; no model download or paid API is required for deterministic fallback and tests.
- Feature flags by env (for example `AI_SERVICE_URL`, `REALTIME_ENABLED`) keep local and CI runs stable. CI gets new jobs for Python tests and worker tests when those components exist.
- Public deployment, paid services and real notification sending remain blocked until explicit owner approval.

## 19. Decisions and open questions

Decisions:

1. API owns authorization, tool execution, audit and confirmations; AI service plans and phrases only.
2. AI write actions are proposals; humans execute through existing permissioned endpoints.
3. Digital Twin never writes operational data.
4. TrustGuard flags need human review and never auto-ban.
5. Prediction outputs without real data are labelled `SYNTHETIC` and cannot claim real-world accuracy.

Open questions before later milestones:

- Which LLM/STT/TTS providers are acceptable (local/free only until the owner approves keys)? Default plan: deterministic fallback + browser/local speech first.
- Which languages beyond Hindi, English and Marathi are required for launch?
- Who gives clinical sign-off for compatibility, eligibility and shelf-life reference rules?
- What retention period applies to AI conversations and voice transcripts?
- What malware-scanning and object-storage choices are acceptable for document uploads?
