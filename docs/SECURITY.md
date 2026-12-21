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

- Passwords: Argon2id (memory >= 19 MiB, iterations >= 2, parallelism 1) or bcrypt cost >= 12
  if Argon2 native build is unavailable. Minimum 10 characters, breach-list check.
- Access token: JWT, 15 minutes, `HS256` with a 256-bit secret (RS256 if services split).
  Claims: `sub`, `roles`, `jti`, `iat`, `exp`. No PII in tokens.
- Refresh token: 256-bit random value, stored only as Argon2/SHA-256 hash, in an
  `HttpOnly; Secure; SameSite=Strict` cookie. Rotates on every use. Reuse revokes the family.
- OTP: 6 digits, hashed with HMAC-SHA-256, 10-minute expiry, max 5 attempts, 60-second resend.
- Login lockout after 5 failures for 15 minutes. Generic error messages (no account enumeration).
- Passwords and OTP codes are never logged.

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
