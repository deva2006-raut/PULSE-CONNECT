# PULSE CONNECT — Milestone Q Infrastructure Architecture

Date: 2026-12-28  
Branch: `development`

## Services
- **PostgreSQL 17** (`docker-compose.yml`, `postgres:17-alpine`, loopback `127.0.0.1:5432`, persistent volume `pulse_pgdata`, `pg_isready` health check).
- **Redis 7** (`docker-compose.yml`, `redis:7-alpine`, loopback `127.0.0.1:6379`, AOF volume `pulse_redisdata`, `redis-cli ping` health check).
- **Express API** (`server/Dockerfile`, multi-stage `node:22-alpine`, non-root `pulse` user, `/api/v1/health` container health check).
- **Web SPA** (Vite React 19 build served via CDN/static host or local `npm run dev` on port `5173`).
- **Android** (Expo SDK 58 React Native app, independent of Three.js).

## Health Endpoints
- `GET /api/v1/health` — liveness check (always `200`, reports `ok`/`degraded` + DB status).
- `GET /api/v1/health/ready` — readiness check (`200` only when DB is up; `503` otherwise), reports Redis and external providers as `configured_unverified` or `NOT_CONFIGURED` — never exposes secrets or connection strings.
