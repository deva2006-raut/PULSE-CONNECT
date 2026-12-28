# PULSE CONNECT — Milestone Q Local Setup Guide

Date: 2026-12-28

```bash
# 1. Install dependencies
npm ci
npm --prefix server ci
npm --prefix mobile ci

# 2. Start PostgreSQL and Redis (requires Docker Desktop running)
docker compose up -d
docker compose ps

# 3. Configure local server environment (never commit server/.env)
cp server/.env.example server/.env
# Generate local secrets:
#   node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
#   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 4. Run Prisma migrations & synthetic demo seed
cd server
npm run prisma:migrate:deploy
APP_MODE=demo npm run db:seed

# 5. Start API (port 4000), Web (port 5173), and Android (Expo)
npm run dev                  # server/
npm run dev                  # repo root
npm --prefix mobile start    # mobile/

# 6. Stop local infrastructure (keeps volumes intact)
docker compose down
```
