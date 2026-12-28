# PULSE CONNECT — Deployment Readiness (Milestone K)

Date: 2026-12-28  
Branch: `development`

## Environment Configuration Checklist
Required production secrets (never commit to Git):
- `DATABASE_URL` (PostgreSQL with TLS)
- `JWT_SECRET` (cryptographically random, >= 32 bytes)
- `ENCRYPTION_KEY` (32-byte key for AES-256-GCM at rest)
- `CORS_ORIGINS` (exact production origins, no wildcards)
- `REDIS_URL` (for multi-instance WebSocket fan-out)

Optional provider integrations (currently `NOT_CONFIGURED`):
- External LLM provider (`AI_PROVIDER`, API key, model)
- OCR provider for Document Intelligence
- Push notification provider (FCM / Expo)
- SMS / Email delivery providers for OTP & alerts

## Blocking Prerequisites Before Public Production Launch
1. Live PostgreSQL migration deployment and full integration test pass.
2. Live Redis multi-instance fan-out verification.
3. End-to-end Playwright browser validation against a live staging API.
4. Android build and physical device/emulator testing (including mic permissions, offline recovery, and push notifications).
5. Clinical sign-off on blood compatibility rules and eligibility guidance.
6. Legal/privacy review (DPDP / healthcare data retention & consent).
7. Log shipping, uptime monitoring, alerting, and tested backup/restore procedures.
