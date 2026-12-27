# PULSE AI — Architecture (Milestone D)

Date: 2026-12-24  
Milestone: D — PULSE AI conversation engine and secure tool integration  
Branch: `development`  
Related: [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md), [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md) (Milestone A design), [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md), [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md)

Status labels used in this document (verification pass 2026-12-24):

- **Implemented and tested:** real code exists on `development` and is covered by passing DB-free tests (`server/npm run test:unit`).
- **Implemented but runtime-unverified:** code compiles/builds; the browser, device or database runtime path was not executed in this environment.
- **Blocked by environment:** cannot be verified here (PostgreSQL and Docker missing for DB/API/browser flows; no Android SDK, adb, emulator or device for device runs).
- **Provider not configured:** default runtime state (`NOT_CONFIGURED`). No LLM is called and every reply is labelled deterministic. The optional adapter is tested only with a fake `fetch`.
- **Planned:** Milestone E or later (voice, STT, TTS, write tools, predictive analytics, TrustGuard queue, Digital Twin, Resource Router, Document Intelligence, Community Connect, push delivery).

## 1. What was built

PULSE AI is a grounded, text-only, multi-agent coordination assistant. It reads only data the signed-in user is already allowed to read through existing backend services. It never changes data in Milestone D.

**Architecture decision: no separate Python `ai-service/` in Milestone D.** The production roadmap named a FastAPI service. The Milestone D directive requires avoiding unnecessary microservices, and the platform already runs Node.js 22 + Express 5 + TypeScript + Zod with a single Prisma client. The assistant therefore lives inside the existing API as `server/src/modules/assistant/`. This keeps one runtime, one database connection pool, one auth/RBAC layer and one audit log. The `ai-service/` folder and voice endpoints stay deferred to Milestone E, where speech adapters may justify a separate process. The Milestone A design doc is kept as history; this document describes what exists.

### Module layout

| File | Responsibility | Status |
| --- | --- | --- |
| `server/src/modules/assistant/types.ts` | Shared types: actors, agents, tools, replies, trace, audit entries, provider status. | Implemented |
| `server/src/modules/assistant/safety.ts` | Language detection (en/hi/mr), clinical safety rules, emergency guidance, prompt-injection and secret-request checks, text redaction and sanitising, output policy guard, untrusted-text wrapper. | Implemented; Tested (unit) |
| `server/src/modules/assistant/redaction.ts` | Deep sanitises tool output: removes sensitive keys, redacts embedded emails/phones/tokens/secrets, bounds arrays, strings and depth. | Implemented; Tested (unit) |
| `server/src/modules/assistant/provider.ts` | Provider-independent interface, `NotConfiguredProvider`, optional `OpenAiCompatibleProvider` (plan + compose, timeout, strict JSON plan, usage counters), config resolver, degraded status. | Implemented; Tested (unit with fake fetch) |
| `server/src/modules/assistant/agents.ts` | Agents A–G registry, allowlists, permissions, deterministic router, write-intent detection with navigation targets, role-aware starter prompts. | Implemented; Tested (unit) |
| `server/src/modules/assistant/tools.ts` | Closed `ToolRegistry` (permission, strict input schema, timeout, redaction, safe errors) and read-only tools mapped to existing services (14 at Milestone F; 21 at Milestone H, adding `get_my_documents`, `get_shared_documents`, `get_document_summary`, `get_document_status`, plus the Milestone F/G tools; 22 at Milestone I, adding read-only `get_operational_status`). | Implemented; Tested (unit) |
| `server/src/modules/assistant/engine.ts` | Orchestration: safety → write refusal → routing → optional provider plan → tool execution → optional provider compose + output guard → deterministic grounded composer → reply with trace. | Implemented; Tested (unit) |
| `server/src/modules/assistant/conversations.ts` | `ConversationStore` contract, Prisma implementation and in-memory test double. Owner-scoped queries, hard delete, derived redacted title. | Implemented; Tested (unit, in-memory) |
| `server/src/modules/assistant/schemas.ts` | Strict Zod request schemas. | Implemented; Tested (unit) |
| `server/src/modules/assistant/router.ts` | Express router, authentication, per-user rate limiter, validation, audit calls. Mounted at `/api/v1/assistant`. | Implemented; Tested (HTTP via injected auth/store/engine) |

### Request flow (`POST /api/v1/assistant/conversations/:id/messages`)

1. **Auth and ownership:** Bearer token is verified and the user/roles/permissions are reloaded from the database (`createAuthenticate`). The conversation is loaded only when `id`, `userId` and `deletedAt = null` match. Another user's conversation returns 404.
2. **Rate limit:** per-user sliding window, default 30 messages per hour (`AI_RATE_LIMIT_PER_HOUR`). Exceeded requests return `429 RATE_LIMITED`.
3. **Validation:** strict body schema (`message` 1–2000 chars, optional `language` en/hi/mr; unknown fields rejected).
4. **Sanitise + language:** control characters stripped, message bounded, language detected from Devanagari/Latin hints or explicit choice; conversation history language is preserved for follow-ups.
5. **Safety before any provider or tool:** secret/prompt requests are refused; clinical safety categories are blocked with emergency guidance.
6. **Write intents:** any data-changing request returns a deterministic refusal plus `suggestedActions` navigation only. No write tool exists.
7. **Routing:** deterministic router chooses one specialist agent (A–G) and its allowlisted read-only tool(s); UUID request questions route to request status. A role without the needed permission gets a deterministic permission-denied reply and no tool call.
8. **Optional provider planning (only when configured):** model returns a strict JSON plan (`agent`, `language`, ≤3 `toolCalls`). Every call is checked against the chosen agent allowlist, the registered tool list and the actor permissions. A plan that asks only for disallowed tools is rejected and the reply degrades to fixed rules. Provider errors (HTTP, timeout, network, invalid output) degrade safely.
9. **Tool execution:** each call runs through `ToolRegistry.execute`: permission check, strict Zod input, bounded timeout (`AI_TOOL_TIMEOUT_MS`, default 5000 ms), existing service ownership/facility checks, output redaction, safe error codes. Each call writes an `AI_TOOL_CALLED` audit row with metadata only (tool, ok, durationMs, errorCode, agent, conversationId) — never message content or arguments.
10. **Composition:** with a configured provider, the model composes from tool results only. Output is cleaned, redacted and checked by `validateAssistantOutput`. Forbidden claims (guaranteed availability, transfusion/eligibility approval, diagnosis/dose, false dispatch or delivery claims) reject the model text; the reply falls back to deterministic templates and provider status becomes `DEGRADED` with `policyAdjusted: true`. Without a provider (or after a failure), the deterministic composer renders fixed templates from the tool results.
11. **Grounding footer:** deterministic data replies include a data-source line (`Source: ... Data as of ...`), a "never guaranteed / not medical advice" note and the provider notice (`NOT_CONFIGURED` or `DEGRADED`). Model-composed replies include the source line and the same safety note.
12. **Persistence and audit:** the exchange is stored in `AiConversation`/`AiMessage` inside a transaction; the user message is redacted before storage; a default title becomes the first user message (redacted, truncated to 60 chars). `AI_MESSAGE_SENT` is audited with agent, provider status, generatedBy, tool names, safety flags and duration only.

### Reply shape

Every assistant message stores and returns: `content`, `language`, `agent`, `generatedBy` (`LLM` or `DETERMINISTIC`), `providerStatus`, `modelVersion`, `toolSummary`, `dataSources`, `suggestedActions`, `synthetic: false` (no synthetic fixture data), `trace` (safe step outcomes only: safety, routing, planning, tool, composition, validation; no hidden reasoning).

## 2. Provider integration

Default state is **NOT_CONFIGURED**. In this state:

- The provider interface's `plan`/`compose` throw `ProviderError('NOT_CONFIGURED')` and are never called.
- Replies are computed by fixed rules + live authorized tools and are labelled `generatedBy: DETERMINISTIC`, `provider.status: NOT_CONFIGURED`.
- Free-form questions outside the supported question classes get an honest "cannot answer that from your authorized data yet" reply, not invented text.
- No fake AI output is returned, and deterministic replies are never labelled as AI-generated.

To enable the optional `openai-compatible` adapter, set all of these on the API server (never commit real keys):

| Variable | Meaning |
| --- | --- |
| `LLM_PROVIDER` | `openai-compatible` (any other value or empty = NOT_CONFIGURED) |
| `LLM_BASE_URL` | Base URL of the OpenAI-compatible endpoint (no trailing slash needed) |
| `LLM_MODEL` | Model identifier |
| `LLM_PROVIDER_API_KEY` or `LLM_API_KEY` | API key (server-side only; never returned by status, logs or audits) |
| `LLM_TIMEOUT_MS` | Optional, 1000–60000, default 15000 |
| `AI_RATE_LIMIT_PER_HOUR` | Optional, default 30 |
| `AI_TOOL_TIMEOUT_MS` | Optional, 500–30000, default 5000 |
| `AI_CONTEXT_MESSAGES` | Optional, 2–40, default 10 |

Partial configuration is reported as `NOT_CONFIGURED` with an "incomplete" message that contains no secret values. A configured provider that fails (HTTP error, timeout, network, invalid plan/answer) or fails the output policy is reported as `DEGRADED` and the reply uses deterministic grounded text. Real provider calls are **not tested against a live service** in this milestone; the adapter is tested with an injected fake `fetch`. No paid account or key was created. Milestone E voice work and other services are out of scope.

## 3. Data model (additive migration)

Migration: `server/prisma/migrations/20261223120000_add_ai_conversations/migration.sql` (additive only; existing tables untouched).

- `AiMessageRole` enum: `USER`, `ASSISTANT`, `SYSTEM`.
- `AiConversation`: `id` (uuid v7), `userId` → `User` (cascade), `workspace`, `title` (default `New conversation`, varchar 120), `language` (default `en`), `createdAt`, `updatedAt`, `deletedAt`. Indexes: `[userId, updatedAt]`, `[userId, deletedAt]`.
- `AiMessage`: `id`, `conversationId` → `AiConversation` (cascade), `role`, `content`, `language`, `agent`, `providerStatus`, `generatedBy`, `modelVersion`, `toolSummary` (JSON), `dataSources` (JSON), `suggestedActions` (JSON), `synthetic` (boolean, default false), `createdAt`. Index: `[conversationId, createdAt]`.

Operations: list returns the caller's non-deleted conversations with last-message preview and count; get returns the conversation plus its most recent messages in chronological order; delete hard-deletes the caller's own conversation and cascades messages; append exchange inserts both messages and updates title/language/updatedAt in one transaction. To keep user/assistant order stable when PostgreSQL evaluates `CURRENT_TIMESTAMP` once per transaction, `appendExchange` writes explicit increasing timestamps (user, then assistant +1 ms) and list/get order by `createdAt` then `id`.

Migration verification status: schema, migration SQL, indexes, foreign keys and cascade rules were reviewed statically and Prisma validate/generate pass. Applying the migration, `prisma migrate status`, drift checks and live cascade checks are **blocked by environment** because there is no local PostgreSQL service, no Docker engine and no `psql`. No database reset or table drop was attempted.

## 4. API endpoints

All require a Bearer access token. Mounted at `/api/v1/assistant`; documented in `docs/openapi.json` (version 0.6.0).

| Method | Path | Success | Errors | Notes |
| --- | --- | --- | --- | --- |
| GET | `/status` | 200 `{ assistant: { name, tagline, provider, agents, suggestedPrompts, languages, capabilities } }` | 401 | No secrets. Role-aware agent availability and starter prompts. |
| GET | `/conversations` | 200 `{ items: ConversationSummary[] }` | 400, 401 | `limit` 1–50, default 20. Own conversations only. |
| POST | `/conversations` | 201 `{ conversation }` | 400, 401 | Strict body; null body treated as `{}`. Audited `AI_CONVERSATION_CREATED`. |
| GET | `/conversations/:id` | 200 `{ conversation, messages }` | 400, 401, 404 | 404 for missing or another user's conversation. |
| DELETE | `/conversations/:id` | 200 `{ status: 'deleted' }` | 400, 401, 404 | Hard delete, own only. Audited `AI_CONVERSATION_DELETED`. |
| POST | `/conversations/:id/messages` | 201 `{ conversation, userMessage, assistantMessage, trace }` | 400, 401, 404, 429 | Per-user rate limit. Audited `AI_MESSAGE_SENT` and `AI_TOOL_CALLED`. No message content in audit. |

Not implemented in D: regenerate, streaming, feedback, rename, export, voice/transcribe/synthesis. "Rename" was not required by the directive and stays out of scope.

## 5. Clients

### Web (`src/features/assistant/AssistantLive.tsx`)

- Replaces the Milestone B `AssistantPlanned.tsx` placeholder. `AppShell` navigation label is `PULSE AI`; overview card links to it.
- Provider banner shows `NOT_CONFIGURED` / `DEGRADED` / `CONFIGURED` with the server message and the read-only/safety statement.
- Conversation sidebar: list, new chat, open (loads messages), inline confirm delete. Empty, loading and error states with retry.
- Chat panel: user and assistant bubbles, agent name, provider/generated-by badges, tool summary chips, data-source footer, suggested-action buttons that only navigate to existing screens (`sos`, `home`, `privacy`, `facility`, `inventory`, `verify`, `users`, `requests`).
- Composer: message textarea (2000 chars, Enter sends, Shift+Enter newline), reply-language select (Auto/English/Hindi/Marathi), starter prompts from `/status`, sending state and error banner. Role-scoped copy shows the signed-in user's name.
- **Build-verified only:** `npm run build` and `npm run lint` pass (0 errors). No browser flow was run because local PostgreSQL is down, so the API cannot start in this environment.

### Android (`mobile/src/features/assistant/AssistantScreen.tsx`, route `mobile/src/app/app/assistant.tsx`)

- Entry card `PULSE AI` on the role home (`mobile/src/features/home/HomeScreen.tsx`) opens `/app/assistant`. This avoids exceeding the 5-tab limit per workspace.
- Screen uses existing primitives (`Screen`, `PageHeader`, `Card`, `Button`, `Field`, `SelectChips`, `ConfirmSheet`, `Banner`, `LoadingState`, `ErrorState`, `EmptyState`, `StatusBadge`, `SafetyNote`).
- Same features as web: provider banner, conversation list/new/auto-open first/open/delete with confirm, message thread with agent/provider/tool/source details, suggested-action navigation, starter prompts, composer with language chips, pull-to-refresh, offline-safe sends (`onlineOnly`, no auto retry), error banners.
- **Build-verified only:** `npm run typecheck`, `npx expo-doctor` (20/20) and `npm run export:android` pass. No Android SDK, adb, emulator or device exists here, so the screen was not viewed or interacted with on a device.

## 6. Multilingual foundation

- `detectLanguage` detects English, Hindi and Marathi from Devanagari text and common Latin hints (Hinglish / Marathi Latin). Explicit `language` wins; for plain text without hints the previous assistant language is kept for follow-ups.
- Deterministic notices, greetings, help, SOS explanation, safety refusals, permission-denied, timeout/error text and the provider notice exist in `en`, `hi` and `mr`. Data labels, record codes, enum statuses and tool names stay unchanged in every language.
- Templates are a foundation, not a full translation: data list headings and some table labels remain English; review by a native medical translator is needed before production. No voice, speech recognition or speech synthesis is part of D.

## 7. Testing

Run in `server/`: `npm run test:unit` (uses `vitest.unit.config.ts`, no database, no globalSetup). Milestone F snapshot (2026-12-25): **153 tests passed across 10 files** (assistant, voice, conversation store and TrustGuard; TrustGuard files added in Milestone F): `trustguard.rules.test.ts` (10 tests) and `trustguard.review.test.ts` (10 tests) cover the five rules, scoring, false positives, scan dedupe/audit, RBAC/facility isolation, review workflow, audit history and the permission-gated aggregate AI summary. Milestone D verification pass baseline was 91 tests across 6 files:

- `tests/assistant.safety.test.ts` (9): language detection, clinical categories, injection/secret detection, redaction, sanitising, output guard.
- `tests/assistant.provider.test.ts` (10): config resolver, NOT_CONFIGURED provider, missing-API-key no-request behaviour, fake-fetch success, invalid output, HTTP/network/timeout errors, degraded status with no secret leakage.
- `tests/assistant.tools.test.ts` (10): unknown tool, permission denial, strict schema, redaction, timeout, AppError mapping, donor cross-target input rejection, default catalogue read-only/permission invariants, 14 tools, agent allowlists.
- `tests/assistant.engine.test.ts` (45): status, NOT_CONFIGURED deterministic answers, free-form fallback, all seven agents, exact operational questions (patient, donor, hospital staff, blood bank staff, administrator), role/permission enforcement, patient/donor denial of admin and inventory data, safe 403/404 handling, clinical safety, injection, write refusal, Hindi/Marathi, explicit and history language, provider success, disallowed-tool plan rejection, partial plan filtering, output policy block, plan/compose failure fallback, no provider call for blocked/refused requests, account/user role rendering, audit without content, safe trace.
- `tests/assistant.http.test.ts` (12): 401, status, conversation CRUD, derived redacted title, cross-user isolation (list/get/message/delete), validation, 429 per-user rate limiting, write-intent guidance, permission denial, clinical safety, secret refusal + injection audit flags through HTTP, multilingual reply through HTTP, audit entries without content.
- `tests/assistant.conversations.test.ts` (5): Prisma store contract with a fake client (owner-scoped queries, increasing message timestamps in one transaction, ordering tie-break, hard delete, redaction before storage) plus in-memory store isolation/order tests.

The existing PostgreSQL integration suite (`npm test`) is **blocked by environment** and was not run: no local PostgreSQL service exists, the port 127.0.0.1:5432 refuses connections, no Docker engine is running and `psql` is missing. The suite stops at `globalSetup` with "Could not prepare the test database". So existing auth, RBAC, SOS, donor matching, hospital/blood bank, inventory and transfer integration suites were not re-run locally; no regression result is claimed for them. Browser flows and real Prisma conversation queries are also **implemented but runtime-unverified** for the same reason. Router HTTP tests use an in-memory store and injected auth.

## 8. Gaps and next steps

- **Provider not configured:** no LLM provider is configured; real provider behaviour is **implemented but runtime-unverified**. Requires user approval and credentials.
- **Planned:** no write tools or write-confirmation cards. Write intents return navigation guidance only.
- **Planned:** no voice/STT/TTS endpoints or UI; Milestone E.
- **Planned / deferred:** no separate `ai-service/` Python service; justified in section 1.
- **Implemented, partial:** multilingual coverage is partial (data headings stay English; Hindi/Marathi need review).
- **Planned:** no streaming, regenerate, rename, feedback or export.
- **Implemented but runtime-unverified:** web and Android assistant UIs compile, build, lint, pass Expo Doctor and export, but were not viewed in a browser or on a device.
- **Blocked by environment:** no PostgreSQL/Docker, so database-backed API integration tests, migration apply/status/drift checks and browser flows could not run. No Android SDK, adb, emulator or device exists, so Android runtime testing could not run.

## 9. Verification and stabilization pass (2026-12-24)

| Area | Status | Evidence |
| --- | --- | --- |
| Repository preflight | Verified | Branch `development`; HEAD `21cb6a0`; Milestone C `aa34905` present; clean tree at start; `main` and `origin/main` = `10474d9`. |
| Migration and schema review | Implemented, statically verified; DB apply **blocked by environment** | Migration SQL matches schema; Prisma validate/generate pass; no PostgreSQL/Docker/psql available. |
| Assistant + store tests | Implemented and tested | 91/91 passed across 6 files (`npm run test:unit`). |
| Server typecheck/build | Implemented and tested | `npm run typecheck`, `npm run build` pass. |
| Existing full API integration suite | **Blocked by environment** | Stopped at `globalSetup`: could not prepare test database. Not re-run. |
| Web browser flows | **Blocked by environment** | API cannot start without PostgreSQL; no authenticated browser run. Web build and lint pass (0 errors, 40 warnings). |
| Android runtime | **Blocked by environment** | No Android SDK, adb, emulator or device. Typecheck, Expo Doctor 20/20 and Android export pass; export is not device testing. |
| Provider | **Provider not configured** | Status remains `NOT_CONFIGURED`; no account, key or paid service added. |

Defects reproduced and fixed in this pass:

1. **Admin question routing:** "Show pending facility verifications." fell through to the general fallback instead of the Administrative agent (and a patient asking the same question got the fallback instead of a permission denial). Fixed in `agents.ts` routing patterns (`pending (facility )?verifications?`, `facility verifications?`, `facility verification status`; removed the broad `verification status` trigger). Regression tests cover the exact admin question and patient/donor permission denials.
2. **Role list rendering:** string arrays (user roles and profile roles) were passed through an object-only helper, so admin user summaries and account summaries showed `roles: none`. Fixed with a `stringList` helper in `engine.ts`; regression tests assert `roles: ADMIN` and `Roles: DONOR` while contact details stay hidden.
3. **Message ordering hardening:** PostgreSQL evaluates `CURRENT_TIMESTAMP` once per transaction, so the user and assistant messages inserted in one transaction could share a timestamp and return in an unstable order. `conversations.ts` now writes explicit increasing timestamps and adds an `id` tie-break to message ordering; a fake-client store contract test covers this.

Minor cleanup: removed one dead no-op expression in `AssistantLive.tsx`. No new features, agents, tools, voice or paid services were added.
