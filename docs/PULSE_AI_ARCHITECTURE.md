# PULSE AI — Architecture (Milestone D)

Date: 2026-12-24  
Milestone: D — PULSE AI conversation engine and secure tool integration  
Branch: `development`  
Related: [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md), [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md) (Milestone A design), [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md), [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md)

Status labels used in this document:

- **Implemented:** real code exists on `development`.
- **Tested (unit, DB-free):** covered by `npm run test:unit` in `server/` without PostgreSQL.
- **Provider NOT_CONFIGURED:** default runtime state. No LLM is called and every reply is labelled deterministic.
- **Build-verified only:** compiles and exports, but no browser or device run was possible in this environment.
- **Planned / not in D:** Milestone E or later (voice, STT, TTS, write tools, predictive analytics, TrustGuard queue, Digital Twin, Resource Router, Document Intelligence, Community Connect, push delivery).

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
| `server/src/modules/assistant/tools.ts` | Closed `ToolRegistry` (permission, strict input schema, timeout, redaction, safe errors) and 13 read-only tools mapped to existing services. | Implemented; Tested (unit) |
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

Operations: list returns the caller's non-deleted conversations with last-message preview and count; get returns the conversation plus its most recent messages in chronological order; delete hard-deletes the caller's own conversation and cascades messages; append exchange inserts both messages and updates title/language/updatedAt in one transaction.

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

Run in `server/`: `npm run test:unit` (uses `vitest.unit.config.ts`, no database, no globalSetup). Result in Milestone D: **74 tests passed across 5 files**:

- `tests/assistant.safety.test.ts` (9): language detection, clinical categories, injection/secret detection, redaction, sanitising, output guard.
- `tests/assistant.provider.test.ts` (9): config resolver, NOT_CONFIGURED provider, fake-fetch success, invalid output, HTTP/network/timeout errors, degraded status with no secret leakage.
- `tests/assistant.tools.test.ts` (9): unknown tool, permission denial, strict schema, redaction, timeout, AppError mapping, default catalogue read-only/permission invariants, 13 tools, agent allowlists.
- `tests/assistant.engine.test.ts` (36): status, NOT_CONFIGURED deterministic answers, free-form fallback, all seven agents, role/permission enforcement, clinical safety, injection, write refusal, Hindi/Marathi, explicit and history language, provider success, disallowed-tool plan rejection, partial plan filtering, output policy block, plan/compose failure fallback, no provider call for blocked/refused requests, audit without content, safe trace.
- `tests/assistant.http.test.ts` (11): 401, status, conversation CRUD, derived redacted title, cross-user isolation (list/get/message/delete), validation, 429 per-user rate limiting, write-intent guidance, permission denial, clinical safety, multilingual reply through HTTP, audit entries without content.

Existing PostgreSQL integration suite (`npm test`) was **not run** in this environment because PostgreSQL at 127.0.0.1:5432 is down and Docker is unavailable. Router HTTP tests use an in-memory store and injected auth; Prisma conversation queries were validated by Prisma Client generation and typecheck, not by a live database test.

## 8. Gaps and next steps

- No LLM provider is configured; real provider behaviour is unverified. Requires user approval and credentials.
- No write tools or write-confirmation cards. Write intents return navigation guidance only.
- No voice/STT/TTS endpoints or UI; Milestone E.
- No separate `ai-service/` Python service; deferred and justified in section 1.
- Multilingual coverage is partial (data headings stay English; Hindi/Marathi need review).
- No streaming, regenerate, rename, feedback or export.
- No browser or Android-device verification of the new assistant UI (build-verified only).
- No database-backed assistant integration tests yet (blocked by local PostgreSQL).
