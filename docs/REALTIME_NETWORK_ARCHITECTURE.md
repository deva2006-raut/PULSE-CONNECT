# PULSE CONNECT — Real-Time Network Architecture (Milestone I)

Status: **Implemented on `development` (Milestone I, 2026-12-27).** Verified by DB-free unit tests, typecheck, builds and Android export. Live runtime verification is blocked: no PostgreSQL, no Redis server, no browser runtime and no Android device/emulator were available on the build machine.

Related: [`NOTIFICATION_DELIVERY_MATRIX.md`](NOTIFICATION_DELIVERY_MATRIX.md), [`BACKGROUND_JOB_OPERATIONS.md`](BACKGROUND_JOB_OPERATIONS.md), [`SECURITY.md`](SECURITY.md), [`API.md`](API.md), [`openapi.json`](openapi.json), [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md).

## 1. Goal and boundaries

Milestone I adds an authenticated real-time coordination layer so Web and Android clients receive authorized live updates for SOS workflows, facility/inventory state, transfers and operational alerts, plus a per-user notification centre and safe background jobs.

Design boundaries:

- Real-time is an **update signal**, not an emergency dispatch system. No event claims that help, blood, an ambulance or donors were dispatched. Statuses mirror the existing database lifecycle only.
- Broadcast payloads carry **identifiers and operational metadata only** (request id, request code, status, priority, blood group, component, facility id, counts). Patient names, patient phone, contact details, addresses, donor contact data, notes and clinical text are never placed in realtime events; `EVENT_DATA_SCHEMAS` in `server/src/modules/realtime/events.ts` is a strict allowlist that strips/rejects unknown fields before publish and before delivery.
- Push notifications remain **NOT_CONFIGURED**. The real-time WebSocket only serves clients that are currently connected and authenticated. No background push delivery is simulated.
- Existing RBAC, facility isolation and tenant separation remain the source of truth. Realtime channels mirror the authorization decisions already made by the REST services that publish the events.

## 2. Transport and connection lifecycle

| Concern | Implementation |
| --- | --- |
| Transport | WebSocket server (`ws`) attached to the existing Node HTTP server in `server/src/modules/realtime/server.ts`; same port as the REST API |
| Path | `GET /api/v1/realtime/ws` (upgrade target `REALTIME_WS_PATH`) |
| Ticket endpoint | `POST /api/v1/realtime/ticket` (authenticated bearer token, rate limited 60/min/user) returns `{ ticket, expiresInSeconds, path, tenantId, heartbeatMs }` |
| Ticket | Random one-time ticket, default TTL 30 s (`REALTIME_TICKET_TTL_SECONDS`), single use, consumed on upgrade before any database lookup; not valid as a REST bearer token |
| Principal loading | After ticket consumption the server reloads the user from the database (ACTIVE status, current roles, current permissions, active staff links) so revoked access cannot use a stale principal |
| Connection limits | Per-user connection cap (`REALTIME_MAX_CONNECTIONS_PER_USER`, default 5); previous connections beyond the cap are rejected |
| Heartbeat | Server sends protocol `ping`/`pong`; the server also accepts application `{ "type": "ping" }` → `{ "type": "pong" }`; `heartbeatMs` default 30 s (`REALTIME_HEARTBEAT_MS`) |
| Staleness | `REALTIME_STALE_AFTER_SECONDS` (default 60) is advertised to clients; clients mark live data stale if no sync arrives within their threshold (clients use 90 s) |
| Inbound messages | Only `ping` and `ack` are accepted. Any other shape is ignored and counted; 3 invalid messages close the socket with code `1008` |
| Kill switch | `REALTIME_ENABLED=false` disables ticket issuance (`503 REALTIME_UNAVAILABLE`) and the status endpoint reports `UNAVAILABLE` |
| Status | `GET /api/v1/realtime/status` reports transport state, tenant id, combined Redis status and per-connection `redisHealth`, heartbeat/stale thresholds and `pushProvider: NOT_CONFIGURED` |

### Connection sequence

1. Client calls `POST /api/v1/realtime/ticket` with its short-lived access token.
2. Server issues a single-use ticket bound to the authenticated user id.
3. Client opens `ws(s)://<api-host>/api/v1/realtime/ws?ticket=<ticket>`.
4. Upgrade handler consumes the ticket (invalid/expired/reused → upgrade refused), loads the principal from the database and subscribes the socket to the channels allowed for that principal.
5. Server sends a `ready` frame with heartbeat metadata. Client marks itself live.
6. Server pushes `event` frames. The client de-duplicates by event id and re-fetches authorized data through normal REST endpoints when an event affects the current screen.

No sensitive query parameters are accepted on the WebSocket URL beyond the one-time ticket, and tickets are never logged.

## 3. Channels and authorization

Every channel is tenant-prefixed: `t:<TENANT_ID>:...` (`TENANT_ID` default `pulse-connect`).

| Scope | Channel | Who is authorized |
| --- | --- | --- |
| User | `t:<tenant>:user:<userId>` | That exact user only (e.g. `notification.created`, donor invitation responses) |
| Hospital | `t:<tenant>:hospital:<hospitalId>` | Users with an active hospital staff link to that hospital |
| Blood bank | `t:<tenant>:blood_bank:<bankId>` | Users with an active blood-bank staff link to that bank |
| Admin | `t:<tenant>:admin` | Users with platform admin permissions (e.g. `users.manage` / verification review) |

Channel membership is computed from the database principal at connection time and again for per-event recipient checks where the publisher knows the target scopes. There is no arbitrary client-side channel subscription: clients cannot ask to join a channel and cross-tenant/cross-facility events are never published to channels the principal does not belong to.

## 4. Event catalogue and recipients

All event data is validated by strict Zod schemas in `server/src/modules/realtime/events.ts`. Each envelope has `{ id, v, type, issuedAt, data }`.

| Event | Published when | Data allowlist (summary) | Recipients |
| --- | --- | --- | --- |
| `sos.created` | SOS request created | request id, code, blood group, component, priority, units, hospital id/name, facility scope | Requesting user channel, hospital channel |
| `sos.status_changed` | Verification, matching start, in-progress, expiry or generic status transition | request id, code, previous/current status, priority | Requester, hospital channel, matched blood-bank channel where applicable |
| `sos.donor_responded` | Donor accepts or declines an invitation | request id, match id, response (`ACCEPTED`/`DECLINED`), blood group | Requester, hospital channel (never donor phone/location) |
| `sos.hospital_acknowledged` | Hospital confirms the request | request id, code, new status | Requester, hospital channel |
| `sos.escalated` | Escalation to backup donors | request id, code, escalation flag | Requester, hospital channel |
| `sos.cancelled` | Request cancelled (requester, staff or expiry path) | request id, code, previous status, cancelled flag | Requester, hospital channel, related bank channel |
| `sos.fulfilled` | Fulfilment recorded | request id, code, fulfilled units | Requester, hospital channel, bank channel |
| `inventory.changed` | Inventory unit added, adjusted, quarantined, discarded, reserved, released, fulfilled or expired | bank id, component, blood group, change kind, counts/state | Blood-bank channel only |
| `reservation.updated` | Reservation state changes | bank id, reservation id, status, component | Blood-bank channel only |
| `transfer.updated` | Transfer requested, approved, rejected, dispatched, received or cancelled | transfer id, status, from/to facility kind + id, component, units | Sending and receiving facility channels, admin channel |
| `facility.verification_changed` | Facility verification status changes | facility kind, facility id, name, verification status | Facility's own channel(s), admin channel |
| `operational.alert` | Scheduled operational alert job (low stock, near expiry, system) | scope, facility id, kind, severity, message code, counts | Facility channel (bank/hospital) |
| `notification.created` | In-app notification delivered for a user | notification id, type, channel | That user's channel only |

Safety rules enforced in code and tests:

- No patient or donor names, contact details, addresses, free-text notes, clinical content or document data exist in any schema. Extra keys are stripped by strict validation.
- Cross-facility events are sent only to the facility channel(s) that the publishing service already authorised for that workflow. Unit tests cover cross-user, cross-facility and cross-tenant isolation and spoofed/duplicate events.
- The system never emits `dispatched`, `ambulance` or similar claims; SOS events describe database status values only.

## 5. Event validation, duplicate protection and safe delivery

- **Inbound validation:** upgrade requires a valid unconsumed ticket; after connect only `ping`/`ack` frames are accepted. Invalid frames never reach domain logic. Repeated invalid frames close the socket.
- **Event validation:** publisher validates `type` against the closed event catalogue and `data` against the strict event schema. Unknown types/fields fail and are not broadcast.
- **Duplicate event protection (server):** each event has a UUID `id`; hub delivery tracks recently seen event ids per connection and clients de-duplicate by id. Publisher side effects use existing idempotent service transitions (e.g. status-change publishes happen inside the same service call as the state transition).
- **Duplicate delivery protection (client):** Web and Android clients keep a bounded set of received event ids (500) and ignore repeats; a repeated `notification.created` does not double-count unread state because unread counts are re-read from the API.
- **Fan-out:** by default, an in-process hub fans out to local sockets. When `REDIS_URL` is set, `ioredis` pub/sub carries events on `REALTIME_REDIS_CHANNEL` (default `pulse:realtime:events`) between API instances, with in-process fallback if Redis is not configured. The bridge retries forever with bounded backoff (500 ms per attempt, capped at 10 s), subscribes on every subscriber `ready` event and resubscribes after reconnect. Publisher, subscriber and subscription health are tracked separately; combined status is `CONNECTED` only when publisher ready, subscriber ready and channel subscription active. **Unit tests use controlled fake Redis clients; live Redis fan-out was not runtime-tested in this change.**
- **Audit:** realtime publishing does not log payload contents. Background notifications and job outcomes create audit/notification records through existing services; job rows keep bounded `lastError` codes only.

## 6. Client integration

### Web (`src/features/realtime/RealtimeContext.tsx`)

- `RealtimeProvider` (mounted by `AppShell`) requests a ticket with the in-memory access token, opens the WebSocket, sends periodic `ping`s, enforces a heartbeat watchdog and reconnects with bounded exponential backoff (1 s → 30 s + jitter).
- Reconnect requests a **new** ticket; it never reuses the old one. Online/offline browser events and tab visibility trigger immediate reconnect when the tab is visible again.
- Top-bar indicator states: `Live updates connected`, `Connecting live…`, `Reconnecting… showing last data`, `Offline · showing last data`, `Live updates unavailable`; a stale note and warning pill appear when live data is stale (connection down or no sync for > 90 s).
- Live screens: SOS list/detail refresh on any realtime revision (`SosLive`), facility dashboards/inventory/transfers/network refresh (`OrgLive`), notification bell/unread badge and preview panel (`AppShell`), and the notification centre (`NotificationsLive`, new `Notifications` view in navigation).
- Every event triggers a normal authorized REST re-fetch; the WebSocket never carries the sensitive record data itself.

### Android (`mobile/src/realtime/RealtimeContext.tsx`)

- `RealtimeProvider` wraps the authenticated app layout (`mobile/src/app/app/_layout.tsx`), with the same ticket → WebSocket → heartbeat → backoff → new-ticket reconnect flow.
- Lifecycle: `AppState` closes the socket and timers when the app goes to background/inactive (`Live paused`), and reconnects + refreshes notifications/preferences on return to `active`. `NetInfo` drives offline/reconnect states (`Offline`, `Reconnecting`). No background push is claimed or simulated.
- Header shows a connection pill (`Live`, `Reconnecting`, `Offline`, `Live paused`, `Live off`), a warning banner while live updates are stale, and a notification bell with unread badge opening `/app/notifications`.
- Live SOS updates: request lists (`RequestsScreen` personal/hospital), request detail (`RequestDetailScreen`) and donor invitations (`MatchesPanel`) refresh when the realtime revision changes.
- Notification centre screen (`/app/notifications`): list, All/Unread filter, unread count, mark read/unread, mark all read, delivery history per notification, preference toggles for in-app and operational alerts, pull-to-refresh, and explicit `NOT_CONFIGURED` push/email/SMS states.
- `mobile/src/notifications/notificationBoundary.ts` now states that in-app notifications are live via API + realtime while push delivery remains `NOT_CONFIGURED`.

## 7. PULSE AI operational status

PULSE AI gained a 22nd read-only tool, `get_operational_status` (`server/src/modules/assistant/operationalStatus.ts`), available in the general agent without a special permission (it only reports services the authenticated user could already query).

It reports, per subsystem (realtime transport, notification delivery, background jobs):

| Freshness | Meaning |
| --- | --- |
| `LIVE` | Service state was read successfully now and is operating |
| `CACHED` | Last known state read from a recent bounded status source that is not live-measured |
| `STALE` | Last successful state is older than its freshness window (e.g. job runner heartbeat/queue lag) or the realtime service is disabled/unavailable |
| `UNAVAILABLE` | Status could not be read (database/service error) or the feature is switched off |

The tool never writes, retries jobs, sends notifications or triggers emergency actions. Push provider status is always reported as `NOT_CONFIGURED`. Existing 21 tools are unchanged; catalogue tests now assert 22 read-only tools.

## 8. Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TENANT_ID` | `pulse-connect` | Tenant prefix for all realtime channels |
| `REALTIME_ENABLED` | `true` | Enable ticket issuance and WebSocket hub |
| `REALTIME_HEARTBEAT_MS` | `30000` | Heartbeat interval advertised to clients |
| `REALTIME_TICKET_TTL_SECONDS` | `30` | One-time ticket lifetime |
| `REALTIME_MAX_CONNECTIONS_PER_USER` | `5` | Per-user connection cap |
| `REALTIME_STALE_AFTER_SECONDS` | `60` | Staleness hint advertised to clients |
| `REDIS_URL` | unset | Optional Redis pub/sub fan-out; unset = in-process hub |
| `REALTIME_REDIS_CHANNEL` | `pulse:realtime:events` | Redis channel for cross-instance fan-out |

## 9. Tests and verification (Milestone I)

- `server/tests/realtime.hub.test.ts` (16 tests): ticket single-use/TTL/rate limit, upgrade rejection for missing/invalid/reused ticket, unauthorised and cross-user channel isolation, cross-facility and cross-tenant isolation, event spoofing/invalid inbound frames, duplicate event suppression, disabled hub, connection cap, safe payload allowlist.
- `server/tests/realtime.redis.test.ts` (7 tests): indefinite bounded retry, subscription after initial connection failure, resubscription after reconnect and failed subscribe, independent publisher/subscriber health, publish gating, accurate `/health/ready` and `/realtime/status` reporting using fake Redis clients.
- `server/tests/notifications.api.test.ts` (10 tests): list/unread/read/unread, ownership 404 isolation, FAILED cannot be marked read, preferences, push device encrypt/register/remove, history, push provider always `NOT_CONFIGURED`.
- `server/tests/jobs.queue.test.ts` (9 tests): job idempotency via dedupe key, bounded retries/backoff, dead-letter for non-retryable and exhausted jobs, stale lock recovery, SOS expiry system path, inventory expiry check, operational alerts dedupe + realtime publish, notification delivery status transitions.
- All 17 DB-free unit test files pass: **249 tests**.
- Server typecheck/build, web build/lint, mobile typecheck, Expo Doctor (20/20) and Android export pass.
- **Not runtime-verified:** live PostgreSQL APIs, Redis fan-out, browser WebSocket session, Android device/emulator connection, real push delivery (provider `NOT_CONFIGURED` by design). Mocked/fake-Prisma tests do not prove live behaviour.
