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
- File uploads (documents) limited to PDF/JPEG/PNG, size checked, stored outside web root,
  malware-scanned in production.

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

## 8. SOS abuse resistance

- Idempotency keys for duplicate submission protection.
- Duplicate window: same requester + blood group + hospital within 30 minutes is flagged.
- Per-user rate limit (5 SOS per hour) and per-IP limits.
- Admin can cancel and suspend accounts; all actions logged.
- TrustGuard flags unusual patterns; false-positive workflow keeps `CLEARED_FALSE_POSITIVE`.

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
