# PULSE CONNECT — Security and Privacy Plan

## 1. Principles

1. Collect the minimum data needed for coordination.
2. Never expose a donor's home address or exact coordinates to requesters.
3. Never show patient identifying details to donors.
4. Every privileged action leaves an audit record.
5. Demo data and production data never mix. `APP_MODE` gates seed data and demo helpers.
6. Clinical decisions stay with qualified professionals. Software output is advisory.

## 2. Implemented in Phase 1

- `.env` and `.env.*` are git-ignored; only `.env.example` files are tracked.
- API env validation with Zod: invalid or conflicting configuration stops startup.
- `APP_MODE=production` requires `NODE_ENV=production`.
- Helmet security headers, `x-powered-by` disabled, strict CORS allow-list.
- JSON body limit 100 KB, global rate limit (300 requests per 15 minutes).
- Request IDs for tracing; unexpected errors never leak stack traces.
- Schema separates encrypted fields, coarse locations and hash-only tokens.

## 3. Authentication and session security (Phase 3)

Implemented in Phase 3:

- Passwords: Argon2id (`argon2` package), memory 19 MiB, iterations 2, parallelism 1.
  Minimum 10 characters, must contain a letter and a number, max 128 characters.
  A small offline denylist rejects very common passwords. Password hashes are stored in
  `User.passwordHash`; plaintext passwords are never stored or logged.
- Access token: JWT, 15 minutes, `HS256` with a secret of at least 32 characters
  (`JWT_ACCESS_SECRET`). Claims: `sub`, `roles`, `jti`, `iat`, `exp`, `iss`, `aud`.
  No PII in tokens. `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are required when
  `NODE_ENV=production`. In development/test, missing secrets fall back to an ephemeral
  random secret per process (sessions end on restart). No secret is hardcoded.
- Refresh token: 256-bit random value in an `HttpOnly; SameSite=Strict` cookie named
  `pulse_refresh` with `Path=/api/v1/auth` and `Secure` in production. Only an HMAC-SHA-256
  hash (key `JWT_REFRESH_SECRET`) is stored in `RefreshToken.tokenHash`. Rotates on every use.
  Presenting a revoked token revokes the whole token family (reuse detection). The rotation
  claim is atomic, so two concurrent refreshes cannot both succeed.
- Sessions: `GET/DELETE /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/:id` (own
  sessions only). Logout revokes the family and clears the cookie. Suspending or deactivating
  an account revokes all its sessions.
- Authorization: `authenticate` middleware verifies the JWT, then reloads the account,
  roles and permissions from the database on every request. Role or permission claims in
  a token or request body are never trusted, and role/status changes apply on the next
  request. `requirePermission('users.manage')` and `requireRole(...)` guard routes.
- Account status: only `ACTIVE` accounts can log in or use tokens. `PENDING_VERIFICATION`
  returns 403 `ACCOUNT_UNVERIFIED`; `SUSPENDED`/`DEACTIVATED` return 403 `ACCOUNT_INACTIVE`;
  soft-deleted accounts behave like unknown accounts.
- Login lockout after 5 failures for 15 minutes (`lockedUntil`, 423 `ACCOUNT_LOCKED`). Wrong
  password and unknown account return the same generic 401 `INVALID_CREDENTIALS` message.
  Unknown-account logins still perform a dummy Argon2 verify to reduce timing differences.
- Rate limits per IP: register 5 / 15 min, login 10 / 15 min, refresh 60 / 15 min, plus the
  global 300 / 15 min.
- Audit log: `REGISTER`, `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_BLOCKED`, `TOKEN_REFRESHED`,
  `TOKEN_REUSE_DETECTED`, `LOGOUT`, `SESSION_REVOKED`, `SESSIONS_REVOKED`, `PROFILE_UPDATED`,
  `ACCOUNT_STATUS_CHANGED`, `ROLES_CHANGED`. Audit rows store hashed IP addresses, trace ID
  and truncated user agent only. Passwords, tokens and raw email addresses are never logged.
- Input validation: Zod strict objects reject unknown fields on every auth/user/admin body
  and query. Error responses list paths and messages only, never rejected values.
- Admin guard rails: an administrator cannot change their own status or roles.
- First Super Admin bootstrap: `npm run auth:create-admin` with `ADMIN_EMAIL` and
  `ADMIN_PASSWORD` environment variables. No default or hardcoded credentials exist.

Still planned after this foundation:

- OTP delivery endpoints (6 digits, HMAC-SHA-256 hash, 10-minute expiry, max 5 attempts,
  60-second resend) and email/SMS transports.
- Password reset flow and an online breach-list check (for example Have I Been Pwned k-anonymity)
  at registration and password change.
- Email verification flow (new accounts stay `PENDING_VERIFICATION` until an admin activates
  them, or until the OTP verification is added).

## 3a. SOS, donor matching and privacy controls (Phase 4)

Implemented in Phase 4:

- Request access: only the requester, an ACTIVE `HospitalStaff` linked to the request hospital, or a holder of `requests.read.any` (Super Admin) can read the detail, timeline or match summaries. All other authenticated accounts receive 404 to avoid leaking request existence. Donors never use request detail endpoints; they see only their own match list.
- Staff scope: `POST /requests/:id/verify`, `/matching`, `/escalate`, `/confirm`, `/fulfill` and `/expire` require the specific permission (`requests.verify` or `requests.coordinate`) plus an active staff link to the request's hospital, unless the caller is a Super Admin. Free-text hospital requests without `hospitalId` can be handled by Super Admin only.
- Data minimisation in responses: request views hide donor identity, donor contact details and exact coordinates; they show an anonymous `donorLabel` (`Donor #N`), a coarse `distanceBand` and a compatibility note. Donor match views hide patient name, patient phone, requester identity and exact request coordinates. DTOs are built from explicit field lists; ciphertext and Prisma rows are never returned.
- Contact phone: optional `contactPhone` is validated as E.164 and encrypted with AES-256-GCM (`v1:iv:tag:cipher`, random 96-bit IV, auth tag) using `FIELD_ENCRYPTION_KEY` (64 hex characters). Only the boolean `hasContactPhone` is returned. The key is required when `NODE_ENV=production`; in development/test an ephemeral per-process key is used with a warning.
- Donor consent and eligibility filters: a donor is a candidate only when the donor profile has a known blood group, availability `AVAILABLE`, verification `VERIFIED`, the linked user is `ACTIVE` with role `DONOR`, `DATA_PROCESSING` consent is granted and unrevoked, `LOCATION_SHARING` consent is granted and unrevoked, state and district match the request (case-insensitive, coarse), and the donor is within `searchRadiusKm` when both request and donor have approximate coordinates. Health, age, weight and donation-interval eligibility are **not** judged by the app; blood-bank staff decide.
- Clinical safety: the compatibility engine (`src/modules/requests/compatibility.ts`, version `2026.1`) follows published ABO/Rh component rules with conservative Rh and rare-group handling. Every candidate note states it is a candidate only and needs blood-bank confirmation. No endpoint approves compatibility, eligibility, availability or fulfillment automatically; staff perform verify, matching, confirm and fulfill actions themselves. The rules need documented clinical sign-off before production use.
- Duplicate and abuse controls: SOS creation requires an `Idempotency-Key` header per account (replay returns 200 `idempotent: true`; same key for another account returns 409). Requests are rate limited per user (`SOS_CREATE_LIMIT_PER_HOUR`, default 5/hour, 429 `RATE_LIMITED`, keyed by user id after authentication). A similar open request (same requester, blood group and hospital within 30 minutes) is flagged with `isDuplicateSuspect`, `duplicateOfId`, timeline `DUPLICATE_CHECKED` and a TrustGuard `DUPLICATE_REQUEST` flag for staff review. Donor responses are idempotent per match through the unique `DonorResponse.matchId`.
- No real notifications: matching writes `Notification` rows with status `QUEUED`, channel `IN_APP` and a dedupe key only. No email, SMS, push or Socket.IO message is sent in this phase.
- Audit and timeline: every lifecycle action, donor response, match expiry, automatic escalation and staff link writes an append-only `AuditLog` row (actor, actor role, entity, trace ID, hashed IP, truncated user agent only) and a `RequestTimelineEntry`. Patient phone, secrets and tokens are never put in logs, audits or timeline metadata.
- Setup-only verification: hospital staff linking (`POST /admin/hospitals/:id/staff`) requires `hospital_staff.manage` (Super Admin), works only on ACTIVE users and adds the `HOSPITAL_STAFF` role if missing. Seeded demo accounts have no passwords; no default credentials exist.

Known limits in this phase: no OTP/email verification, no background job runner for automatic match expiry (expiry is checked when a donor responds and through explicit staff `/expire`), no Socket.IO real-time updates, no push/SMS/email transport. Expired matches are finalised lazily on donor response.

## 3b. Hospital, blood bank and transfer controls (Phase 5)

Implemented in Phase 5:

- Organisation registration and verification: any authenticated account can register a hospital or blood bank. The record starts `PENDING` with a `VerificationRecord`; the creator is linked as active admin staff (`HOSPITAL_ADMIN` / `BLOOD_BANK_ADMIN`). Only holders of `verifications.review` (platform admins) can change the verification state. Rejection requires notes. Transitions: `PENDING`/`UNVERIFIED` → `VERIFIED`/`REJECTED`; `REJECTED`/`EXPIRED` → `VERIFIED`; `VERIFIED` → `EXPIRED`; anything else returns 409. Every decision is audited.
- Organisation isolation: reads and writes on hospital or blood-bank profiles, dashboards, incoming SOS requests, staff, inventory and transfers check for an active staff link to that organisation on every request; a platform admin (holder of `requests.read.any`) may bypass scope. Other accounts receive 403 for actions guarded by a permission, or 404 where revealing existence would leak data (for example unrelated transfers and unverified facility profiles).
- Staff linking: requires `hospital_staff.manage` or `bloodbank_staff.manage` plus organisation scope. `staffRole` `ADMIN` assigns the organisation admin role, other roles assign the staff role. A staff member cannot deactivate their own link (400). Role changes apply on the next request because permissions are reloaded from the database.
- Public facility profiles expose only minimal fields for `VERIFIED` organisations (name, type or licence, state, district, city). Addresses are encrypted with AES-256-GCM (`Hospital.addressEncrypted`, `BloodBank.addressEncrypted`) and decrypted only for active staff or platform admins.
- Inventory integrity: every stock-changing operation is transactional and validates the current state. Units carry a screening status; unscreened or failed units start `QUARANTINED` and cannot be reserved or transferred until cleared. Reservations use an atomic conditional update (`AVAILABLE` + screening cleared + unexpired) inside a transaction, so two concurrent reservations cannot both succeed and stock cannot go negative. Unit status distinguishes `AVAILABLE`, `RESERVED`, `QUARANTINED`, `EXPIRED`, plus `ISSUED`, `IN_TRANSIT`, `TRANSFERRED` and `DISCARDED`. Invalid transitions return 409; invalid or expired dates return 400.
- Expiry sweep: inventory reads and writes first expire overdue units and close overdue active reservations, writing `INVENTORY_EXPIRED` audit rows. The sweep is idempotent.
- Alerts and dashboard data are computed from stored units only; low-stock thresholds and shelf-life values are reference values that need local SOP sign-off before production use. No compatibility, eligibility or transfusion decision is made by the software.
- Transfers: only `VERIFIED` blood banks and `VERIFIED` hospitals/blood banks can participate. Creation requires active staff access to the receiving organisation. Approve/dispatch/reject are sending-bank actions; receive is a receiving-organisation action; cancel rules depend on status. Units are locked with conditional updates inside a transaction (`AVAILABLE → RESERVED` on approval, `RESERVED → IN_TRANSIT` on dispatch, `IN_TRANSIT → TRANSFERRED` on receipt). Wrong-party actions return 403; unrelated organisations get 404. Every transition writes an audit row with actor, role and trace metadata; transfer history is built from those rows. No clinical compatibility is checked or implied.
- Network availability requires `transfers.manage` and returns only aggregate counts of `AVAILABLE`, screening-cleared, unexpired units for verified facilities. Unit codes, exact addresses and contacts are never returned.
- Audit actions added: `HOSPITAL_REGISTERED`, `HOSPITAL_PROFILE_UPDATED`, `HOSPITAL_VERIFIED`, `HOSPITAL_REJECTED`, `HOSPITAL_VERIFICATION_EXPIRED`, `HOSPITAL_STAFF_LINKED`, `HOSPITAL_STAFF_UPDATED`, `BLOOD_BANK_REGISTERED`, `BLOOD_BANK_PROFILE_UPDATED`, `BLOOD_BANK_VERIFIED`, `BLOOD_BANK_REJECTED`, `BLOOD_BANK_VERIFICATION_EXPIRED`, `BLOOD_BANK_STAFF_LINKED`, `BLOOD_BANK_STAFF_UPDATED`, `INVENTORY_*` and `TRANSFER_*`. Audit metadata excludes patient details, secrets and tokens.
- No real notifications, external calls, paid services or public deployment are added in Phase 5. Tests and seed data remain synthetic.

Known limits in this phase: no background job for expiry (sweep runs lazily on inventory access and via an explicit endpoint); one transfer per inventory unit (the `TransferItem.inventoryUnitId` unique constraint); Milestone H adds encrypted private document upload/storage with validation, consent sharing, access logs and retention rules, but live PostgreSQL/browser runtime verification is blocked and no external anti-malware scanner is integrated; reports endpoints are not implemented.

## 3c. Mobile app and donor self-service controls (Phase 6)

Implemented in Phase 6:

- Same API and authorization model: the Expo app calls the existing `/api/v1` endpoints with a Bearer access token; roles and permissions still come from the database on every request. No auth check is weakened or bypassed for mobile.
- Session storage: the access token stays in memory. On web the refresh token stays in the existing `HttpOnly; SameSite=Strict` cookie. On native builds the refresh value from the login/refresh `Set-Cookie` header is stored in `expo-secure-store` (OS keystore) and sent back in the `Cookie` header; it is never written to plain AsyncStorage. Sign-out calls `/auth/logout` and clears the stored value.
- Donor privacy: `/donors/me`, `/donors/me/consents`, `/donors/me/donations` and `/donors/me/card` require `donors.manage.self` and return only the caller's own data with coarse area fields. No exact coordinates, address ciphertext, patient details or other donors' data are returned.
- Consent enforcement: becoming `AVAILABLE` requires active `DATA_PROCESSING` and `LOCATION_SHARING` consent; otherwise the API returns 409 `CONSENT_REQUIRED`. Revoking either matching consent immediately sets availability to `UNAVAILABLE` so the donor leaves matching. Granting consent again does not silently make the donor available; the donor must confirm availability separately.
- Sensitive actions in the UI: PULSE SOS uses a three-step review plus a 1.4-second press-and-hold confirmation and a required acknowledgement checkbox, with an `Idempotency-Key` per submission. Availability changes, consent changes, match accept/decline, request lifecycle actions, inventory changes and transfer transitions use confirmation sheets that state the effect before the API call.
- Honest status: records created in demo mode show `Synthetic demo` labels; empty/loading/error/offline states are explicit. The offline banner uses NetInfo and never claims data is live while offline. No screen promises blood availability or clinical eligibility; the donor card states it is not a government ID.
- No new third-party services, analytics, push providers or paid services are added. No real notifications are sent. The refresh token is not logged; mobile logs follow the same API logging rules.

Known limits in this phase: no FCM/APNs push registration or background notification handling (push tokens are not registered; matches and updates appear when the app refreshes); no Android emulator or device build was run in this environment (only Expo web preview and Android bundle export); no certificate pinning or jailbreak detection.

## 3d. Real-time, notifications and background jobs (Milestone I)

- **Connection authentication:** WebSocket upgrades require a single-use, short-lived (default 30 s) ticket from `POST /realtime/ticket`, issued only to authenticated users and rate limited per user. Tickets are consumed before any database lookup and never logged; reuse or expiry refuses the upgrade. The principal is reloaded from the database (ACTIVE status, current roles, permissions, active staff links) so revoked access cannot connect with stale roles.
- **Channel authorization:** channels are tenant-prefixed (`t:<TENANT_ID>:user|hospital|blood_bank|admin`). Clients cannot subscribe to arbitrary channels. Channel membership is derived from the reloaded principal's active staff links and permissions.
- **Event safety:** only `ping` and `ack` are accepted from clients (3 invalid frames → close 1008). Event data is validated against strict per-type Zod allowlists before broadcast. No patient/donor names, phones, addresses, notes, clinical text or document data are ever placed in realtime events. Events contain IDs/status metadata only; clients re-fetch records through authorized REST APIs. Duplicate event ids are suppressed server- and client-side. No event claims emergency dispatch.
- **Notification privacy:** every notification API filters `userId = actor.userId`; foreign ids return 404. Output data passes a strict key allowlist (`sanitizeNotificationData`). `notification.created` events carry only IDs and go to the owning user's channel. Push tokens are stored encrypted. Push/email/SMS are `NOT_CONFIGURED` and can never be marked `SENT`/`DELIVERED`; failed deliveries store bounded reason codes only.
- **Background jobs:** `BackgroundJob` uses unique `dedupeKey` for idempotency, strict per-type payload schemas, bounded attempts, exponential backoff, dead-letter for non-retryable/exhausted jobs, stale-lock recovery and bounded `lastError` codes. Workers perform only reversible/bounded state transitions already permitted to the system (SOS expiry, inventory expiry flags, informational alerts/notifications) and never dispatch, approve, reserve, issue or delete. `GET /admin/jobs` requires `users.manage` and returns no payload contents.
- **Milestone I security tests (unit, fake Prisma):** `server/tests/realtime.hub.test.ts` (unauthorized/missing/invalid/reused ticket, connection cap, ticket TTL/rate limit, cross-user, cross-facility, cross-tenant, spoofed event/inbound frame, duplicate events, disabled hub, safe payloads); `server/tests/notifications.api.test.ts` (cross-user isolation 404, FAILED read/unread 409, preferences, device token encryption/ownership, history, sanitized data, `NOT_CONFIGURED` push); `server/tests/jobs.queue.test.ts` (idempotency, bounded retry/backoff, dead-letter, stale-lock recovery, system worker actions only, provider-not-configured dead letters). Live infrastructure testing remains blocked (no PostgreSQL/Redis/browser/Android device).

## 3e. Digital Twin, Resource Router, Campaigns and Command Center (Milestone J)

- **Data separation:** Digital Twin baselines come from existing records and are labelled `LIVE_HISTORICAL`. Every simulation summary and daily point is labelled `SIMULATED`; simulation output is never presented as a live facility state. Each response carries `advisoryOnly: true`, `automaticAction: "NONE"` and `requiresHumanApproval: true`.
- **Digital Twin write boundary:** saved runs write only one `DigitalTwinSimulation` row and one `AuditLog` row (`digital_twin.simulation.created`). They never write inventory units, requests, reservations, transfers, donors, notifications or clinical records. There is no update or delete route.
- **Facility scope:** Digital Twin, Resource Router and Command Center require authentication and their stated permission (`analytics.read` or `transfers.manage`). Non-admin staff are limited to active staff links; inactive links give no scope. Admins (role `ADMIN` or `requests.read.any`) may select a facility. Simulation history, detail and comparison enforce scope; compare hides out-of-scope IDs behind 404.
- **Resource Router:** advisory only. It never transfers stock, reserves units, dispatches ambulances, creates requests or approves a transfer. Distance is computed only when both facilities have valid coordinates; missing coordinates return `distanceKm: null` with `distanceStatus: "UNAVAILABLE_MISSING_COORDINATES"` and a district/state fallback explanation, never a guessed distance. A real transfer needs separate human approval through `POST /transfers`.
- **Campaign consent and privacy:** registration requires `consentGranted: true` in a strict body and records `consentVersion` (default `campaign-participation-v1`) and `consentGrantedAt` from the server clock. Withdrawal sets `CANCELLED` and `cancelledAt`; re-registration records fresh consent. Campaign listings, progress and manager registration views return no donor name, phone, address or notes. Manager registrations use an anonymous volunteer label and blood group only. Campaign routes never write `DonationRecord`.
- **Campaign authorization:** creating and changing campaign status requires `donations.manage`; management needs a platform admin or `donations.manage` with an active link to the organizer facility. A campaign creator flag alone is not authorization. Attendance status updates also require `donations.manage` and organizer scope. Creation is rate limited to 10/hour/user outside tests; Digital Twin runs are limited to 30/hour/user outside tests.
- **Attendance wording:** `confirmedDonations` in campaign progress and Command Center currently counts staff-set `ATTENDED` registrations only. It is an attendance count, not proof of a blood donation. The field is kept for API compatibility and documented with this limit.
- **Command Center:** read-only aggregate route under `/command-center/summary` with `analytics.read`. It returns counts and status maps only and no patient or donor personal details. Platform admins get platform scope; other users get only active linked facilities. TrustGuard summary counts are returned only with `flags.review`; otherwise the section is restricted and contains no security counts. Predictive content is an advisory status block, not a validated forecast.
- **PULSE AI:** all four Milestone J tools are read-only (`get_digital_twin_summary`, `get_resource_recommendations`, `get_community_campaigns`, `get_command_center_summary`). PULSE AI cannot run simulations, transfer or reserve stock, dispatch, register volunteers, change attendance or enforce TrustGuard actions.
- **Milestone J tests (DB-free, synthetic fakes):** `server/tests/ecosystem.unit.test.ts` (pure simulation engine, router distance/ranking/advisory rules, consent and transition guards, AI permissions and write-intent refusal); `server/tests/ecosystem.api.test.ts` (401/403 across routes, non-mutating simulation, advisory recommendations, campaign consent/withdrawal/attendance flow, aggregate Command Center and TrustGuard restriction); `server/tests/security.hardening.test.ts` (additional campaign and comparison guards). Live PostgreSQL, browser and Android runtime checks remain blocked by environment.

## 4. Authorization (Phase 3+)

- RBAC with `Role`, `Permission`, `UserRole`. Middleware `requirePermission('sos:moderate')`.
- Ownership checks in services, not only in routers. Every query is scoped by role.
- Hospital and blood-bank staff must hold an active staff link to the organisation.
- Verification by admin is required before an organisation appears in the trusted directory.

## 5. Input, output and transport

- Zod validation on every body, query and param. Reject unknown properties.
- Parameterised queries only through Prisma; no raw SQL string concatenation.
- Output DTOs built with explicit field lists. Never return a whole Prisma row.
- HTTPS in deployed environments; HSTS from Helmet; secure cookies.
- Frontend renders text through React escaping only. No `dangerouslySetInnerHTML`.
- File uploads (documents, Milestone H) limited to PDF/JPEG/PNG, strict size cap, magic bytes and malicious content/archive/executable checks, encrypted at rest (AES-256-GCM), stored outside web root with opaque keys, served only through authenticated consent-checked endpoints (no public URLs); an external anti-malware scan must be added in production.

## 6. Data protection (India DPDP Act 2023 awareness)

- Notice and consent: `ConsentRecord` stores purpose, version, time and revocation.
- Purpose limitation: donor location is used only for matching within the chosen radius.
- Data minimisation: approximate coordinates, age range where full birth date is not needed.
- Retention: audit logs 3 years, notifications 90 days, cancelled requests 1 year, after
  which a scheduled job anonymises records.
- Data principal rights: export and deletion endpoints for own account (soft delete then purge).
- Breach response: documented contact, log review using `AuditLog`, notify per legal advice.

## 7. Clinical and emergency safety

- No output says blood "is available" or "guaranteed". Matching output says candidates exist.
- ABO/Rh and component compatibility rules live in one reviewed module with tests.
- Donor eligibility reminders use published, professionally reviewed criteria. The app
  states that final eligibility needs blood-bank screening.
- AI assistant system prompt forbids diagnosis, dosage and transfusion decisions. A safety
  filter blocks those intents and returns a referral to emergency services.
- Every AI reply on a patient screen carries the "coordination only" disclaimer.
- TrustGuard AI (Milestone F) is advisory only: rules never ban accounts, reject SOS requests, change inventory or decide clinical eligibility. Admin review decisions need `flags.review`, notes and an audit entry; false positives use `CLEARED_FALSE_POSITIVE`. PULSE AI can only read an aggregate TrustGuard summary (`get_trustguard_summary`, `flags.review`) and cannot review or enforce flags. See [`TRUSTGUARD_AI.md`](TRUSTGUARD_AI.md).
- Digital Twin simulations (Milestone J) are deterministic planning scenarios, always labelled `SIMULATED`, and never describe live hospital or blood-bank conditions. Resource Router recommendations are advisory and require human approval; no automatic transfer, reservation or ambulance dispatch occurs. Community campaign attendance is not proof of a blood donation, and campaign routes never create `DonationRecord` rows. Command Center data is aggregate only. See [`DIGITAL_TWIN_ARCHITECTURE.md`](DIGITAL_TWIN_ARCHITECTURE.md), [`RESOURCE_ROUTER_ARCHITECTURE.md`](RESOURCE_ROUTER_ARCHITECTURE.md), [`HEALTHCARE_COMMAND_CENTER.md`](HEALTHCARE_COMMAND_CENTER.md) and [`COMMUNITY_CAMPAIGNS.md`](COMMUNITY_CAMPAIGNS.md).

## 8. SOS abuse resistance

- Idempotency keys for duplicate submission protection.
- Duplicate window: same requester + blood group + hospital within 30 minutes is flagged.
- Per-user rate limit (5 SOS per hour) and per-IP limits.
- Admin can cancel and suspend accounts; all actions logged.
- TrustGuard flags unusual patterns for human review only; false-positive workflow keeps `CLEARED_FALSE_POSITIVE`; no automatic ban or SOS rejection. See [`TRUSTGUARD_AI.md`](TRUSTGUARD_AI.md).

## 9. Audit and monitoring

- `AuditLog` rows are append-only (no update or delete endpoint).
- Actions to log: login, role change, verification decision, SOS create/cancel/escalate,
  donor response, inventory change, transfer transition, admin review, data export.
- Log fields: actor, actor role, action, entity, trace ID, hashed IP, user agent, metadata.
- No secrets, tokens or full contact details in logs.

## 10. Secrets and deployment

- No secret in code or Git. Pre-commit check in Phase 9 (`gitleaks`).
- Separate credentials for development, test and production.
- Database user for the API has only needed privileges; migrations run with a separate user.
- Production deploy, domain and paid services need explicit user approval.

## 11. Security testing (Phase 9)

- Dependency audit, SAST via CodeQL or Semgrep, `gitleaks`.
- API tests for authz bypass, IDOR, rate limits, duplicate SOS, token reuse.
- Check OWASP ASVS level 1 items and OWASP API Top 10 (2023).
