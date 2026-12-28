# PULSE CONNECT — Milestone L Runtime Setup

Date: 2026-12-28  
Branch: `development`

## Environment Tool Inspection (Actual Results)

| Tool / Runtime | Status | Version / Details |
| --- | --- | --- |
| Node.js | Available | `v24.19.0` |
| npm | Available | `11.17.0` |
| Docker CLI | Available | Installed; daemon **not running** (`npipe:////./pipe/docker_engine` missing) |
| PostgreSQL (`psql`) | Not installed | Unavailable |
| Redis (`redis-server`) | Not installed | Unavailable |
| Playwright CLI | Not installed | Unavailable |
| Android SDK / `adb` | Not installed | `ANDROID_HOME` unset |

## Verified Compose Configuration
`docker-compose.yml` defines dev-only local services bound strictly to loopback (`127.0.0.1`):
- `postgres`: `postgres:17-alpine`, port `127.0.0.1:5432`, volume `pulse_pgdata`, `pg_isready` health check.
- `redis`: `redis:7-alpine`, port `127.0.0.1:6379`, AOF volume `pulse_redisdata`, `redis-cli ping` health check.

## How to Start the Full Local Runtime (Once Docker Desktop Is Running)
```bash
# 1. Start PostgreSQL and Redis
docker compose up -d
docker compose ps

# 2. Configure local server env (never commit server/.env)
cp server/.env.example server/.env

# 3. Deploy migrations and seed synthetic demo data
cd server
npm run prisma:migrate:deploy
APP_MODE=demo npm run db:seed

# 4. Run full PostgreSQL integration tests
npm test

# 5. Start API, Web, and Mobile
npm run dev          # in server/ (port 4000)
npm run dev          # in repo root (port 5173)
npm run start        # in mobile/ (Expo)
```

Shutdown: `docker compose down` (preserves volumes; never run `-v` unless you intentionally want to wipe dev data).
