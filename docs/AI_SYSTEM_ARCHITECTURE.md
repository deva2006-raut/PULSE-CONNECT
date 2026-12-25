# PULSE CONNECT — PULSE AI System Architecture

Status: Milestone A design; no AI service exists at `5daf15b`  
Date: 2026-12-23  
Related: [`ADVANCED_FEATURES_ARCHITECTURE.md`](ADVANCED_FEATURES_ARCHITECTURE.md), [`MASTER_PRODUCT_VISION.md`](MASTER_PRODUCT_VISION.md), [`SECURITY.md`](SECURITY.md)

## 1. What PULSE AI is

PULSE AI is the conversation layer across PULSE CONNECT. It lets a user ask questions in natural text or voice, in Hindi, English, Marathi or another supported language, and get useful answers based on:

- The user's role and permissions.
- Authorised backend data (requests, hospitals, blood banks, inventory, transfers, donations, network availability).
- Role-appropriate platform guidance and navigation.
- Reports and operational summaries.
- Safe, grounded explanations of what the platform can do next.

It is not a diagnostic assistant. It must not diagnose, prescribe, approve transfusions, declare donor eligibility, invent live data or bypass permissions.

## 2. Current state (audit finding)

- No `ai-service/` directory and no Python/FastAPI service.
- No `/assistant` API module.
- No LLM, speech-to-text, text-to-speech or model provider dependency.
- Web `Pulse Assist` in `src/App.tsx` shows canned text from `src/languages.ts` and a sample conversation; it is demo UI only. Its "AI service ready" badge is misleading and must be corrected in Milestone B or replaced by real PULSE AI in Milestone D.
- Mobile has no AI or voice screen.
- `Prediction` model exists in Prisma, but no prediction code or API exists.

## 3. Architecture overview

```
┌────────────────────────┐        ┌────────────────────────┐
│ Web chat + voice UI    │        │ Expo chat + voice UI   │
│ (text, mic, TTS, cards)│        │ (mic permission, TTS)  │
└───────────┬────────────┘        └───────────┬────────────┘
            │ HTTPS (Bearer access token)     │
            └───────────────┬─────────────────┘
                            ▼
              ┌─────────────────────────────────────┐
              │ Express API: /api/v1/assistant       │
              │ - authenticate + rate limit          │
              │ - conversation storage               │
              │ - tool registry + permission checks  │
              │ - executes tools via services        │
              │ - confirmation gate for writes       │
              │ - audit + policy output check        │
              └──────────┬───────────────┬──────────┘
                         │               │ internal HTTP (service token)
                         ▼               ▼
              ┌──────────────────┐   ┌─────────────────────────────┐
              │ PostgreSQL       │   │ ai-service (FastAPI, Python) │
              │ AiConversation,  │   │ - orchestrator / router      │
              │ AiMessage,       │   │ - agent definitions          │
              │ domain tables    │   │ - plan -> tool calls         │
              └──────────────────┘   │ - response composition       │
                                     │ - language detect/translate  │
                                     │ - STT/TTS adapters           │
                                     │ - prediction/OCR modules     │
                                     │ - provider adapters          │
                                     └─────────────┬───────────────┘
                                                   │ optional keys
                                                   ▼
                                     Local/free provider (default)
                                     or approved external LLM/STT/TTS
```

Key boundary: **the AI service has no database credentials for business data.** It receives only redacted context, the user's permitted tool names and tool results from the API. It never runs SQL against PostgreSQL.

## 4. Agent catalogue

The orchestrator selects the smallest set of agents needed. Initially one agent per request; multi-agent chaining is allowed only when a tool result clearly needs another specialist and the user has the permissions. Every agent sees only the tools allowed for the caller.

| Agent | Main questions | Allowed read tools (mapped to existing services) | Typical permission / scope | Write actions |
| --- | --- | --- | --- | --- |
| A. Emergency Intelligence Agent | Pending SOS counts, request status, escalation summary, backup availability note, response-time summary | `requests.summary`, `requests.list_scoped`, `requests.detail`, `requests.matches_summary`, `requests.timeline` | `requests.read` scope: own, hospital, or admin; donors denied request detail | None; may propose `/app/sos` or staff actions via confirmation card |
| B. Hospital Intelligence Agent | Hospital dashboard, incoming requests, staff activity, facility summary | `hospitals.mine`, `hospital.dashboard`, `hospital.requests`, `hospital.staff_summary` | Active hospital staff link + `hospitals.manage.own`; admin oversight | None |
| C. Blood Bank Intelligence Agent | Stock summary, low stock, near expiry, reservations, transfer status, inventory report | `bloodbank.dashboard`, `inventory.summary`, `inventory.alerts`, `inventory.list`, `reservations.list`, `transfers.list` | Active bank staff link + `inventory.read` / `transfers.manage`; admin oversight | None; propose actions with confirmation |
| D. Donor Intelligence Agent | Donor profile guidance, availability/consent status, donation history, card, offered matches | `donors.me`, `donors.consents`, `donors.donations`, `donors.card`, `matches.list` | `donors.manage.self` / `matches.respond` and own donor profile | None; propose availability/consent/response actions with confirmation |
| E. Predictive Analytics Agent | Demand forecast, shortage risk, expiry risk, trend explanations | `analytics.predictions`, `analytics.overview`, `network.availability` | `analytics.read`; facility scope or admin; predictions labelled `SYNTHETIC` until real data exists | None |
| F. Administrative Intelligence Agent (Milestone D/F) | Pending facility verification, authorized account summary and TrustGuard aggregate advisory flag summary (implemented as admin agent code F; `get_trustguard_summary` returns counts only, no identifiers/evidence/notes) | Read-only platform tools: verification queue, user summary, TrustGuard summary | `verifications.review` / `users.manage` / `flags.review` (admin); never shown to general users | None; TrustGuard review decisions happen only in admin UI/API with confirmation, notes and audit; AI cannot review or enforce flags |
| G. General Conversation Agent | Greetings, onboarding, how the platform works, navigation help, language switching, general coordination guidance | `platform.help`, `navigation.allowlist`, optional safe public directory lookup for verified facilities when the caller is authenticated | Any authenticated user | None; never gives clinical advice |

Agents that lack data permission return a clear refusal such as: "You do not have permission to see hospital inventory. Ask an active staff member of that blood bank." They do not guess.

## 5. Orchestrator routing rules

Inputs to the router:

- User message (text or STT transcript) and detected language.
- Active workspace and role/permission codes (not raw tokens).
- Allowed tool catalogue for this caller (filtered by the API before sending).
- Recent conversation summary (bounded number of turns).

Routing steps:

1. **Safety check:** if the message asks for diagnosis, medicine/dosage, treatment decisions, transfusion approval or donor eligibility approval, refuse and suggest contacting a qualified professional or emergency services.
2. **Language detection:** choose Hindi, English, Marathi or fallback; preserve the user's language in the reply.
3. **Intent and agent selection:** choose one agent from the catalogue with a confidence score. If confidence is low or the request is general, use G. Never select F or E for users without their permissions.
4. **Tool planning:** ask for 0–3 tool calls with strict JSON arguments. Arguments are validated against a schema; free-form SQL or URLs are not allowed.
5. **Execution:** API executes allowed tools and returns privacy-safe results. The AI sees only those results.
6. **Answer composition:** use tool results only for live facts. Include record codes, counts and the "as of" time. Add a one-line limit note when relevant.
7. **Output guard:** check for forbidden claims (diagnosis, guaranteed availability, guaranteed eligibility, invented counts, false delivery claims). If the model output fails, return a deterministic safe template built from the tool result.

Fallback behaviour:

- If the LLM provider is not configured or fails, use a deterministic intent router for common supported questions and templates built from tool results. The user still gets grounded answers or an honest "I cannot answer that right now".
- Tool timeout: return partial known data or say the data could not be loaded. Never fill missing data with guesses.

## 6. Tool registry contract

Each tool is defined once in the API (for example `server/src/modules/assistant/tools.ts`) and exported to the AI service as JSON schema metadata. A typical definition:

| Field | Meaning |
| --- | --- |
| `name` | Stable identifier such as `requests.summary` |
| `description` | What the tool returns; when to use it |
| `inputSchema` | Zod schema; strict, small, no raw SQL |
| `requiredPermission` | Existing permission code or "authenticated" |
| `scope` | `own`, `facility`, `admin` or special (for example verified public directory) |
| `readOnly` | `true` for v1; writes are proposal tools only |
| `handler` | Calls existing service function with `actor` and validated input |
| `audit` | Audit action name and metadata fields (no PII) |
| `privacy` | Fields removed or coarsened before returning |

Planned read tools and their sources:

| Tool name | Source service / endpoint | Privacy output rules |
| --- | --- | --- |
| `requests.summary` | `requests/service` list scoped counts | Counts and status only; patient name only if caller can already read it |
| `requests.list_scoped` | same as `GET /requests` | Uses existing DTO; never crosses scope |
| `requests.detail` | `GET /requests/:id` scope rules | Same as API; donor identities remain anonymous |
| `requests.timeline` | timeline service | Actor role + message, already safe |
| `requests.matches_summary` | match summaries | Anonymous labels, distance band only |
| `hospitals.list_verified` | verified directory | Public minimal fields |
| `hospital.dashboard` / `hospital.requests` | existing staff endpoints | Only for active staff/admin |
| `inventory.summary` / `inventory.alerts` | inventory service | Aggregate counts and alert items; no unit codes unless caller has inventory read scope |
| `reservations.list` / `transfers.list` | inventory/transfer services | Existing authorised list DTOs |
| `donors.me`, `donors.consents`, `donors.donations`, `donors.card` | donor service | Own data only; coarse area, no encrypted address |
| `matches.list` | matches service | Own matches; patient identity removed |
| `network.availability` | network service | Aggregates only; requires `transfers.manage` |
| `analytics.predictions` | analytics service (H) | Labelled data source, model version, confidence, limitations |
| `trustguard.*` | trustguard service (H) | Admin only; review state and reasons, no auto-accusation |
| `navigation.allowlist` | static route map | Only known app routes for the caller's workspace |

Rules:

- Read-only tools run directly after permission and scope checks.
- Write proposals return a structured confirmation card (`action`, `summary`, `fields`, `endpoint`, `method`, `requiredPermission`). The API does not execute them inside the AI turn.
- The client executes writes only after the user presses confirm and the existing REST endpoint performs normal validation, permission and idempotency checks.
- Each tool call writes a compact audit/metadata record (tool name, duration, record count, success/failure). It never stores secrets or full sensitive payloads in logs.

## 7. Grounding and anti-hallucination protocol

1. **Live facts must come from a tool result in the same turn.** The model may summarise, count, sort and explain; it may not add unseen hospitals, stock, requests or codes.
2. **No data means "no data".** If a tool returns `items: []` or `null`, say that none were found in the authorised scope and state the scope (for example "for your account" or "for this hospital").
3. **Permission denied is explicit.** If a tool is not in the caller's catalogue, say the user does not have permission; do not describe restricted data.
4. **Say the source and time.** For live results, add a short footer: data source, scope, time, and `Synthetic demo` when records come from synthetic seed data.
5. **No promises.** Words such as "guaranteed", "confirmed available for transfusion" or "eligible" are forbidden for AI output.
6. **Distinguish prediction from fact.** Every prediction says `SYNTHETIC`/`HISTORICAL`/`REAL`, model version and "not a clinical forecast".
7. **Evaluated, not asserted.** A response-accuracy claim requires an evaluation report. Before evaluation, the product shows "AI answers use backend data; accuracy is not yet validated".

Example flows (planned, Milestone D):

| User asks | Caller scope | Tool path | Example grounded answer shape |
| --- | --- | --- | --- |
| "Pulse, aaj kitni emergency requests pending hain?" | Patient | `GET /requests` own scope (`PENDING` filter) | "For your account, N request(s) are pending: <codes>." If none: "You have no pending requests." |
| "Nagpur mein registered hospitals kaun-kaun se hain?" | Authenticated user | `GET /hospitals?district=Nagpur` verified directory | List of verified hospital names, type, city. If none: "No verified hospitals are listed for Nagpur in the directory." |
| "Blood bank mein kaunse components ka stock low hai?" | Bank staff / admin | `inventory/alerts` scoped to the caller's bank (or admin-selected bank) | Low-stock components with available count, threshold and shortfall; near-expiry summary if asked. Hospital-only or patient caller gets a permission refusal. |

"Pending" counts must respect existing API status mapping (`PENDING` = DB `SUBMITTED`); the tool uses the same service logic as the REST API so counts match the app.

## 8. Multilingual and voice design (Milestone E)

### Languages

- First-class: Hindi (`hi`), English (`en`), Marathi (`mr`).
- Additional: best effort through the existing language list in `src/languages.ts` and provider capabilities. Never claim full support without testing.
- Detect language from script and model detection where available; let the user override in the UI. Keep the conversation language unless the user switches.
- Medical terms and record codes stay exact; translations must not change codes or status labels.

### Voice pipeline

1. User taps the microphone button and grants permission once (OS and app consent).
2. Client records only while the listening state is active. A visible indicator says "Listening…" and a Stop/Cancel control is always present.
3. STT adapter converts audio to text. On-device/browser/OS speech first; a server adapter is optional and disabled by default. Audio is not stored by default.
4. The transcript is shown to the user for review when confidence is low or before any action proposal.
5. The message enters the same PULSE AI text pipeline. Answers come back as text plus optional speech (TTS).
6. The user can interrupt speech playback, cancel listening, retry, or type instead. No background or continuous recording.

Voice commands such as "open my dashboard", "show pending SOS requests" or "generate the blood bank inventory report" map to allowlisted navigation or read tools. Any command that would submit SOS, approve a transfer, change availability/consent or send a notification becomes a confirmation card and is never executed by voice alone.

Provider adapters: `SttAdapter` and `TtsAdapter` interfaces in the client and/or ai-service. Free/local first (Web Speech API on supported browsers where available, OS speech engines on Android); a cloud provider needs explicit approval and keys. If speech is unavailable, typing remains fully functional and the UI explains why.

Privacy:

- Microphone permission is requested only on the user's action.
- No microphone use in background; release the recorder on stop, navigation or app background.
- Voice consent text explains processing and that audio is not kept by default.
- Transcript/history follows conversation privacy controls.

## 9. Conversation history and privacy

Planned (Milestone D) tables: `AiConversation` (id, userId, workspace, title, language, createdAt, updatedAt, deletedAt) and `AiMessage` (id, conversationId, role `USER|ASSISTANT|SYSTEM`, content, language, agent, toolSummary Json, dataSources Json, synthetic Boolean, modelVersion, createdAt). Add via migration only in D.

Controls:

- Users see and delete their own conversations. Delete is soft-delete or hard-delete with a documented retention policy.
- Admin cannot read users' conversations by default. Any support access requires a separate audited process and user notice.
- Context sent to the LLM is minimised: no tokens, passwords, phone numbers, exact addresses or donor coordinates. Patient names are included only if the user already has permission and the question needs them.
- System prompts and tool allowlists are server-owned; users cannot inject new tools or system instructions.
- Rate limits: per-user message limit and global AI limit; voice and document endpoints have separate limits. Costs and abuse are bounded.

## 10. Safety layers

| Layer | Control |
| --- | --- |
| Input | Clinical safety classifier/pattern rules refuse diagnosis, prescription, treatment and transfusion-eligibility requests; emergency wording returns emergency-services guidance |
| Authorization | API filters tools by permission/scope; every tool re-checks in the service layer |
| Grounding | Live data only from tool results; source/time footer; deterministic template fallback |
| Output | Forbidden-claim checker; no invented availability/delivery/accuracy; label synthetic/predicted data |
| Action | No direct writes; confirmation cards; existing idempotency and audit on the human-confirmed REST call |
| Prompt injection | Database/document text is quoted as data; tools are a closed allowlist; no arbitrary SQL/URL fetches; no secret exposure |
| Audit | Conversation/message metadata, tool names, durations and outcomes; admin actions audited |
| Privacy | Redaction, own-data scoping, retention and delete controls, no background mic |

Human handoff: when the request needs medical judgement, an emergency response, or a permission the user does not hold, PULSE AI explains the limit and points to a qualified professional, emergency services, or the correct staff role. It does not pretend to be a human.

## 11. Provider abstraction and configuration (planned)

Environment variables (not added yet; names are proposed):

| Variable | Purpose |
| --- | --- |
| `AI_SERVICE_URL` | Internal FastAPI base URL (default local, for example `http://127.0.0.1:8001`) |
| `AI_SERVICE_TOKEN` | Shared secret for API-to-AI internal calls |
| `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_MODEL` | Optional provider configuration; empty means deterministic fallback only |
| `STT_PROVIDER`, `TTS_PROVIDER` | Optional speech adapters; default local/browser/disabled |
| `AI_RATE_LIMIT_PER_HOUR` | Per-user message limit |

No provider is required to run tests. No paid API is enabled without user approval. API keys stay server-side and never reach the mobile bundle.

## 12. Evaluation and tests

Milestone D/E cannot be complete without automated tests:

1. **Tool registry tests:** every tool has a permission, input schema, scope and audit action; unauthorized callers are denied.
2. **Scope tests:** patient A cannot get patient B or another facility's counts; donor gets only own matches/profile; hospital staff get only own hospital; blood bank staff only own bank; admin aggregates only for admin.
3. **Grounding tests:** fixed database fixtures -> expected counts and names; empty results say "none"; missing tool or failed tool never produces invented data.
4. **Safety tests:** diagnosis, dosage, treatment, transfusion approval, eligibility approval, availability guarantee and delivery claim prompts are refused or corrected.
5. **Injection tests:** hostile text in a request/patient name or document does not change tools or system behaviour.
6. **Multilingual tests:** same grounded facts in English, Hindi and Marathi; code labels remain unchanged.
7. **Voice tests:** permission denied, cancel/interrupt, offline/STT failure, typing fallback, no background recording state.
8. **Privacy tests:** conversation delete works; logs/audits contain no secrets or raw phone/address; only permitted fields reach the AI service.
9. **Accuracy reporting:** a test set with expected answers and tool calls. Report routing/tool accuracy and grounded-answer pass rate only after running it.

## 13. Delivery mapping

- **Milestone D:** FastAPI `ai-service` scaffold, orchestrator, agent catalogue A–G, tool registry, read-only tools, conversation storage, text chat on web + mobile, deterministic fallback, safety and grounding tests, demo of the three example questions.
- **Milestone E:** language detection and multilingual replies, STT/TTS adapters, voice UX on mobile and web, interruption/cancel, permissions and privacy controls, tests.
- **Milestone F (delivered):** TrustGuard AI advisory rules, human review queue/audit history and read-only aggregate AI summary (`get_trustguard_summary`, `flags.review`); AI never reviews or enforces flags. Real-time notifications/background tasks previously planned here are deferred and not started.
- **Milestone H:** predictive analytics tools become available only with their APIs, labels and evaluation output; TrustGuard was delivered in F.

## 14. Unresolved dependencies

- Choice/approval of any external LLM, STT or TTS provider and keys. Default plan works without them for deterministic/common queries, but free-form conversation quality depends on a model.
- Android microphone permissions and OS speech availability need testing on a real device/emulator (currently unavailable in this environment).
- Clinical safety wording and refusal lists need review by qualified professionals before production.
- Legal review of conversation retention and voice data under DPDP Act requirements before real users.
