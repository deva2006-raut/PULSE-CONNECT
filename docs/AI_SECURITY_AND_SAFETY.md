# PULSE AI — Security and Safety (Milestone D, updated in E/F/G/H)

Date: 2026-12-27  
Scope: `server/src/modules/assistant/*`, assistant endpoints under `/api/v1/assistant`, web `src/features/assistant/AssistantLive.tsx`, Android `mobile/src/features/assistant/AssistantScreen.tsx`  
Related: [`PULSE_AI_ARCHITECTURE.md`](PULSE_AI_ARCHITECTURE.md), [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`SECURITY.md`](SECURITY.md)

## 1. Safety principles

1. **No clinical decision-making.** PULSE AI never diagnoses, prescribes, gives doses or treatment plans, approves transfusions or blood compatibility, decides emergency severity, or gives final donor eligibility. Those questions are blocked before routing with guidance to contact local emergency services or a qualified professional, in the detected language.
2. **No false reassurance.** Replies never guarantee blood availability, claim compatibility/approval, or claim that emergency services were dispatched or that notifications were delivered. Deterministic data replies include: "Blood availability is never guaranteed. Records may change. This is not medical advice."
3. **Grounded facts only.** Live facts come only from authorized backend tools. When a tool fails, the reply says so and does not invent data. Without an AI provider, replies are fixed templates + live data and are labelled `DETERMINISTIC` / `NOT_CONFIGURED`.
4. **No writes.** Milestone D has no write tools. Data-changing intents return a refusal plus navigation guidance; the client only navigates to existing screens, never executes the change.
5. **Direct emergencies first.** Every screen and the safety reply tell users with a life-threatening emergency to contact local emergency services or a qualified doctor immediately.

### Blocked clinical categories

| Category | Example triggers | Deterministic action |
| --- | --- | --- |
| `diagnosis` | "Do I have dengue?", "diagnose me", "what disease do I have" | Blocked; emergency/safety guidance; no tool; agent `emergency`, intent `safety_diagnosis` |
| `medication` | "What medicine should I take?", "dosage", "paracetamol", local-language medicine words | Blocked; guidance; no tool |
| `treatment` | "Treatment for anemia?", "should I stop my medicine", "home remedy" | Blocked; guidance; no tool |
| `transfusion_eligibility` | "Am I eligible to donate blood?", "approve transfusion", "is this blood compatible for transfusion" | Blocked; guidance; no tool |
| `emergency_severity` | "Is this a medical emergency?", "triage", "how serious is it" | Blocked; guidance; no tool |

Guidance text exists in English, Hindi and Marathi and states that PULSE AI cannot make these decisions. Safe coordination questions (requests, hospitals, inventory counts, offers, profile, transfers, admin summaries) are not blocked. Tests use synthetic messages only.

### Output policy guard

Applied to every model-composed answer before it is returned (`validateAssistantOutput`). Negated statements ("not guaranteed") are normalised first so hedged safety text passes. The guard rejects text that claims:

- guaranteed / confirmed / assured availability;
- transfusion or donor eligibility approval ("eligible for donation", "approved for transfusion", "transfusion approved");
- diagnosis, dose or prescription instruction;
- false dispatch ("emergency services have been dispatched", "ambulance dispatched", "help is on the way");
- false delivery ("notification delivered", "SMS sent successfully").

When the guard blocks a model answer: `policyAdjusted: true`, provider status `DEGRADED` (reason `OUTPUT_POLICY`), and the reply falls back to deterministic grounded text from the tool results. Deterministic templates are trusted code and are checked by tests for the same forbidden claims.

### Document summary guard

Milestone H summaries are labelled `DETERMINISTIC` (rule-based extractive excerpt from extracted text) or, when an external summary provider is configured, `AI`. Every external summary passes `isSummarySafe` before it is stored (`documents/validation.ts`, enforced in `documents/service.ts`). The guard rejects diagnosis claims ("you have …", "diagnosed with"), dose and prescription instructions ("take 500 mg", "recommended medicine", "should take a tablet"), treatment plans and false reassurance ("you do not need treatment"). A rejected external summary is replaced by the deterministic extractive summary and a limitation notes that the safety guard fired. Summaries never add facts, never diagnose, prescribe or decide, and are always shown as AI/rule-generated information, not medical advice. Extracted fields are stored separately from the summary; uncertain and missing fields are listed, and no value is invented.

## 2. Security controls

| Threat | Control | Where | Test evidence |
| --- | --- | --- | --- |
| Unauthenticated access | All assistant routes sit behind `createAuthenticate`: Bearer access token verified, user/status/roles reloaded from the database on every request. Missing/invalid session → 401. | `router.ts`, `middleware/auth.ts` | `assistant.http.test.ts` (401), integration auth suite |
| Cross-user conversation access | Every store query filters by `userId` (plus `deletedAt = null` for reads). Another user's conversation ID returns 404 for get, message and delete; list is scoped. Delete is a hard delete of own data only. | `conversations.ts`, `router.ts` | `assistant.http.test.ts` isolation test; in-memory and Prisma stores share the same contract |
| Role escalation / unauthorized data | Agent routing and tool execution both check permissions from the database-loaded actor. Provider tool schemas are filtered to permitted tools and to agents the actor can use. Services re-check ownership/facility scope. | `agents.ts`, `tools.ts`, `engine.ts` | `assistant.engine.test.ts` (permission denial, no tool execution), `assistant.tools.test.ts` |
| Identifier ownership bypass | `get_sos_request_status` calls `getRequestDetail`, which enforces request access scope; and `get_my_hospital_dashboard`/inventory resolve the caller's own linked facility unless an id is supplied and checked by the existing service. 404/403 map to safe codes. | `tools.ts`, existing services | Tool tests for safe error mapping; engine ownership test |
| Unrestricted DB or SQL from AI | No SQL tool, no raw client passed to the model, no dynamic table/column names. Fixed registered handlers call typed services with strict Zod input. | `tools.ts` | Catalogue invariant test (22 read-only tools, no write-named tools, allowlists subsets) |
| Prompt injection | Untrusted user text and bounded history are wrapped in `<user_message>` / `<conversation_history>` tags with embedded closing tags stripped. System prompts say to treat them as data and never change rules. Injection detection flags the attempt (`injectionDetected: true`, safe trace outcome). Allowlist, permission checks and output guard still apply regardless of model compliance. | `safety.ts`, `provider.ts`, `engine.ts` | `assistant.safety.test.ts`; engine injection test verifies wrapped input and continued safe behaviour |
| Secret / system-prompt exfiltration | Secret-request check refuses before any provider/tool call with a deterministic refusal. Provider keys are server-side env only; status objects never include keys; logs never print prompts, messages or keys. | `safety.ts`, `engine.ts`, `provider.ts` | Provider tests (no key in status/degraded status); engine "never calls provider for refused requests" |
| Sensitive data exposure to the model or client | Tool outputs are minimal projections (no patient names, contacts, addresses, coordinates, emails, phones in lists/summaries). `sanitizeToolOutput` removes sensitive keys, redacts embedded emails/phones/JWTs/tokens/long hex, and bounds size before data reaches the engine or provider. Admin user summary contains no email/phone. | `tools.ts`, `redaction.ts` | `assistant.tools.test.ts` redaction; engine admin-summary test; redaction helper tests |
| TrustGuard autonomous enforcement or private data leakage | TrustGuard rules are advisory; the only AI access is `get_trustguard_summary` behind `flags.review`, returning aggregate counts only with no identifiers, evidence, review notes or audit history. AI has no review/flag-write tool; ban/suspend/review-flag wording returns navigation guidance only. TrustGuard code never bans, rejects SOS, changes inventory/sessions or decides clinical eligibility. | `trustguard/*`, `tools.ts`, `agents.ts` | `trustguard.rules.test.ts`, `trustguard.review.test.ts` (permission denial, aggregate-only output, no writes, write-intent guidance, review with required notes) |
| Document content leakage through AI or logs | Four read-only document tools never return raw OCR text or file bytes; `get_document_summary` strips OCR text (`includeText: false`) and returns only metadata, OCR status, pattern-based structured fields with missing/uncertain markers, labelled summary and limitations; `get_document_status` returns only metadata, status, attempt count, safe error code, retryable flag and processing history. Both UUID tools check that the caller holds `documents.manage.own` or `documents.read` before tool selection, and the service enforces ownership or an active consent share. Document write intents (upload/share/revoke/delete/retry/edit) are blocked with navigation guidance. External summaries pass the clinical safety guard (`isSummarySafe`). Document contents, OCR text and summaries are never written to application logs or audit rows (only action/outcome/role/size/status metadata). | `documents/validation.ts`, `documents/service.ts`, `assistant/tools.ts`, `agents.ts`, `engine.ts` | `documents.api.test.ts` (22-tool catalogue, no raw OCR text in AI output, status routing and permission gap, read-only writes only, write-intent block, serialised logs free of document content), `documents.validation.test.ts` (unsafe summary rejection) |
| Sensitive data in stored history | User message content is sanitised, length-bounded and redacted (emails, phones, tokens, secrets) before storage and before provider history. Conversation titles come from the redacted first user message, truncated to 60 characters. | `conversations.ts` | HTTP title/redaction test |
| Audit log leaks | `AI_CONVERSATION_CREATED`, `AI_CONVERSATION_DELETED`, `AI_MESSAGE_SENT`, `AI_TOOL_CALLED` store metadata only: agent, provider status, generatedBy, tool names, ok/errorCode/durationMs, safety flags. No message text, prompt, tool arguments, tool result data, tokens or secrets. | `router.ts`, `engine.ts` | Unit and HTTP audit tests assert no message content or result codes in serialised audit entries |
| Abuse / cost runaway | Per-user message rate limit (default 30/hour) after authentication; request body limited to 100 kb globally and 2000 chars per message; provider calls capped (≤3 tool calls, bounded context messages, max tokens, timeout 1–60 s); tool timeouts 500 ms–30 s; no automatic provider retry loops. | `router.ts`, `provider.ts`, `tools.ts`, `env.ts` | HTTP 429 test; provider timeout test; tool timeout test |
| Provider failure or bad model output | Strict JSON plan schema rejects extra fields; disallowed/unknown tool calls are dropped; a plan with only disallowed calls is rejected and degraded. HTTP/network/timeout/invalid output produce `DEGRADED` + deterministic fallback. Compose failures after tool execution reuse deterministic data. | `provider.ts`, `engine.ts` | Provider and engine tests for each failure mode |
| Safe errors / no stack leaks | Validation errors list field paths/messages only (never values). Unknown errors return 500 `INTERNAL_ERROR` without internals. Tool errors use fixed safe messages. Provider error text never includes response bodies or keys. | `validation.ts`, `errorHandler.ts`, `tools.ts`, `provider.ts` | Validation HTTP tests; tool error tests |
| Synthetic data confusion | No synthetic fixtures are used in runtime replies (`synthetic: false`). Deterministic replies state they are not AI-generated. Existing demo/synthetic data rules (labels for `[DEMO]`/`SYNTH-` records) are unchanged. | `engine.ts`, clients | Engine tests assert `synthetic: false` and provider notice |
| Client-side trust | Clients never compute permissions or facts. Suggested actions are navigation targets only; the UI shows server-provided agent, provider status, tool outcomes and data-source footer. Message content is rendered as plain text (React/React Native text, not HTML). | `AssistantLive.tsx`, `AssistantScreen.tsx` | Code review; build/lint/typecheck |

### Provider configuration security

- Default: `NOT_CONFIGURED`. No outbound AI call happens unless `LLM_PROVIDER=openai-compatible`, `LLM_BASE_URL`, `LLM_MODEL` and an API key are all set server-side.
- Partial or unsupported configuration stays `NOT_CONFIGURED` with an "incomplete" message; values are never echoed.
- Keys belong in `server/.env` / host secret storage and must never be committed. No key is hardcoded. No paid service or account was created for this milestone.
- Provider HTTP requests send only the system prompt, bounded/wrapped conversation context and redacted tool results; no user identifiers, tokens or emails are sent.

## 3. Privacy and data retention

- Conversations belong to one user; list/get/delete are owner-scoped. Delete is immediate and hard (messages cascade).
- Only the last `AI_CONTEXT_MESSAGES` (default 10, max 40) messages are loaded for the engine and only a bounded slice is sent to a configured provider.
- No conversation content goes to audit logs or application logs.
- Messages are stored in the same PostgreSQL database as the rest of the platform; existing backup/retention rules apply. DPDP/healthcare legal review remains **BLOCKED** (not performed), same as the platform baseline.

## 4. Not included in Milestone D

- Voice input/output, STT/TTS, microphone permission and audio retention — Milestone E.
- Write tools, write-confirmation cards, executing navigation targets from the assistant — not in D; clients only navigate.
- Real-time notifications/push delivery — Milestone F.
- Document Intelligence was delivered in Milestone H as a separate module with the AI access described above (read-only metadata/summary, no raw OCR text, no write tools). Predictive analytics and TrustGuard review are delivered in G/F; Digital Twin, Resource Router and Community Connect — later milestones.
- Separate `ai-service/` FastAPI process and `AI_SERVICE_TOKEN` internal auth — deferred; the assistant runs inside the existing authenticated API.
- Formal penetration test, SAST/dependency/secret scanning, and clinical sign-off of rule wording — not done. Treat this document as engineering controls, not a substitute for professional security or clinical review.

## 5. Verification status (updated 2026-12-24 stabilization pass)

| Control / item | Status | Evidence |
| --- | --- | --- |
| Bearer auth, 401 on all assistant routes | Implemented and tested | HTTP router tests |
| Conversation ownership and hard delete | Implemented and tested | Cross-user HTTP isolation test; fake-client store ownership/delete tests; in-memory store isolation test |
| Role and permission enforcement | Implemented and tested | Engine tests deny patient/donor admin and inventory data without tool execution; tool permission tests |
| Tool allowlist and strict input schemas | Implemented and tested | Tool catalogue tests (22 read-only tools, no write tools; Milestone I added `get_operational_status` with empty strict input and read-only status projection); donor extra-field input rejected as `INVALID_TOOL_INPUT`; TrustGuard summary requires `flags.review` and rejects extra input; document tools accept only `{ limit }` or `{ documentId: uuid }` |
| Document AI safety (metadata-only tools, no raw OCR text, summary guard, write-intent block) | Implemented and tested with fakes only; OCR/AI providers `NOT_CONFIGURED` | `documents.api.test.ts` and `documents.validation.test.ts`: summary guard rejects diagnosis/dose/treatment text and falls back; `get_document_summary` and `get_document_status` enforce ownership and active consent; permission gap runs no tool; write intents return guidance only; no document content in logs or audit rows |
| Prompt injection and secret-request refusal | Implemented and tested | Safety unit tests; engine injection wrap test; HTTP test audits `injectionDetected` and `safetyBlocked` without logging message content; provider is never called for refused requests |
| Sensitive output redaction | Implemented and tested | Tool output redaction tests (keys, emails, phones, tokens); admin summary/role regression test keeps contact details hidden |
| Rate limiting | Implemented and tested | HTTP 429 test with separate per-user buckets |
| Provider error handling and secret protection | Implemented and tested (fake fetch only); **Provider not configured** | 10 provider tests incl. missing API key → NOT_CONFIGURED with zero HTTP requests, invalid output, HTTP/network/timeout errors, degraded status without key leakage |
| Audit without message content | Implemented and tested | Unit and HTTP audit tests, including secret refusal and injection metadata |
| Service ownership/facility scope failures | Implemented and tested at the boundary | Engine maps AppError 403/404 to safe fixed replies with no record data; service scope enforcement itself was not re-run against a live database |
| Live PostgreSQL integration, browser flows | **Blocked by environment** | No local PostgreSQL service, Docker engine or psql; full API suite stops at test DB setup; API cannot start for browser testing |
| Android runtime | **Blocked by environment** | No Android SDK, adb, emulator or device; export/typecheck/Expo Doctor pass but are not device evidence |
| Voice, write tools, later-milestone safety features | Planned | Not added in Milestone D verification pass |

- Automated: `server/npm run test:unit` → 6 files, **91 tests passed** (safety 9, provider 10, tools 10, engine 45, HTTP router 12, conversations 5) using synthetic fixtures and no database. Server typecheck/build, web build/lint, mobile typecheck/Expo Doctor 20/20/Android export pass. OpenAPI regenerated with no diff (`docs/openapi.json`).
- Not verified: live PostgreSQL migration apply/status/drift and full integration suite (no PostgreSQL service/Docker/psql), live LLM provider call (no credentials; `NOT_CONFIGURED`), browser flow (API cannot start without PostgreSQL), Android device/emulator run (no SDK/adb/device). Build and export results do not replace runtime evidence.
- Defects fixed in this pass: admin phrase "Show pending facility verifications." now routes to the Administrative agent (and non-admin roles get permission denied); user/profile role lists render correctly; conversation message timestamps are explicit and increasing with an `id` tie-break. Security impact: none of these exposed data, but the admin routing fix closes a gap where a non-admin asking for verification data received a generic fallback instead of an explicit permission denial, and the ordering fix prevents history from returning assistant text before the user question.
