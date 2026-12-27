# PULSE AI — Agent and Tool Matrix (Milestone D, updated in Milestone E/F/G/H/I)

Date: 2026-12-27  
Source: `server/src/modules/assistant/agents.ts`, `server/src/modules/assistant/tools.ts`, `server/src/modules/assistant/engine.ts`  
Related: [`PULSE_AI_ARCHITECTURE.md`](PULSE_AI_ARCHITECTURE.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md), [`TRUSTGUARD_AI.md`](TRUSTGUARD_AI.md)

Milestone I adds one read-only tool, `get_operational_status` (agent `general`, no extra permission), which reports realtime transport, notification delivery and background job status with LIVE/CACHED/STALE/UNAVAILABLE freshness and performs no writes or emergency actions; the general agent allowlist now includes it. Milestone F adds one read-only tool, `get_trustguard_summary` (admin agent, `flags.review`, aggregate counts only). Milestone G adds three read-only predictive tools to agent E: `get_predictive_overview`, `get_blood_demand_forecast` and `get_inventory_forecast`, all gated on `analytics.read` and always labelled unvalidated. Milestone H adds four read-only document tools to agent G: `get_my_documents` (`documents.manage.own`), `get_shared_documents` (`documents.read`), `get_document_summary` and `get_document_status` (either document permission, handler enforces ownership/share). No raw OCR text or file bytes are returned to the AI engine, and document write intents (upload, share, revoke, delete, retry, edit) are blocked with navigation guidance only. Milestone E added platform voice on the client; the server tool catalogue remains read-only.

All tools are **read-only** (`readOnly: true`). Milestone D has no write tools, no SQL tool, no URL-fetch tool and no unrestricted database access. Every tool calls an existing backend service that already enforces ownership, facility scope and permission checks. Tool outputs are projections with minimal fields and are deep-redacted before reaching the engine, provider or client.

## 1. Agents (A–G)

Each agent is a logical, independently testable module: metadata + tool allowlist + deterministic router branch + deterministic composer. One agent answers each turn (no cross-agent chaining).

| Code | Agent id | Name | Role / purpose | Required permission (any one) | Allowed tools | Default tool | Typical questions | Deterministic behaviour |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | `emergency` | Emergency Intelligence Agent | Explains SOS workflow; shows authorized SOS request list, status, anonymous match candidates and timeline. | `requests.create` for data; SOS help needs no data permission | `get_my_sos_requests`, `get_sos_request_status` | `get_my_sos_requests` | "Show my SOS requests", "pending requests", "status of request <uuid>", "How does SOS matching work?" | Explains workflow; lists requests without patient names/contacts; filters pending = non-terminal status; status detail shows anonymous donor labels and last timeline entries. |
| B | `hospital` | Hospital Intelligence Agent | Verified hospital directory for everyone; hospital dashboard for authorized managers. | Directory: none; dashboard: `hospitals.manage.own` | `get_verified_hospitals`, `get_my_hospital_dashboard` | `get_verified_hospitals` | "Find a verified hospital", "Show my hospital dashboard" | Lists verified hospitals only (no bed capacity); dashboard shows profile summary, request totals/by-status/recent minimal requests, staff counts and linked blood banks. |
| C | `blood_bank` | Blood Bank Intelligence Agent | Authorized inventory summary and low-stock / near-expiry alerts. | `inventory.read` | `get_my_blood_bank_inventory`, `get_inventory_alerts` | `get_inventory_alerts` | "Show my inventory summary", "Which components have low stock alerts?" | Shows bank name (when resolved), totals, stock rows, low-stock components with available/threshold/shortfall, near-expiry units with days left. Stock is never a guarantee of availability or compatibility. |
| D | `donor` | Donor Intelligence Agent | Own donor profile, availability, consents and matching readiness; own donation offers. | Profile: `donors.manage.self`; offers: `matches.respond` | `get_my_donor_profile`, `get_my_donor_matches` | `get_my_donor_matches` | "Do I have any pending donation offers?", "Show my donor profile and consent status" | Shows offers with request code/status/blood group/component/hospital/coarse location and response state; profile shows availability, verification, matching readiness, coarse area and consents. Not final eligibility. |
| E | `network` | Network & Predictive Intelligence Agent | Verified network aggregate availability (including zero-unit data gaps), authorized transfers, and advisory predictive forecasts. | `transfers.manage` and `analytics.read` | `get_network_availability`, `get_verified_hospitals`, `get_my_transfers`, `get_predictive_overview`, `get_blood_demand_forecast`, `get_inventory_forecast` | `get_network_availability` | "Summarize verified network availability", "Show my transfers", "Which blood components may face shortages?", "Which inventory may need attention?", "What is the expected demand trend?", "Which facilities show increasing demand?" | Summarizes listed verified facilities, cleared available unit totals and transfers; predictive answers show confidence, data status, horizon, model version, signals and limitations, and state that forecasts are unvalidated. Write-style questions (restock, auto-reserve, purchase, place order) return navigation guidance only. |
| F | `admin` | Administrative Intelligence Agent | Pending facility verification queue, bounded account summary and read-only TrustGuard flag counts for administrators. | `verifications.review` or `users.manage` or `flags.review` | `get_pending_facility_verifications`, `get_authorized_user_summary`, `get_trustguard_summary` | `get_pending_facility_verifications` | "Show facilities waiting for verification", "List user accounts by role and status", "Show the TrustGuard flag summary" | Lists pending facilities with kind, status and coarse location; lists account sample with name/status/roles/creation date only (no email, phone, password data); TrustGuard summary returns aggregate flag counts by status/severity/rule only (no identifiers, evidence, notes or history). Read-only; cannot approve, change accounts, review flags or enforce anything. |
| G | `general` | General Conversation Agent | Greets, explains the platform, handles unsupported questions safely, returns starter prompts/navigation and read-only document metadata/status/summary for the caller's own or consented-shared documents. | None for profile; `documents.manage.own` for own documents; `documents.read` for shared documents | `get_my_profile`, `get_my_documents`, `get_shared_documents`, `get_document_summary`, `get_document_status` | `get_my_profile` | "Hello", "What can you do?", "Who am I signed in as?", "Show my uploaded documents", "Which documents are shared with me?", "Summarize my document <uuid>", "What is the processing status of my document <uuid>?" | Greeting/help/fallback text, role-aware suggested navigation actions. Document answers show metadata, status, attempt count, safe error code, processing history, OCR NOT_CONFIGURED/FAILED labels, structured field suggestions (including missing/uncertain fields), labelled summary and limitations only — never raw OCR text or file bytes. Without permission, a permission-gap reply runs no tool. Free-form questions that need a provider return an honest fallback when NOT_CONFIGURED. |

## 2. Tool catalogue (22 read-only tools)

| Tool | Agent | Required permission | Input schema (strict) | Existing service (ownership/scope enforced there) | Output projection | Failure behaviour |
| --- | --- | --- | --- | --- | --- | --- |
| `get_my_profile` | general | none | `{}` | `getProfile` (`users/service.ts`) | fullName, status, roles, createdAt | Safe tool error code |
| `get_my_sos_requests` | emergency | `requests.create` | `{ limit: 1–25, default 10 }` | `listRequests` | Minimal request summaries scoped to own requests / active staff hospital / admin; no patient name or contact | `FORBIDDEN` / safe error; engine shows fixed message, never invents data |
| `get_sos_request_status` | emergency | `requests.create` | `{ requestId: uuid }` | `getRequestDetail` | Request summary, up to 10 anonymous match candidates, last 8 timeline entries | 404 → `NOT_FOUND`; no cross-user disclosure |
| `get_my_donor_matches` | donor | `matches.respond` | `{ limit: 1–25, default 10 }` | `listDonorMatches` | Own offers: status, wave, distance band, expiry, response, request code/status/blood group/component/hospital/coarse location; no area or patient identity | Safe error |
| `get_my_donor_profile` | donor | `donors.manage.self` | `{}` | `getDonorProfile` | Own profile summary, availability, verification, matchingReady, coarse location, last donation date, consent states; no exact address/contact | Safe error |
| `get_verified_hospitals` | hospital | none | `{ state?, district?, limit: 1–25, default 10 }` | `listVerifiedHospitals` | Public verified facility fields: id, name, type, state, district, city | Safe error |
| `get_my_hospital_dashboard` | hospital | `hospitals.manage.own` | `{ hospitalId?: uuid }` | `listMyHospitals` + `getHospitalDashboard` | Hospital summary, request totals/by-status/recent minimal requests, staff totals, linked blood banks | Missing linked hospital → `NOT_FOUND` |
| `get_my_blood_bank_inventory` | blood_bank | `inventory.read` | `{ bankId?: uuid }` | `listMyBloodBanks` + `getInventorySummary` | Bank id/name, totals, up to 25 stock rows, up to 10 low-stock alerts, near-expiry count | Missing linked bank → `NOT_FOUND` |
| `get_inventory_alerts` | blood_bank | `inventory.read` | `{ bankId?: uuid, withinDays: 1–30, default 3 }` | `listMyBloodBanks` + `getInventoryAlerts` | Bank id/name, thresholds, low-stock list, up to 15 near-expiry units | Missing linked bank → `NOT_FOUND` |
| `get_my_transfers` | network | `transfers.manage` | `{ status?: enum, limit: 1–25, default 10 }` | `listTransfers` | Caller-scope transfers: code, status, facility names/cities, item count, notes/timestamps | Safe error |
| `get_pending_facility_verifications` | admin | `verifications.review` | `{ kind: ALL/HOSPITAL/BLOOD_BANK, limit: 1–25, default 20 }` | `listAdminFacilities` | Pending facilities: id, kind, name, facility type, status, coarse location, submitted date | Safe error |
| `get_authorized_user_summary` | admin | `users.manage` | `{ limit: 1–25, default 10 }` | `listUsers` | Sampled count, hasMore, id/fullName/status/roles/createdAt; email and phone removed in tool and by redaction | Safe error |
| `get_trustguard_summary` | admin | `flags.review` | `{}` | `getTrustGuardSummary` (`trustguard/service.ts`) | Aggregate flag counts: totalFlags, activeFlags, byStatus, bySeverity, activeByRule, advisoryOnly, automaticAction NONE, enforcement HUMAN_APPROVAL_REQUIRED, note, dataScope, generatedAt; no identifiers, evidence, reasons, review notes or history | Safe error; `FORBIDDEN` without `flags.review`; empty args only |
| `get_network_availability` | network | `transfers.manage` | `{ state?, district?, kind?, component?, bloodGroup?, limit: 1–25, default 20 }` | `getNetworkAvailability` | Generated time, facilities with kind/name/coarse location, cleared available units, up to 12 availability rows | Safe error |
| `get_predictive_overview` | network | `analytics.read` | `{ horizonDays: 1–30, default 7 }` | `getAnalyticsOverview` (`analytics/service.ts`) | Scope-scoped totals, advisory shortage and inventory attention lists, increasing-demand facilities, emergency warning level, aggregate donor trend, confidence levels, limitations | `FORBIDDEN` without `analytics.read`; safe error |
| `get_blood_demand_forecast` | network | `analytics.read` | `{ horizonDays: 1–30, hospitalId?: uuid, bloodBankId?: uuid }` | `getBloodDemandForecast` | Forecast units, separate history/forecast points, trend, confidence, shortage signal, signals and limitations; no blood bank stock for hospital users | `FORBIDDEN` without `analytics.read`; scope refusal; safe error |
| `get_inventory_forecast` | network | `analytics.read` | `{ horizonDays: 1–30, bloodBankId?: uuid }` | `getInventoryForecast` | Usable units, expiry buckets, depletion days, review levels, confidence, `MISSING_INVENTORY_DATA` when no rows; no stock changes | `FORBIDDEN` without `analytics.read` or without bank scope; safe error |
| `get_my_documents` | general | `documents.manage.own` | `{ limit: 1–25, default 10 }` | `listOwnDocuments` | Own document metadata only: id, type, title, status, version, classification label, error code, retention state, limitations; no OCR text, summary or file bytes | `FORBIDDEN` without `documents.manage.own` (permission-gap reply, no tool); safe error |
| `get_shared_documents` | general | `documents.read` | `{ limit: 1–25, default 10 }` | `listSharedDocuments` | Active consent-shared metadata plus access label and share expiry; service still enforces active consent and facility staff links; no OCR text | `FORBIDDEN` without `documents.read`; safe error |
| `get_document_summary` | general | either document permission (handler enforces ownership/share) | `{ documentId: uuid }` | `getDocumentDetail` (service ownership/consent check) | Document metadata, OCR status, structured field suggestions (dates, facility, report type, tests, values, units, explicit ranges, missing and uncertain fields), labelled summary (rule-based/AI + limitations), access role; **raw OCR text removed before output** | 404 for non-owned/unshared documents; safe error; write intents blocked |
| `get_document_status` | general | either document permission (handler enforces ownership/share) | `{ documentId: uuid }` | `getDocumentStatus` (service ownership/consent check) | Document metadata, access role, processing status, attempt count, safe error code, retryable flag and bounded processing history (version, OCR status, time); **no OCR text, file bytes or summary content** | 404 for non-owned/unshared documents; safe error; write intents blocked; permission-gap reply when the routed caller has no document permission |
| `get_operational_status` | general | none | `{}` | `getOperationalStatus` (`assistant/operationalStatus.ts`) | Realtime transport, notification delivery and background job status with freshness LIVE/CACHED/STALE/UNAVAILABLE, bounded reason codes and push provider NOT_CONFIGURED; no payloads, no PII | Safe tool error code |

### Tool execution guarantees (enforced in `ToolRegistry`)

1. **Closed allowlist:** unknown tool name → `TOOL_NOT_ALLOWED`; provider plans cannot invent tools.
2. **Permission:** tool permission is checked again at execution time (not only during routing); denied → `FORBIDDEN`.
3. **Strict input:** Zod schema with `.strict()` rejects unknown keys and invalid formats → `INVALID_TOOL_INPUT`.
4. **Timeout:** each tool has a bounded timeout (default `AI_TOOL_TIMEOUT_MS` = 5000 ms). Late completions are ignored → `TOOL_TIMEOUT`.
5. **Output redaction:** `sanitizeToolOutput` removes keys matching password/secret/token/authorization/cookie/encrypted/aadhaar/pan/latitude/longitude/contactPhone/phone/email/address/ipHash/userAgent/documentRef/apiKey, redacts embedded emails, phones, JWTs, bearer tokens and long hex strings, and bounds depth/array size/string length.
6. **Safe errors:** service `AppError` 403/404/400 map to safe codes and fixed messages; internal error text is not returned.
7. **Audit:** one `AI_TOOL_CALLED` row per execution with `{ tool, ok, durationMs, errorCode?, agent, conversationId }` only. No arguments, result data or user text are logged or audited.
8. **No writes:** every tool definition has `readOnly: true`; there is no create/update/delete/approve/reserve/dispatch/share/upload tool. Tests assert the 22-tool catalogue and that agent allowlists are subsets of it. `get_trustguard_summary` is aggregate-only and never returns account, patient or donor details or review notes.

## 3. Deterministic router summary

Order of checks (first match wins):

1. Explicit UUID with request/SOS/status wording → emergency `get_sos_request_status`.
2. "How does SOS matching work?" style → emergency `sos_help` (no data).
3. SOS / emergency / blood / pending / incoming / timeline / escalation wording → emergency requests list (intent `pending_requests` for pending/open/active wording).
4. Donor offers/matches/invitations → donor offers; donor profile/availability/consents/blood group/status → donor profile.
5. Inventory/stock/alerts/expiry/threshold/reservations → blood bank alerts (low/alert/shortage/expiry wording) or inventory summary.
6. Verification queue / pending (facility) verifications / facility verifications / facilities waiting / pending facilities / facility verification status / user accounts / user summary → admin verifications or user summary. (Fixed in the 2026-12-24 verification pass: "Show pending facility verifications." previously fell through to the general fallback.)
6a. TrustGuard / trust guard / fraud / suspicious flags, accounts, users, activity or patterns / security flags / risk flags / trust flags / flagged accounts or users / investigation queue → admin `get_trustguard_summary` (permission-gated, aggregate only). Without `flags.review` the deterministic reply reports a permission gap and runs no tool.
7. Network/aggregate/verified facilities/overall availability/data gaps → network availability.
8. Hospital/clinic wording → hospital dashboard (dashboard/our hospital/incoming wording) or verified hospital directory.
9. Transfers → network `get_my_transfers`.
9a. Documents: a document message with an explicit UUID routes to general `get_document_status` when the wording asks about status, processing, OCR, failure, error, attempts, progress or history, and otherwise to `get_document_summary`; both check that the caller holds `documents.manage.own` or `documents.read` first, and a caller without either gets a permission gap with no tool. "documents shared with me/our hospital" → `get_shared_documents`; "my documents/uploaded documents" → `get_my_documents`. Missing permission returns a permission gap with no tool. Upload/share/revoke/delete/retry document wording is blocked earlier as a write intent. Document words were removed from the rule 1 SOS-status pattern so document questions do not route to the emergency agent.
10. Greeting/thanks/what-can-you-do/help → general greeting or help.
11. Multi-turn follow-up with a previous specialist agent → same agent's default tool.
12. Otherwise → general fallback.

Write intents are checked **before** routing and return guidance only:

| Write intent example | Suggested navigation target | Result |
| --- | --- | --- |
| Create/submit/raise/start SOS or blood request | `sos` (web opens request form create mode; Android `/app/sos`) | Deterministic refusal + one navigation action; no tool |
| Accept/decline offer or match | `home` (donor workspace) | Deterministic refusal + navigation; no tool |
| Update availability | `privacy` (donor controls) | Deterministic refusal + navigation; no tool |
| Update facility profile | `facility` | Deterministic refusal + navigation; no tool |
| Reserve/release/quarantine/adjust/issue units | `inventory` | Deterministic refusal + navigation; no tool |
| Approve/reject/verify facility, hospital, blood bank, transfer | `verify` | Deterministic refusal + navigation; no tool |
| Ban/unban/block/suspend/deactivate/activate/change user, account, status or roles | `users` | Deterministic refusal + navigation; no tool; PULSE AI never bans or suspends accounts |
| Clear/confirm/escalate/review/reopen/dismiss a flag or TrustGuard investigation | `admin` (web admin console; Android `/app/trustguard`) | Deterministic refusal + navigation; no tool; a human reviewer with `flags.review` must act with notes and audit |
| Upload, share, revoke, delete or retry a document | `documents` (web Documents screen; Android `/app/documents`) | Deterministic refusal + navigation; no tool; the owner must act in the Documents screen with explicit consent |

## 4. Role visibility examples

| Role (seeded permissions, abbreviated) | Available agents (data) | Notes |
| --- | --- | --- |
| PATIENT (`requests.create`, `requests.cancel.own`) | general, emergency (SOS help + own requests), hospital (directory) | No donor/inventory/network/admin data. |
| DONOR (`requests.create`, `matches.respond`, `donors.manage.self`, ...) | above + donor | No facility, inventory or network data. |
| HOSPITAL_STAFF / HOSPITAL_ADMIN | above + hospital dashboard, network/transfers where `transfers.manage` is held | Hospital scope enforced by services. |
| BLOOD_BANK_STAFF / BLOOD_BANK_ADMIN | emergency, hospital, blood_bank, network | Bank scope enforced by services. |
| ADMIN (all 22 permissions) | all seven agents | Can still only read; no approval or account changes through PULSE AI. Admin document tools still require an active consent share or ownership. |

The authoritative permission list is in the database seed (`server/src/db/seed.ts`); the router/agent checks above were verified by unit tests with synthetic actors.

## 5. Verification status (2026-12-24 stabilization pass)

| Item | Status | Evidence |
| --- | --- | --- |
| Agents A–G registry, permissions, deterministic router and templates | Implemented and tested | `assistant.engine.test.ts` (45 tests), including the exact operational questions for patient, donor, hospital staff, blood bank staff and administrator |
| 22 read-only tools: allowlist, permission, strict input schema, timeout, redaction, safe errors | Implemented and tested | `assistant.tools.test.ts` (10 tests), `analytics.api.test.ts` covers `analytics.read` gating, scoped predictive summaries, no PII, no operational writes and write-intent blocking; `trustguard.review.test.ts` covers `get_trustguard_summary`; `documents.api.test.ts` covers the 22-tool catalogue, document permission gating, metadata-only output without raw OCR text, status routing to `get_document_status`, permission gaps before tool selection, read-only access-log writes only and document write-intent blocking |
| Role and ownership denials | Implemented and tested | Patient/donor denied admin and inventory data with no tool execution; service 403/404 mapped to safe replies; cross-user conversation isolation |
| Message ordering and ownership in the Prisma store | Implemented and tested with a fake Prisma client; live DB **blocked by environment** | `assistant.conversations.test.ts` (5 tests); no PostgreSQL/Docker/psql available to apply the migration or run real queries |
| Tool handlers against real services and database | Implemented but runtime-unverified / **Blocked by environment** | No PostgreSQL or Docker; full API suite stops at test DB setup |
| Admin question "Show pending facility verifications." | Fixed and tested | Router patterns updated in `agents.ts`; regression test added |
| Role lists in admin user summary and account summary | Fixed and tested | `stringList` helper in `engine.ts`; regression tests assert roles display and contact details stay hidden |
| Voice and write actions | Voice delivered in Milestone E; write actions remain absent | Platform voice uses the same message API and tools; no write tools exist; ban/suspend/review-flag intents return navigation guidance only; TrustGuard tool is read-only |
