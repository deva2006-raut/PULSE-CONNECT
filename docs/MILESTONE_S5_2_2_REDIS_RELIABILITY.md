# Milestone S5.2.2 — Redis Realtime Reliability

## Scope

This change fixes the Redis pub/sub reliability findings from the S5.2 audit:

- Redis connections stopped retrying after five attempts.
- A failed initial subscriber connection could miss the channel subscription permanently.
- A single health flag mixed publisher and subscriber state and could report the bridge as connected or degraded incorrectly.

The change does not change Redis configuration, database schema, backend routes unrelated to realtime status, mobile app behavior, or later S5.2 phases.

## Root cause

`server/src/modules/realtime/redis.ts` created publisher and subscriber `ioredis` clients with:

```ts
retryStrategy: (times) => (times > 5 ? null : Math.min(times * 500, 5000))
```

After about 7.5 seconds of connection failures, both clients stopped retrying. The subscription was attached only in the initial `Promise.all([pub.connect(), sub.connect()]).then(() => sub.subscribe(channel))` chain. If the first subscriber connection failed, `ioredis` could reconnect later without that chain ever subscribing to the fan-out channel.

Both clients also wrote into one shared `state` variable. A publisher `ready` event could mark the bridge `CONNECTED` while the subscriber was not ready, and a subscriber error could mark the shared state `DEGRADED` even when the publisher was still working.

The readiness endpoint reported Redis only as `configured_unverified` from `REDIS_URL`, not the live bridge state.

## Changes

### `server/src/modules/realtime/redis.ts`

- Replaced the five-attempt retry limit with bounded retry forever: 500 ms per attempt, capped at 10 seconds. `redisRetryDelay()` exposes the calculation for tests.
- Moved subscription into the subscriber `ready` handler. Every ready event ensures the fan-out channel is subscribed, including after an initially failed connection, a reconnect, or a failed `subscribe()` call.
- Track publisher state, subscriber state, subscription state and last error time independently.
- Report combined `CONNECTED` only when the publisher is ready, the subscriber is ready, and the subscriber has an active subscription. Any partial state reports `DEGRADED`; a closed or unusable bridge reports `UNAVAILABLE`.
- Publish only through a connected publisher. Local delivery is unchanged and still happens before Redis fan-out.
- Added optional `createClient` injection so unit tests can exercise reconnection and subscription behavior without a live Redis server.
- Added a guarded close path that marks clients `CLOSED` and ignores late events after shutdown.

### `server/src/modules/realtime/hub.ts`

- Added shared Redis bridge health types.
- Added `redisHealth` to `RealtimeHubStatus` with combined status, publisher state, subscriber state, subscription state and last error time.
- The existing `redis` status remains as a compatibility field and now reports the accurate combined status.

### `server/src/modules/realtime/router.ts`

- `GET /api/v1/realtime/status` now returns `redisHealth` beside the combined `redis` status.

### `server/src/routes/health.ts` and `server/src/app.ts`

- `/api/v1/health/ready` now reads the active realtime hub status.
- `checks.redis.status` reports the live bridge status (`CONNECTED`, `DEGRADED`, `UNAVAILABLE` or `NOT_CONFIGURED`) when a realtime hub exists.
- When a bridge exists, `checks.redis` also includes `publisher`, `subscriber`, `subscribed` and `lastErrorAt`.
- When no realtime hub exists, the existing configured/unconfigured fallback remains.

### `server/src/modules/assistant/operationalStatus.ts`

- Operational status now includes the detailed `redisHealth` object with the existing realtime snapshot.
- Freshness classification still marks degraded or unavailable Redis fan-out as `STALE` and keeps in-process delivery as `LIVE`.

### API documentation

- Updated the realtime status OpenAPI description and response schema for `redisHealth`.
- Updated the API and realtime architecture documents.

## Tests

New DB-free unit spec: `server/tests/realtime.redis.test.ts` (7 tests).

Coverage:

- No Redis URL returns `NOT_CONFIGURED` and no bridge.
- Retry delay stays positive after attempt 5, 6, 100 and 1000 and is capped at 10 seconds.
- Publisher `ready` without subscriber readiness stays `DEGRADED`.
- Bridge becomes `CONNECTED` only after subscriber `ready` and successful channel subscription.
- Publisher error degrades only the publisher; subscriber error degrades only the subscriber.
- An initially rejected subscriber connection subscribes on a later `ready` event.
- A subscriber close clears subscription state; a later `ready` resubscribes.
- A failed `subscribe()` retries on a later `ready` event.
- Publishing is skipped when the publisher is degraded or the bridge is closed.
- `/health/ready` and `/realtime/status` return the accurate combined and per-connection Redis health.
- Existing `server/tests/realtime.hub.test.ts` tests still pass with the new `redisHealth` field.

## Validation results

| Check | Result |
| --- | --- |
| `npm run typecheck` (server) | Passed |
| `npx vitest run --config vitest.unit.config.ts tests/realtime.redis.test.ts tests/realtime.hub.test.ts` | Passed: 2 files, 23 tests |
| `npm run test:unit` (server) | Passed: 21 files, 278 tests |
| Web lint (`npm run lint`) | Passed: 0 errors; 80 existing warnings |
| `git diff --check` | Passed |
| Server production build (`tsc -p tsconfig.json --outDir <temp>`) | Passed |
| Web production build (`npx vite build --outDir <temp>`) | Passed; existing 3D large-chunk warning remains |
| Full database-backed E2E/API integration suite | Not run locally; CI runs it |

## Known limitations

- Tests use controlled fake Redis clients. They verify retry, subscription, state separation and endpoint reporting without a live Redis server.
- Live Redis stop/restart and two-instance fan-out were not run locally. Use an isolated Redis instance for live reconnection testing; do not stop or recreate the shared `pulse-redis` container for routine tests.
- No Redis configuration or container settings were changed.
- No database reset or migration was run.
