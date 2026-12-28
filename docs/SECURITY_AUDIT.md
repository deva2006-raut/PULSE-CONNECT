# PULSE CONNECT — Security Audit (Milestone K)

Date: 2026-12-28  
Branch: `development`

## Hardening Findings & Fixes Applied in Milestone K

1. **Structured Logger Redaction (`server/src/lib/logger.ts`)** — *Fixed*
   - *Finding*: `logger` serialized `fields` directly without redacting credentials, tokens, headers, or encrypted medical fields.
   - *Fix*: Added recursive `redactLogFields` redacting keys matching `password`, `passwd`, `secret`, `token`, `authorization`, `cookie`, `set-cookie`, `apikey`, `encrypted`, `aadhaar`, `panNumber`, `contactPhone`, `refreshToken`, `accessToken`, `documentContent`, `ocrText`, and `summaryText`.
2. **Facility-Isolation Admin Bypass Tightening (`server/src/modules/ecosystem/access.ts`)** — *Fixed*
   - *Finding*: `isAdminActor` granted global facility-isolation bypass to accounts holding `users.manage` alone.
   - *Fix*: Restricted global bypass strictly to `ADMIN` role or `requests.read.any`, aligning with `analytics` and `facilities`.
3. **Cross-Tenant Simulation ID Oracle Prevention (`server/src/modules/ecosystem/digitalTwin.ts`)** — *Fixed*
   - *Finding*: `compareSimulations` allowed duplicate IDs and returned `403` for another tenant's existing ID vs `404` for a missing ID.
   - *Fix*: Deduplicated IDs (returning `400` if fewer than 2 distinct IDs) and normalized unauthorized access errors to `404 NOT_FOUND`.
4. **Campaign Organizer Integrity & Cancelled-Campaign Guard (`server/src/modules/ecosystem/campaigns.ts`)** — *Fixed*
   - *Finding*: Specifying both `organizerHospitalId` and `organizerBloodBankId` was accepted, nonexistent facility IDs could trigger FK `500` errors, and `ATTENDED` could be set on a `CANCELLED` campaign.
   - *Fix*: Added mutual-exclusivity validation (`400`), explicit organizer existence checks (`404`), and blocked `ATTENDED` on `CANCELLED` campaigns (`409`).
5. **Milestone J Write-Route Rate Limiting (`server/src/modules/ecosystem/router.ts`)** — *Fixed*
   - *Finding*: `POST /api/v1/digital-twin/simulations` and `POST /api/v1/campaigns` lacked per-user rate limits.
   - *Fix*: Added per-user rate limiters (`30/hr` for simulations, `10/hr` for campaign creation) outside `NODE_ENV=test`.

## Checks Passed (No Vulnerabilities Found)
- **Raw SQL / Injection**: Zero unsafe `$queryRawUnsafe` / `$executeRawUnsafe` usages in runtime query paths (only a comment in `server/src/lib/prisma.ts`).
- **CORS & Headers**: Helmet enabled; strict CORS allowlist from `env.CORS_ORIGINS`; no wildcard `origin: '*'`.
- **Direct Console Logging**: Zero rogue `console.log` calls outside `server/src/lib/logger.ts`.
- **PULSE AI Read-Only Guarantee**: All 26 registered tools verified `readOnly: true`.
- **Secret Scan**: 0 matching secrets across `server/src`, `src`, and `mobile/src`.

## Remaining Security Items Before Production
- Run `npm audit` with network access in CI and review transitive dependency advisories.
- Add automated SAST / secret scanning in GitHub Actions CI.
- Perform external penetration testing and DPDP/healthcare compliance legal review.
- Integrate optional anti-malware scanning for uploaded medical documents.
