# PULSE CONNECT — Master Product Vision

Status: Milestone A baseline document  
Date: 2026-12-23  
Repository baseline: `development` at commit `5daf15b` (Phase 6)  
Scope: product direction for the advanced expansion. This document does not claim that planned features exist.

## 1. Product identity

- **Name:** PULSE CONNECT
- **Positioning:** AI-Powered Healthcare Emergency & Intelligence Ecosystem
- **Tagline:** One Network. Every Lifesaving Connection.
- **Core promise:** One secure network where patients, donors, hospitals, blood banks and authorised teams coordinate blood emergencies with clear data, honest status and auditable actions.

PULSE CONNECT is a coordination and intelligence platform. It is not a diagnostic system, a treatment system, an autonomous blood-bank system or a replacement for emergency services.

## 2. Why this product exists

Blood emergencies fail for coordination reasons as often as supply reasons:

- The right hospital is not known to the patient.
- A blood bank has stock but nearby facilities do not know what is usable.
- Donors are willing but cannot see verified, relevant requests.
- Staff work across phone calls, paper and memory with no shared timeline.
- Administrators see reports late and cannot see risks early.

The existing Phases 1–6 solve the first layer: secure accounts, SOS workflows, donor matching, facility verification, inventory, transfers and a mobile app. The expansion adds an intelligent layer on top of the same data and permission model.

## 3. Actors in the ecosystem

| Actor | Main needs | Workspace / entry point | Core permissions today |
| --- | --- | --- | --- |
| Patient / attendant | Create an SOS, track status, find verified hospitals, coordinate with the hospital | Web + mobile Patient workspace | `requests.create`, `requests.cancel.own` |
| Blood donor | Control availability and consent, respond to requests, view history and card | Web + mobile Donor workspace | `donors.manage.self`, `matches.respond` |
| Hospital staff | Verify requests, start matching, coordinate, manage hospital profile, transfers | Web console + mobile Hospital workspace | `requests.verify`, `requests.coordinate`, `hospitals.manage.own`, `inventory.read`, `transfers.manage` |
| Doctor / authorised medical staff | Review coordination context and confirm clinical decisions | Planned role extension; today hospital staff/admin roles hold coordination permissions | Clinical approval stays human; no AI approval permission |
| Blood bank staff | Manage inventory, screening, reservations, transfers | Web console + mobile Blood bank workspace | `bloodbanks.manage.own`, `inventory.read`, `inventory.manage`, `transfers.manage` |
| Emergency coordination teams | Monitor SOS queue, escalate and track response | Hospital workspace + planned Command Center view | `requests.verify`, `requests.coordinate` (facility-scoped) |
| Hospital admin | Manage hospital profile, staff and oversight | Hospital admin role + mobile Hospital workspace | `hospital_staff.manage` plus staff permissions |
| Blood bank admin | Manage bank profile, staff, inventory and transfers | Blood bank admin role + mobile Blood bank workspace | `bloodbank_staff.manage` plus staff permissions |
| Super admin | Verify facilities, manage users, review TrustGuard, platform oversight | Web admin + mobile Platform admin workspace | All 20 seeded permissions |

Note: the directive lists doctors, emergency coordination teams and both administrator types as actors. The current role seed has `HOSPITAL_STAFF`, `HOSPITAL_ADMIN`, `BLOOD_BANK_STAFF`, `BLOOD_BANK_ADMIN`, `ADMIN`, `DONOR` and `PATIENT`. A distinct doctor role and a distinct emergency-team role are planned; until then, access is controlled by existing roles and permissions. No AI agent gets a new permission or a bypass.

## 4. Vision principles

1. **One backend, one identity, one permission model.** Web, Android and AI tools use the same API, roles and facility scope.
2. **Real functions only.** A screen or badge is not evidence of a feature. If data is simulated, it says so.
3. **Clinical safety first.** Software coordinates and explains. Qualified professionals approve compatibility, eligibility and transfusion decisions.
4. **Human approval for consequential actions.** SOS submission, transfers, document verification, TrustGuard consequences and data changes need a clear human action.
5. **Grounded AI.** PULSE AI answers live-data questions only from authorised backend results. If data is missing or not allowed, it says so.
6. **Privacy by design.** Minimum data, consent-based location, coarse donor location, encrypted sensitive fields, no exact donor address or patient phone leak.
7. **Explainability.** TrustGuard and predictions show why a result exists, which data class it used and what its limits are.
8. **Honest status.** Never say blood is available, a notification was delivered, a document is genuine or a model is accurate without evidence.
9. **Local and free first.** Development works with the local stack. No paid service is purchased and no public deployment is done without user approval.
10. **Simple, premium experience.** Deep navy, teal, white and soft grey; red only for emergency; clear states; accessible contrast; works on mobile and desktop.

## 5. Capability map

| Capability | Target outcome | Directive section | Lead milestone | Starting point at `5daf15b` |
| --- | --- | --- | --- | --- |
| Core identity and RBAC | Secure accounts for all actors | 2, 19 | Done (Phases 3–6) | Implemented; OTP and password reset planned |
| SOS and Rescue Chain | Verified request, waves of donors, backups, escalation, timeline | 7 | Existing + F | Implemented core; no worker, realtime or analytics |
| Hospital and blood bank operations | Facilities, inventory, reservations, transfers | 1, 6 | Existing + G | Implemented core; network intelligence partial |
| Web and Android apps | Unified experience, role workspaces | 17, 18 | B, C | Android core done (Phase 6); web partly live, partly demo |
| Shared design system | Tokens, components, light/dark, states | 17 | Done + continuous | Implemented tokens and mobile primitives; web legacy screens not fully migrated |
| PULSE AI | Text assistant with authorised tools and conversation history | 3 | D | Not implemented; web "Pulse Assist" is canned demo text |
| Multi-agent intelligence | Orchestrator selects A–G specialist agents | 4 | D | Not implemented |
| PULSE Voice | Speech input/output, multilingual, safe UX | 5 | E | Not implemented |
| Network Intelligence | Verified directory, analytics, coordination and reports | 6 | G | Directory and aggregate availability exist; no analytics or reports |
| PULSE Predict | Demand, shortage, expiry and trend models | 8 | H | Database model only; no service or API |
| PULSE TrustGuard | Explainable risk rules, queue, review history | 9 | H | Duplicate SOS flag only; no queue or review API |
| Care Journey | Unified patient timeline, documents, reminders | 10 | B / I | SOS history and tracking exist; rest missing |
| Digital Twin | Read-only simulation scenarios and dashboards | 11 | I | Not implemented |
| Resource Router | Recommendation of coordination options | 12 | I | Not implemented |
| Command Center | Global operations dashboard for admins | 13 | G | Admin APIs + mobile overview exist; no full command centre |
| Document Intelligence | Secure upload, OCR, metadata, human review | 14 | I | `VerificationRecord` reference field only |
| Community Connect | Campaigns, camps, volunteers, awareness | 15 | J | Database models only |
| Real-time and workers | Socket.IO, Redis/BullMQ, delivery adapters | 16 | F | Outbox rows written as `QUEUED`; no worker or Redis use |

## 6. Clinical safety and human oversight

Hard rules for every current and future feature:

- PULSE AI must not diagnose, prescribe or recommend treatment.
- PULSE AI must not approve a transfusion or declare final donor eligibility.
- Compatibility rules remain code-reviewed and require documented sign-off from qualified professionals before production use.
- The matching engine proposes candidates. Staff verify, start matching, escalate, confirm and fulfil.
- Blood availability is never guaranteed. Text must say "candidate", "request" or "coordination"; it must not say "blood is available".
- Digital donor cards are coordination cards only; they are not government IDs or proof of eligibility.
- Consequential actions (create SOS, approve transfer, issue unit, verify facility, reject document, suspend account) stay in existing permission-controlled endpoints with human confirmation.
- Digital Twin is simulation-only and read-only. It must not connect to physical equipment or hospital infrastructure.
- OCR or AI document results are suggestions for a human reviewer. They never auto-approve a facility or clinical document.

## 7. Data classes and separation

| Data class | Visible label | Examples | Rules |
| --- | --- | --- | --- |
| Synthetic demonstration data | `Synthetic demo` / `Demo UI · sample data` | Seed organisations, seed donors, preview accounts, canned demo screens | Never presented as real. `APP_MODE=production` refuses demo seed data. |
| Development data | Local only | Local PostgreSQL `pulse_connect` schema and dev accounts | Local credentials only. Never restored into production. |
| Test data | Test-only | `pulse_connect_test` schema in integration tests | Factories and fixed test rows only. Reset per run. |
| Verified production data | `Live API` / `Live API data` | Real verified facilities, real users, real stock records (future) | Requires real verification, secrets, legal review and owner approval. |
| Model output | `REAL`, `HISTORICAL`, `SYNTHETIC` + model version + confidence | Demand forecast, shortage risk, anomaly score | Must show data source and limits. Simulated output is never called a real forecast. |

Additional rules:

- Never claim a hospital or blood bank is verified unless a recorded human verification decision exists.
- Never claim an SMS, email or push notification was delivered unless a provider confirmed delivery. `QUEUED` means queued only.
- Never claim model accuracy without an evaluation report and test data description.

## 8. Trust, privacy and compliance direction

Implemented today: Argon2id passwords, rotating refresh sessions, strict RBAC loaded from the database, facility isolation, AES-256-GCM field encryption, hashed IP logging, append-only audit rows, Zod validation, rate limits, secure mobile token storage, consent-gated matching.

Planned for new surfaces:

- Privacy-aware AI context: only minimum fields needed for the answer; no exact donor address or patient phone in prompts.
- Conversation history owned by the user, with view and delete controls and a documented retention period.
- Voice consent, visible recording state and no background recording.
- Secure document storage outside the web root, type and size checks, malware scan, access log and signed short-lived access.
- Provider adapters with disabled-by-default external delivery until approval.

Before any real deployment, review the Indian Digital Personal Data Protection Act 2023 (DPDP Act) duties and applicable healthcare data rules with qualified advice. This repository is not legal or clinical advice.

## 9. Product experience goals

- **Patient:** open the app, see SOS clearly, create a request in three short steps, understand what happens next, never see fake availability.
- **Donor:** see only relevant verified requests, control availability and consent in one place, understand that accepting is willingness to help, not a donation guarantee.
- **Hospital and blood bank staff:** work from one operational queue with confirmations and audit history.
- **Admin:** see pending verifications, system risks and operational summaries using only real authorised data.
- **Everywhere:** loading, empty, error, success, offline, permission-denied, verification-pending, synthetic and live states are explicit.

## 10. Success measures

Milestones are judged by real outcomes, not screen count:

1. Each new API has permission tests and integration tests.
2. Each new database change has a migration and rollback-safe plan.
3. Each AI answer about live data cites tool results and refuses when data is not permitted.
4. Each write action still requires the existing permission and human confirmation.
5. Each prediction shows data source, model version, confidence and evaluation status.
6. Web build/lint, API tests/typecheck, mobile typecheck/export and OpenAPI diff stay green.
7. No secret, synthetic record or unverified facility is presented as real.

## 11. Scope boundaries

Out of scope now and without separate approval:

- Diagnosis, treatment advice, prescription, autonomous transfusion decisions or autonomous eligibility decisions.
- Control of physical hospital or blood-bank equipment.
- Public deployment, paid cloud services, paid AI APIs or notification sending.
- Publishing to Google Play.
- Replacing existing working Phases 1–6 behaviour.

## 12. Current baseline (verified on 2026-12-23)

- Git: branch `development` at `5daf15b`; `main` and `origin/main` at `10474d9`.
- API: Express 5 + TypeScript + Prisma 7; 74 OpenAPI paths, 84 operations, OpenAPI `0.5.0`; 32 models and 29 enums; 20 permissions, 7 roles, 52 links; 2 migrations.
- Tests: 11 API test files, 117 tests passing at `5daf15b`; mobile typecheck and web/Android Expo exports pass; web build and lint pass with 0 errors.
- Web: React 19 + Vite; "Live SOS (API)" and "Hospitals & banks (API)" use the real API; remaining screens in `src/App.tsx` are in-memory demo UI under `// @ts-nocheck` and are labelled demo.
- Mobile: Expo SDK 58 + Expo Router; patient, donor, hospital, blood bank and admin workspaces; shared tokens with web; no AI, voice, push or FCM yet.
- No `ai-service/` directory exists yet. Redis is in Docker Compose and env config, but no Redis, BullMQ or Socket.IO client is installed or used.

## 13. Related documents

- [`ADVANCED_FEATURES_ARCHITECTURE.md`](ADVANCED_FEATURES_ARCHITECTURE.md) — target system architecture.
- [`AI_SYSTEM_ARCHITECTURE.md`](AI_SYSTEM_ARCHITECTURE.md) — PULSE AI, agents, tools, voice and safety.
- [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md) — Milestones A–J and exit checks.
- [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md) — evidence-based status of every capability.
- [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md), [`ARCHITECTURE.md`](ARCHITECTURE.md), [`SECURITY.md`](SECURITY.md), [`API.md`](API.md), [`DATABASE.md`](DATABASE.md).
