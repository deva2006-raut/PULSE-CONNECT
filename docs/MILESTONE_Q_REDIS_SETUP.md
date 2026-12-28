# PULSE CONNECT — Milestone Q Redis Setup

Date: 2026-12-28

- Local Redis 7 Alpine via `docker-compose.yml` (`127.0.0.1:6379`, AOF persistence).
- Configure `REDIS_URL=redis://localhost:6379` in `server/.env`.
- Graceful fallback: when Redis is unavailable or unconfigured, the API uses its in-process `RealtimeHub` (verified in `realtime.hub.test.ts` 16/16).
- Multi-instance fan-out validation requires running two API instances against a live Redis server.
- Live runtime validation: **Blocked** (Docker daemon not running; `redis-server` unavailable).
