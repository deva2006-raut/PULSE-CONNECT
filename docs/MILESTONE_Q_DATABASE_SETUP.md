# PULSE CONNECT — Milestone Q Database Setup

Date: 2026-12-28

- Uses PostgreSQL 17 with Prisma ORM 7 and 6 strictly additive migrations (`20261221154920_init` through `20261228120000_add_milestone_j_ecosystem`).
- Deploy migrations safely: `cd server && npm run prisma:migrate:deploy`.
- Seed synthetic demo data idempotently: `APP_MODE=demo npm run db:seed`.
- Integration tests use a dedicated schema (`TEST_DATABASE_URL` or `?schema=pulse_connect_test`).
- Backup: `pg_dump -U pulse -Fc pulse_connect > backup.dump`.
- Restore: `pg_restore -U pulse -d pulse_connect backup.dump`.
- Never run destructive `prisma migrate reset` on existing user data.
- Live runtime validation: **Blocked** (Docker daemon not running; `psql` unavailable).
