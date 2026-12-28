# PULSE CONNECT — Milestone Q Deployment Security

Date: 2026-12-28

## Checklist
- Enforce TLS/HTTPS in production with HSTS via reverse proxy + Helmet.
- Set strong `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (>= 32 chars), and `FIELD_ENCRYPTION_KEY` (64 hex chars) via secret manager.
- Configure exact `CORS_ORIGINS` (never `*`).
- Keep PostgreSQL and Redis strictly on private internal networks (never publicly exposed).
- Private medical documents remain encrypted at rest (AES-256-GCM) with zero public URLs.
- Structured logger recursively redacts credentials, tokens, headers, and encrypted medical fields.
- Clinical sign-off and applicable DPDP legal review remain mandatory separate gates prior to production launch.
