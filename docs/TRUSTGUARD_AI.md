# PULSE CONNECT — TrustGuard AI (Milestone F)

Date: 2026-12-25  
Baseline: `development` at `6ec7aef` (Milestone E)  
Scope: Milestone F — TrustGuard AI (security and fraud intelligence). Milestone G was not started.  
Related: [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md), [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md), [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md), [`SECURITY.md`](SECURITY.md), [`API.md`](API.md).

## 1. What TrustGuard is — and what it is not

TrustGuard is an **advisory** security and fraud-intelligence module for PULSE CONNECT administrators.

- It reads existing operational records through modular detection rules and raises explainable flags for **human review**.
- It **never automatically bans or suspends an account**.
- It **never automatically rejects, cancels or delays a genuine SOS request**.
- It **never makes a clinical eligibility decision** (donor eligibility, transfusion suitability, diagnosis or treatment).
- It **never changes inventory, sessions, roles or account status** from TrustGuard code.
- It exposes no write or enforcement endpoint. Existing audited admin endpoints for account status and request workflows remain separate and still require a human action and confirmation.
- PULSE AI can read an **aggregate summary only** and cannot review, confirm, clear or enforce a flag.
- Detection uses real database models and existing records; **no production data is fabricated**. Tests use a deterministic in-memory fake Prisma client with synthetic rows.

Runtime status: the module, APIs, UIs and 20 new automated tests are implemented and pass in the DB-free unit suite. Browser runtime, Android device runtime and live PostgreSQL integration tests were **not** run because this environment has no PostgreSQL/Docker and no Android SDK/device. See section 10.

## 2. Existing database models reused (no migration)

Milestone F adds **no schema migration, no new table and no new environment variable**.

| Existing model | TrustGuard use |
| --- | --- |
| `TrustFlag` (`rule`, `severity`, `score`, `status`, `details`, `reviewedById`, `reviewNotes`, `reviewedAt`, `requestId`, `userId`) | Stores every advisory flag, its safe explanation (`details.reasons`, `details.evidence`, rule version, window, dedupe key, recommendation) and the latest review outcome. The existing Milestone C `DUPLICATE_REQUEST` flag stays valid and is displayed with a synthesized explanation. |
| `AuditLog` | Stores every scan result, every flag creation (`TRUSTGUARD_FLAG_CREATED`) and **every review decision** (`TRUSTGUARD_FLAG_REVIEWED`) with actor, role, previous status, new status, false-positive marker and review notes. It is the investigation history source. |
| `User` (`failedLoginCount`, `lockedUntil`, `status`, `createdAt`) | Account-activity rule input (read-only). |
| `RefreshToken` (`userId`, `ipHash`, `createdAt`) | Login/session rule input (read-only; raw IP addresses are never stored or returned by TrustGuard). |
| `BloodRequest` (`requestedById`, `status`, `isDuplicateSuspect`, `createdAt`) | SOS-pattern rule input (read-only; patient fields are never selected). |
| `DonationRecord` (`donorId`, `donatedAt`, `createdAt`) and `DonorResponse` (`donorId`, `response`, `createdAt`), `Donor` (`id`, `userId`) | Duplicate donor-activity rule input (read-only; no weight, age, blood group, last-donation date or eligibility fields are read). |
| `AuditLog` inventory actions (`INVENTORY_UNIT_QUARANTINED`, `INVENTORY_UNIT_DISCARDED`, `INVENTORY_RESERVATION_RELEASED`, `INVENTORY_UNIT_ADDED`) and `metadata.bloodBankId` | Abnormal blood-bank inventory rule input (read-only). Inventory rows themselves are never mutated. |

`TrustFlag.status` values reused: `OPEN`, `UNDER_REVIEW`, `ESCALATED`, `CONFIRMED`, `CLEARED_FALSE_POSITIVE`.

## 3. Architecture and files

| Component | File | Responsibility |
| --- | --- | --- |
| Rule definitions, evaluators, thresholds and scoring | `server/src/modules/trustguard/rules.ts` | Five modular read-only rules, version `trustguard-rules-v1`, threshold constants, score clamping, severity mapping, advisory recommendation mapping, per-subject risk aggregation. |
| TrustGuard service | `server/src/modules/trustguard/service.ts` | Scan orchestration with bounded dedupe, flag persistence, audit writes, queue listing, safe flag DTO, detail with safe subject summary and audit history, review transitions with transactional update + audit, on-demand risk assessment, overview and aggregate AI summary. |
| Validation schemas | `server/src/modules/trustguard/schemas.ts`, `service-constants.ts` | Strict Zod schemas for filters, path ids and review bodies; strict mode rejects extra fields such as an `enforce` parameter. |
| Admin router | `server/src/modules/trustguard/router.ts` | Routes mounted at `/api/v1/admin/trust-guard`; all routes require authentication and `flags.review`; scans are rate limited per admin. |
| Web admin UI | `src/features/admin/TrustGuardPanel.tsx`, `AdminConsole.tsx` | TrustGuard tab: advisory summary cards, rule catalogue, scan action, backend filters, queue table, detail panel with reasons/evidence/history, review form with required notes, false-positive and reopen support. |
| Android admin UI | `mobile/src/features/admin/TrustGuardScreen.tsx`, `mobile/src/app/app/trustguard.tsx`, `mobile/src/features/home/AdminHome.tsx` | Mobile admin route `/app/trustguard`: queue status filter, scan confirmation, flag cards, detail view with reasons/evidence/history, decision chips, notes prompt sheet, false-positive and reopen support; entry card on AdminHome for `flags.review`. |
| AI integration | `server/src/modules/assistant/tools.ts`, `agents.ts` | New read-only tool `get_trustguard_summary` (permission `flags.review`) returns aggregate counts only; admin agent allowlist updated; TrustGuard requests route to it; enforcement-style wording returns navigation guidance only. |
| Tests | `server/tests/trustguard.rules.test.ts`, `trustguard.review.test.ts`, `trustguardFake.ts` | 20 new DB-free tests with synthetic data and a fake Prisma client. |

No Python service, paid API, external account or credential is used.

## 4. Detection rules (advisory triggers, not verdicts)

All rules are evaluated **read-only** by `POST /admin/trust-guard/scan` or on demand by `GET /admin/trust-guard/risk/:userId`. Windows are relative to the supplied current time. Reads are bounded (`take` limits 200–2000) and the scan is intended for pilot-scale data, not a full-population streaming pipeline.

| Rule id | Category | Trigger thresholds | Data read | Example reasons stored | False-positive notes |
| --- | --- | --- | --- | --- | --- |
| `ACCOUNT_ANOMALY` | Suspicious account activity | `failedLoginCount >= 5` (high-volume at 10) **or** active `lockedUntil` | `User` | "6 failed login attempts are recorded on this account (threshold 5)." / "The account is locked until …" | A legitimate user who forgot a password can trigger this; users with 4 failures or no active lock are not flagged. Human review decides. |
| `LOGIN_SESSION_ANOMALY` | Unusual login and session activity | `>= 3` distinct non-empty `ipHash` values opened sessions in 24 h **or** `>= 6` sessions created in 24 h | `RefreshToken` | "3 distinct hashed network addresses opened sessions for this account in the last 24 hours (threshold 3)." / "6 sessions were created …" | Shared networks/VPN can create multiple hashes; raw IPs and user agents are never copied into flags. Old sessions (> 24 h) are ignored. |
| `SUSPICIOUS_SOS_PATTERN` | Suspicious SOS request patterns | `>= 3` requests in 24 h **or** `>= 2` duplicate-suspect requests in 24 h from one requester | `BloodRequest` | "3 blood requests were created by this account in the last 24 hours (threshold 3)." / "2 of these requests were marked as possible duplicates (threshold 2)." | A genuine emergency with one or two requests is not flagged. Even a flagged request is never rejected or cancelled. Patient fields are not selected. |
| `DUPLICATE_DONOR_ACTIVITY` | Duplicate donor activity signals | `>= 2` donation records for one donor sharing the same `donatedAt` date within 7 days **or** `>= 3` `ACCEPT` responses by one donor in 24 h | `DonationRecord`, `DonorResponse`, `Donor` (id → userId) | "2 donation records for one donor profile share the same donation date (threshold 2). This is a duplicate-record signal, not a clinical eligibility decision." / "3 donation offers were accepted …" | Duplicate records can be data-entry mistakes; the rule does not judge eligibility, deferral or donation intervals. Different dates or a single acceptance are not flagged. |
| `INVENTORY_ANOMALY` | Abnormal blood-bank inventory activity | Per blood bank: `>= 6` distinct units with a quarantine/discard action in 24 h **or** `>= 8` reservation releases in 24 h **or** `>= 20` units added in 1 h | Inventory audit rows (`AuditLog`) | "6 distinct inventory units had a discard or quarantine action for this blood bank in the last 24 hours (threshold 6)." / concentrated actor note / release and rapid-add reasons | Each blood bank is evaluated separately. Legitimate recalls, camps or stock corrections can trigger; human review decides. Missing bank metadata is ignored. |

Rule details:

- Each finding carries: rule id, category, title, score (0–1, three decimals), severity, reasons, safe evidence object, window in minutes, optional `userId` / `requestId` / `bloodBankId`, and a stable dedupe key.
- **Legacy `DUPLICATE_REQUEST`** flags created during SOS submission remain in the queue. Their existing `details` (`duplicateOfId`, `windowMinutes`) are mapped to a safe explanation and legacy evidence; they are not generated again by the scan (`scanEnabled: false`).
- Evidence is built from allowlisted primitives only. The API never returns raw `TrustFlag.details`.

## 5. Explainable risk scoring

- **Finding score:** each rule computes a bounded score (0.0–1.0) from the observed counts above the threshold.
- **Subject risk score:** `assessFindings(findings, userId)` takes the **highest score per rule** for that subject, sums them, and caps the sum at `1.0` (rounded to three decimals). Multiple findings from the same rule (for example two duplicate-donor signals) do not add together; only the highest contributes.
- **Severity thresholds:** `< 0.35` = `LOW`, `>= 0.35` = `MEDIUM`, `>= 0.60` = `HIGH`, `>= 0.85` = `CRITICAL`.
- **Advisory recommendation:** `LOW` → `MONITOR_ONLY`, `MEDIUM` → `REVIEW_RECOMMENDED`, `HIGH`/`CRITICAL` → `PRIORITY_HUMAN_REVIEW`.
- Every assessment includes:
  - `reasons`: list of observed facts, each tagged with rule, category, title, severity and score contribution;
  - `explanation`: the scoring formula and the statement that scores never ban, reject or decide clinical eligibility;
  - `advisoryOnly: true`, `automaticAction: 'NONE'`, `enforcement: 'HUMAN_APPROVAL_REQUIRED'`.
- The synthetic default test scenario (one account triggers four rules; another triggers an inventory disposal pattern) scores `1` (`CRITICAL`) for the multi-signal account after capping and `0` (`LOW`) for a quiet account. These are test fixtures, not accuracy claims.

## 6. Review queue, human decisions and false positives

State machine (`DECISION_TRANSITIONS` in `service.ts`):

| Decision | Allowed from | New status | Purpose |
| --- | --- | --- | --- |
| `START_REVIEW` | `OPEN` | `UNDER_REVIEW` | A reviewer takes ownership of an open flag. |
| `ESCALATE` | `OPEN`, `UNDER_REVIEW` | `ESCALATED` | Escalate to a senior reviewer. Still no automatic enforcement. |
| `CONFIRM` | `OPEN`, `UNDER_REVIEW`, `ESCALATED` | `CONFIRMED` | A human records that the signal needs follow-up in existing manual workflows. |
| `CLEAR_FALSE_POSITIVE` | `OPEN`, `UNDER_REVIEW`, `ESCALATED`, `CONFIRMED` | `CLEARED_FALSE_POSITIVE` | False-positive handling. Requires notes explaining why. |
| `REOPEN` | `CLEARED_FALSE_POSITIVE`, `CONFIRMED` | `UNDER_REVIEW` | Reopen for a new human review. |

Rules enforced by the service and tests:

1. **Notes are mandatory** for every decision: trimmed, 3–600 characters. Unknown body fields (for example `enforce`) are rejected with `400 VALIDATION_ERROR`.
2. **Invalid transitions** return `409 CONFLICT` and write no audit row.
3. **Only review fields change:** `status`, `reviewedById`, `reviewedAt`, `reviewNotes`. The update and the `AuditLog` insert run in one Prisma transaction.
4. **Audit trail:** every decision appends `TRUSTGUARD_FLAG_REVIEWED` with `decision`, `previousStatus`, `newStatus`, `rule`, `severity`, `falsePositive`, `reviewNotes`, `automaticAction: 'NONE'` and request metadata (`ipHash`, `userAgent`, `traceId`). `GET /flags/:id` returns the flag, safe subject summary and matching audit history in chronological order.
5. **False-positive dedupe:** a flag in any status (including `CLEARED_FALSE_POSITIVE`, `CONFIRMED`) inside its rule window suppresses a new duplicate flag for the same dedupe key. Once the window passes, a recurring signal can raise a new flag.
6. **No enforcement:** review code never calls user, request, session or inventory updates. Tests assert zero side-effect calls and unchanged fixture statuses. Any later account or request action must be done separately by an authorised human in the existing audited workflows.
7. **Legacy `OPEN` flags** can be reviewed with the same workflow.

Investigation history exposes only safe fields: action, decision, actor id/role, time, previous/new status, false-positive marker and review notes. It does not expose IP hash, user agent, trace id or raw audit metadata.

## 7. Admin APIs and access control

Base path: `/api/v1/admin/trust-guard`. **All routes require authentication and the database permission `flags.review`** (seeded on the `ADMIN` / Super Admin role only; no hospital or blood-bank role has it by default). Unauthenticated requests get `401`; missing permission gets `403` before any data read or write. Facility-scoped staff cannot read flags, run scans, inspect details or review flags, regardless of which facility or flag id they supply. An unknown `facilityId` query filter is rejected with `400` rather than silently widening scope.

| Method and path | Purpose | Notes |
| --- | --- | --- |
| `GET /overview` | Aggregate counts by status/severity, active flags by rule, rule catalogue, review decision guide, last scan summary. | No account or subject details. `advisoryOnly`, `automaticAction: NONE`, `enforcement: HUMAN_APPROVAL_REQUIRED`. |
| `GET /rules` | Rule catalogue with descriptions, windows, thresholds and `scanEnabled`. | Five scan rules plus legacy `DUPLICATE_REQUEST`. |
| `POST /scan` | Run all five rules, create deduplicated `OPEN` flags, audit each creation and the scan run. | Per-admin rate limit default 5 scans / 5 min (`trustGuardRateLimit` option in tests). Returns `{ scan: { scanId, startedAt, completedAt, rulesEvaluated, findings, created, duplicatesSkipped, flags, note } }`. |
| `GET /flags` | Cursor-paginated queue. Filters: `status`, `severity`, `rule`, `userId`, `requestId`; `limit` 1–50 (default 20); `cursor`. | Strict query schema; safe flag DTOs only. |
| `GET /flags/:id` | Flag detail with reasons, evidence, safe subject summary and investigation history. | 404 when missing. User summary: id, status, createdAt only. Request summary: id, code, type, status, priority, createdAt only. No patient name/age/contact; no email/phone/full name; raw `details` omitted. |
| `POST /flags/:id/review` | Apply a human decision with notes. | Body `{ decision, notes }` only. Returns `{ flag, audit }`. 400 validation, 404 unknown flag, 409 invalid transition. |
| `GET /risk/:userId` | Compute the advisory risk assessment for one account on demand (read-only). | Does not create flags or audit rows; returns score, severity, recommendation, reasons and safe findings. |

OpenAPI paths and schemas were added to `server/src/docs/openapi.ts` and `docs/openapi.json` was regenerated (`npm run docs:openapi`).

## 8. Web and Android admin experiences

**Web (`AdminConsole` → TrustGuard AI tab, shown only with `flags.review`):**

- Advisory banner and summary cards (active, open, under review, escalated, confirmed, cleared false positive, total).
- Last scan details, severity counts, rule catalogue with descriptions/thresholds, scan button with confirmation, refresh, backend status/severity/rule filters.
- Queue table: created time, rule/category, subject reference (account id prefix, bank reference or request id prefix), severity/score/recommended action, status, first reason, Inspect button.
- Detail panel: all reasons, window/rule version, evidence lines, safe account/request/bank summary, chronological investigation history, decision selector limited to valid transitions for the current status, required notes textarea (3–600), confirmation text that no enforcement happens, and Save decision.
- No ban, suspend, reject or cancel button exists in this panel. Those stay in existing workflows.

**Android (`/app/trustguard`, entry card in AdminHome when `flags.review`):**

- Permission-gated screen with the same advisory wording, status summary cards, scan confirmation sheet, refresh, queue status chips and flag cards.
- Detail view: severity/status chips, reasons, safe evidence, safe subject summary, investigation history, valid decision chips from the overview guide, notes prompt sheet with 3–600 validation and save, scan/refresh actions.
- Route wrapper `mobile/src/app/app/trustguard.tsx`; admin assistant guidance target `admin` opens `/app/trustguard`. The route is also used by the safe AI write-intent guidance for TrustGuard phrasing.

Both UIs are **build/typecheck-verified only**. No browser click-through or Android device/emulator run was possible. See section 10.

## 9. PULSE AI integration (read-only and permission-gated)

- New tool `get_trustguard_summary` in the closed registry (**14 read-only tools at Milestone F**; 21 after Milestone H; 22 after Milestone I) and in the admin agent's allowlist (code F).
- Required permission: `flags.review`. The tool returns only aggregate counts: `totalFlags`, `activeFlags`, `byStatus`, `bySeverity`, `activeByRule`, `advisoryOnly`, `automaticAction: 'NONE'`, `enforcement: 'HUMAN_APPROVAL_REQUIRED'`, `note`, `dataScope`, `generatedAt`.
- It returns **no** account/request/donor/patient identifiers, no evidence, no reasons, no review notes and no audit history. It uses `trustFlag.count` queries only and performs no writes.
- Routing: TrustGuard/fraud/suspicious-account/flagged-user phrasing routes to the admin agent with `get_trustguard_summary` when the actor has `flags.review`; otherwise the deterministic reply reports a permission gap and executes no tool.
- Enforcement wording ("ban this user", "suspend that account") matches write-intent guidance and returns a navigation action to user management only. TrustGuard review wording ("clear this flag", "confirm the suspicious flag") returns navigation to the admin/TrustGuard screen only. PULSE AI has no write tool and cannot change a flag, account, request or inventory.
- Tests cover the 14-tool catalogue, read-only invariant, permission denial without writes, aggregate-only output without private data, successful admin summary, strict input rejection and routing/write-intent behaviour.
- The optional LLM provider remains `NOT_CONFIGURED`; deterministic routing and templates are the tested path.

## 10. Tests, verification and blockers

Automated tests added (DB-free, synthetic fixtures only, fake Prisma client in `server/tests/trustguardFake.ts`):

- `server/tests/trustguard.rules.test.ts` (10 tests): score clamping/boundaries, per-rule aggregation cap and explainable reasons, synthetic-only/no private fields, account anomaly thresholds, session IP/volume thresholds and 24 h window, SOS thresholds including one/two normal requests, duplicate donor records/accepts with non-clinical wording, inventory disposal/release/rapid-add thresholds and per-bank isolation, scan persistence/dedupe/cleared-false-positive suppression/no enforcement, legacy duplicate flag explanation and safe detail.
- `server/tests/trustguard.review.test.ts` (10 tests): 401 on all seven routes, 403 for seven non-reviewer roles (donor, patient, hospital staff/admin, blood bank staff/admin, user manager without `flags.review`), admin access, facility isolation in evidence and query rejection, full review transition/false-positive/reopen chain, required notes and unknown-field rejection, 7-decision audit history, 404s, safe detail without private fields, non-reviewer review leaves flag/audit unchanged, overview/rules/filtered cursor queue/risk assessment, scan rate limit, AI tool permission gating and aggregate-only output, AI routing and write-intent guidance.

Commands run in this environment:

| Check | Result |
| --- | --- |
| `cd server && npm run typecheck` | Pass |
| `cd server && npm run build` | Pass |
| `cd server && npm run docs:openapi` | Pass; `docs/openapi.json` regenerated |
| `cd server && npm run test:unit` | **10 files, 153 tests pass** (133 existing assistant/voice/store tests + 20 new TrustGuard tests) |
| Root `npx tsc -b` | Pass |
| Root `npm run build` | Pass |
| Root `npm run lint` | Pass with 0 errors / 51 warnings (48 baseline warnings + 3 new warnings; no errors) |
| `cd mobile && npm run typecheck` | Pass |
| `cd mobile && npx expo-doctor` | 20/20 checks pass |
| `cd mobile && npm run export:android` | Pass (bundle export; not device testing) |
| `cd server && npm test` (full PostgreSQL suite) | **Blocked:** stops at `globalSetup` — no PostgreSQL service/Docker (`Could not prepare the test database`) |

Blockers and runtime evidence:

- **No browser runtime evidence:** no local PostgreSQL/Docker, so the API cannot start; the web TrustGuard panel and API flows were not clicked through in a browser. Web build and lint pass.
- **No Android device runtime evidence:** no Android SDK, adb, emulator or device exists; typecheck, Expo Doctor and Android bundle export pass but do not replace a device run.
- **No live database runtime:** TrustGuard queries were exercised only through the fake Prisma client; real Prisma query/runtime behaviour (including SQL-level JSON/dedupe and transactions) and the existing PostgreSQL integration suite were not re-run. No schema or migration change was made.
- **No accuracy claim:** thresholds are synthetic heuristics, not evaluated against production fraud/abuse data. There is no measured precision/recall or false-positive rate.
- **No automatic enforcement:** by design. Any future enforcement option would need explicit product/legal approval, separate permission checks, confirmation UI and its own audit tests.

## 11. Known limitations and next steps

- Scan is manual and synchronous; there is no scheduled worker/cron and no streaming ingestion. The scan reads bounded recent windows (24 h / 7 days) with per-query `take` limits.
- Rules currently cover the five categories in Milestone F; transfer anomalies, facility-data mismatch, abnormal 403/access spikes and device/behavioural signals are future ideas, not implemented.
- Inspector/GET detail history is capped at 100 audit entries; web queue shows newest 50 flags (cursor API exists but the UI does not yet add "load more"); mobile queue shows newest 25 in the selected status filter.
- Legacy flags created before Milestone F do not have creation audit rows; their detail history starts with the first Milestone F action. The flag itself is still shown with a synthesized explanation.
- Review notes are stored on `TrustFlag.reviewNotes` (latest) and in each review `AuditLog.metadata.reviewNotes` (history); they are admin-authored, length-bounded and never sent to PULSE AI. Do not type patient/donor secrets into notes.
- Real database integration tests, browser E2E and Android UI tests are still required before a production claim.
- Deferred work from the earlier roadmap (real-time notifications, Socket.IO and background workers) is **not** part of Milestone F and was not started. Milestone G was not started.
