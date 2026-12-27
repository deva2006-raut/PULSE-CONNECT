# PULSE CONNECT — Background Job Operations (Milestone I)

Status: **Implemented on `development` (Milestone I, 2026-12-27).** DB-free queue/worker tests pass. Live PostgreSQL/Redis runtime execution is blocked: no PostgreSQL server and no Redis server are available on the build machine.

Related: [`REALTIME_NETWORK_ARCHITECTURE.md`](REALTIME_NETWORK_ARCHITECTURE.md), [`NOTIFICATION_DELIVERY_MATRIX.md`](NOTIFICATION_DELIVERY_MATRIX.md), [`SECURITY.md`](SECURITY.md), [`DATABASE.md`](DATABASE.md).

## 1. Why a database-backed job queue

The existing deployment uses PostgreSQL and optional Redis (`REDIS_URL`). Milestone I avoids adding an external queue dependency (no BullMQ/Redis requirement) and uses an additive `BackgroundJob` table with a polling `JobRunner` started inside the API server process (`server/src/server.ts`) when `BACKGROUND_JOBS_ENABLED=true`. Redis remains optional for realtime fan-out only.

Properties:

- **Idempotency:** every job has a unique `dedupeKey`; enqueue uses `create` and treats duplicate-key (`P2002`) as "already queued". Scheduled jobs (SOS expiry, inventory expiry, operational alerts) use natural dedupe keys per entity/period (e.g. daily alert key per bank) so repeated ticks never duplicate work.
- **Bounded retries:** `attempts` capped by `maxAttempts` (default `BACKGROUND_JOB_MAX_ATTEMPTS=3`, configurable per job).
- **Backoff:** retry delay = `BACKGROUND_JOB_RETRY_BASE_MS × 2^(attempts-1)` (default base 30 s), stored in `runAt`.
- **Dead letter:** jobs that exhaust attempts or throw `NonRetryableJobError` become `DEAD_LETTER` with `lastError` set to a bounded reason code; they are never retried automatically and remain visible via `GET /api/v1/admin/jobs`.
- **Crash recovery:** jobs stuck in `RUNNING` longer than `BACKGROUND_JOB_LOCK_TTL_MS` (default 5 min) are recovered on the next tick (returned to retry flow or dead-lettered when attempts are exhausted).
- **No irreversible automatic actions:** workers only perform bounded, auditable state transitions already permitted to the system (expire an SOS request past its expiry, flag expired inventory, create operational alerts/notifications). They never dispatch emergency services, approve facilities, fulfil requests, issue blood, delete records or send external messages.
- **Audit:** the `BackgroundJob` row itself records type, status, attempts, errors and timestamps; business actions performed by workers use the existing service/audit paths (e.g. system SOS expiry with actor `SYSTEM`). `lastError` holds reason codes, not stack traces or personal data.

## 2. Schema (additive migration `20261227120000_add_realtime_notifications_jobs`)

`BackgroundJob` fields: `id`, `type`, `entityId`, `payload` (JSON, strict schema per type), `dedupeKey` (unique), `status` (`QUEUED`/`RUNNING`/`DONE`/`FAILED`/`DEAD_LETTER`), `attempts`, `maxAttempts`, `runAt`, `lockedAt`, `lastError`, `result` (JSON summary), `createdAt`, `updatedAt`. The same migration adds `NotificationPreference`.

## 3. Registered job types

Payloads are validated by strict Zod schemas in `server/src/modules/jobs/types.ts`; unknown job types or payload keys are rejected/dead-lettered.

| Job type | Payload | Enqueued by | What the worker does | Idempotency / safety |
| --- | --- | --- | --- | --- |
| `notification.deliver` | `{ notificationId: uuid }` | Notification creation paths (e.g. request service) | Loads the notification; skips if already `SENT`/`DELIVERED`/`READ` (`ALREADY_SENT`); for `IN_APP` checks user preference, marks `SENT`/`DELIVERED`, publishes sanitized `notification.created` (IDs only) to the user's channel; for `PUSH`/`EMAIL`/`SMS` fails with `*_NOT_CONFIGURED` → `DEAD_LETTER`; preference off → `FAILED` + `PREFERENCE_DISABLED` → `DEAD_LETTER` | Dedupe key per notification; no external delivery claimed |
| `sos.expire` | `{ requestId: uuid }` | Scheduled scan of open requests past their expiry window | Applies the existing system expiry transition (actor `SYSTEM`/null) and publishes `sos.cancelled`/`sos.status_changed` to authorised channels; skips if already closed | Only expires requests already eligible by existing rules; never expires in-progress/fulfilled states incorrectly; dedupe key per request |
| `inventory.expiry_check` | `{ bankId: uuid }` | Scheduled scan per blood bank | Marks eligible expired inventory units via the existing expiry rules and publishes `inventory.changed` to the bank channel; does not discard or transfer units | Bounded to expiry rules; dedupe key per bank/day; no irreversible disposal actions |
| `operational.alerts` | `{ bankId: uuid }` | Scheduled daily scan per blood bank | Builds low-stock and near-expiry alerts from current inventory, creates staff notifications (`OPERATIONAL_ALERT`) for linked staff whose `operationalAlerts` preference is enabled, publishes `operational.alert` to the bank channel | Dedupe key per bank/day + alert kind; alerts are informational only; no automatic reservations/orders |

## 4. Queue lifecycle and state machine

```
enqueue (dedupeKey) ──▶ QUEUED ──claim──▶ RUNNING ──success──▶ DONE
                          ▲                  │
                          │                  ├─ retryable error & attempts < maxAttempts ──▶ QUEUED (runAt = now + backoff)
                          │                  ├─ attempts == maxAttempts ──▶ DEAD_LETTER
                          │                  └─ NonRetryableJobError ──▶ DEAD_LETTER
                          └── stale RUNNING recovery after lock TTL ──┘
```

- **Claiming:** `claimDueJobs` atomically moves due `QUEUED` rows to `RUNNING`, increments `attempts`, sets `lockedAt`, and bounds the batch size per tick (single-flight tick guard in the runner).
- **Polling:** `JobRunner` runs every `BACKGROUND_JOBS_INTERVAL_MS` (default 15 s). Failures inside a tick are logged with a reason code and do not crash the API process.
- **Retention:** rows are kept as operational history (bounded listing via `GET /api/v1/admin/jobs`, latest 50) — no automatic deletion in this milestone.

## 5. Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `BACKGROUND_JOBS_ENABLED` | `true` | Start/stop the in-process job runner |
| `BACKGROUND_JOBS_INTERVAL_MS` | `15000` | Poll interval (1 s – 10 min) |
| `BACKGROUND_JOB_MAX_ATTEMPTS` | `3` | Default bounded attempts (1 – 10) |
| `BACKGROUND_JOB_RETRY_BASE_MS` | `30000` | Base retry backoff (1 s – 1 h) |
| `BACKGROUND_JOB_LOCK_TTL_MS` | `300000` | Stale `RUNNING` lock recovery threshold (30 s – 1 h) |

## 6. Operations and observability

- `GET /api/v1/admin/jobs` (permission `users.manage`) returns the latest 50 jobs with `type`, `entityId`, `status`, `attempts`, `maxAttempts`, `runAt`, `lockedAt`, `lastError`, timestamps. No payload contents are exposed.
- `GET /api/v1/realtime/status` reports realtime transport state (not job state). PULSE AI's `get_operational_status` tool summarises background job health (queue backlog, dead letters, last runner activity) with `LIVE` / `CACHED` / `STALE` / `UNAVAILABLE` freshness labels.
- Dead letters are expected when PUSH/EMAIL/SMS notifications exist because those providers are `NOT_CONFIGURED`; this is honest failure, not a delivery.
- To pause background processing set `BACKGROUND_JOBS_ENABLED=false` and restart the server. No manual SQL is required to stop the runner.

## 7. Tests and limitations

- `server/tests/jobs.queue.test.ts` (9 tests) covers idempotent enqueue, claim ordering, retry backoff and attempt persistence, dead-letter on exhausted attempts and non-retryable errors, stale lock recovery, `notification.deliver` (IN_APP sent/published, duplicate `ALREADY_SENT`, preference disabled, push `NOT_CONFIGURED`), `sos.expire`, `inventory.expiry_check` and `operational.alerts` (dedupe + staff notifications + realtime alert publish) using the in-memory Prisma fake.
- **Limitations:** the runner is an in-process poller, intended for single-instance or small deployments; horizontal scaling relies on claim/lock semantics and should be load-tested with real PostgreSQL. Live DB/Redis execution and multi-instance behaviour were not runtime-verified because PostgreSQL and Redis are unavailable on the build machine. No provider-backed delivery exists (push/email/SMS `NOT_CONFIGURED`).
