# PULSE CONNECT — Milestone Q CI/CD Readiness

Date: 2026-12-28

## GitHub Actions (`.github/workflows/ci.yml`)
- **Web job**: `npm ci`, `npm run lint`, `npm run build`, design token drift check.
- **API job**: `postgres:17-alpine` service with health check, `prisma:validate`, `prisma:generate`, `typecheck`, OpenAPI drift check, `npm test`, and **Milestone Q lightweight secret scan**.
- **Mobile job**: `npm ci`, `tsc --noEmit`, Expo web & Android bundle export checks.
- No auto-deploy, no private credentials required, and `permissions: contents: read`.
