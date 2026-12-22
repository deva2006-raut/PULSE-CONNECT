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
