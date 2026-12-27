# PULSE CONNECT — Notification Delivery Matrix (Milestone I)

Status: **Implemented on `development` (Milestone I, 2026-12-27).** In-app notification centre, delivery status and background delivery attempts are implemented and unit-tested. Push, email and SMS providers are **NOT_CONFIGURED** and never simulated. Live runtime verification is blocked by missing PostgreSQL/browser/Android infrastructure.

Related: [`REALTIME_NETWORK_ARCHITECTURE.md`](REALTIME_NETWORK_ARCHITECTURE.md), [`BACKGROUND_JOB_OPERATIONS.md`](BACKGROUND_JOB_OPERATIONS.md), [`SECURITY.md`](SECURITY.md), [`API.md`](API.md).

## 1. Channel matrix

| Channel | Provider status | Can be queued? | What happens in delivery | Final states | User-visible truth |
| --- | --- | --- | --- | --- | --- |
| `IN_APP` | Built-in (Supabase-free, DB-backed) | Yes | `notification.deliver` job verifies ownership status, honours preferences, marks `SENT`, publishes `notification.created` (IDs only) to the user's realtime channel, then marks `DELIVERED` when the client acknowledges/receives in-app record semantics | `QUEUED → SENT → DELIVERED → READ` | Shown in notification centre and live bell/badge while connected |
| `PUSH` | **NOT_CONFIGURED** | Records may exist from earlier milestones | Delivery job fails with `PUSH_NOT_CONFIGURED` (`NonRetryableJobError`) and moves the job to `DEAD_LETTER` | `FAILED` (never `SENT`/`DELIVERED`) | "Not delivered. Reason code: PUSH_NOT_CONFIGURED"; UI never claims push works |
| `EMAIL` | **NOT_CONFIGURED** | Records may exist | Delivery job fails with `EMAIL_NOT_CONFIGURED` → `DEAD_LETTER` | `FAILED` | Reason code `EMAIL_NOT_CONFIGURED` |
| `SMS` | **NOT_CONFIGURED** | Records may exist | Delivery job fails with `SMS_NOT_CONFIGURED` → `DEAD_LETTER` | `FAILED` | Reason code `SMS_NOT_CONFIGURED` |

Push provider metadata is exposed as `{ status: 'NOT_CONFIGURED', provider: 'NONE', message: ... }` in `GET /api/v1/notifications`, `GET /api/v1/notifications/preferences`, `GET /api/v1/notifications/{id}/history`, `GET /api/v1/realtime/status` and the mobile `notificationBoundary.ts`. No code path marks a push notification as sent, delivered or read.

## 2. Preference matrix

| Preference | Supported | Effect | Notes |
| --- | --- | --- | --- |
| `inAppEnabled` | Yes (default true) | When false, `notification.deliver` sets `FAILED` + `PREFERENCE_DISABLED` and ends the job in `DEAD_LETTER` | User can re-enable at any time |
| `operationalAlerts` | Yes (default true) | Controls whether scheduled operational alert jobs create notifications for that user | Realtime `operational.alert` events still follow facility channel scope, not personal preference |
| `pushEnabled` | Stored only | No delivery effect; provider `NOT_CONFIGURED` | UI shows disabled toggle with `NOT_CONFIGURED` |
| `emailEnabled` | Stored only | No delivery effect; provider `NOT_CONFIGURED` | Same |
| `smsEnabled` | Stored only | No delivery effect; provider `NOT_CONFIGURED` | Same |

`NotificationPreference` is a new additive table keyed by `userId` (unique). Absent row = defaults above.

## 3. Notification lifecycle and status

```
QUEUED ──(worker: preference off)──▶ FAILED (PREFERENCE_DISABLED)
   │
   ├─(IN_APP worker)──▶ SENT ──▶ DELIVERED ──▶ READ
   │                               ▲             │
   │                               └── unread ───┘
   └─(PUSH/EMAIL/SMS worker)──▶ FAILED (CHANNEL_NOT_CONFIGURED) [terminal]
```

| Status | Meaning | Counted as unread? |
| --- | --- | --- |
| `QUEUED` | Record created, waiting for delivery job | Yes |
| `SENT` | In-app delivery handled (published to user channel / available in API) | Yes |
| `DELIVERED` | In-app notification delivered to the user surface | Yes |
| `READ` | User marked read (`readAt` set) | No |
| `FAILED` | Not delivered (provider not configured, preference disabled, or error) with `lastError` code | No; cannot be marked read/unread (409) |

Marking unread returns `READ` → `DELIVERED` (if a delivery timestamp exists) or `SENT`. `POST /notifications/read-all` marks only `QUEUED`/`SENT`/`DELIVERED` rows of the current user as `READ`.

## 4. API surface (`/api/v1/notifications`, all authenticated, own records only)

| Method & path | Purpose | Isolation / safety |
| --- | --- | --- |
| `GET /notifications` | List own notifications (limit 1–50, cursor, `unreadOnly`, `status`) + `unreadCount` + `pushProvider` | Always filters `userId = actor.userId`; another user's row is invisible (404 on detail) |
| `GET /notifications/unread-count` | Own unread count | Own rows only |
| `GET /notifications/{id}` | Own notification detail | Ownership enforced; foreign id → 404 |
| `GET /notifications/{id}/history` | Delivery state, attempt count, timestamps, push provider status, bounded job attempts | Ownership enforced; safe error codes only |
| `POST /notifications/{id}/read` | Mark own deliverable notification read | `FAILED` → 409 |
| `POST /notifications/{id}/unread` | Mark own notification unread | `FAILED` → 409 |
| `POST /notifications/read-all` | Mark all own deliverable notifications read | Own rows only |
| `GET /notifications/preferences` | Effective preferences + supported flags + push provider status | Own row or defaults |
| `PUT /notifications/preferences` | Update subset of preferences (strict schema, at least one key) | Own row only; audit logged via service |
| `POST /notifications/devices` | Register push device token record (encrypted at rest) | Token stored encrypted; push stays `NOT_CONFIGURED` |
| `DELETE /notifications/devices/{id}` | Remove own device record | Ownership enforced |

## 5. Privacy and payload rules

Notification rows are sanitized before API output (`sanitizeNotificationData`): only an allowlist of operational keys (`requestId`, `requestCode`, `matchId`, `bloodGroup`, `component`, `priority`, `bankId`, `facilityKind`, `transferId`, etc.) reaches clients; patient/donor names, phones, addresses, notes and document data are excluded. Realtime `notification.created` events carry only `{ notificationId, type, channel }` and are delivered only on the owning user's channel.

Notification title/body text is generated server-side from operational facts and contains no patient identifiers. Delivery job errors store reason codes (`PUSH_NOT_CONFIGURED`, `EMAIL_NOT_CONFIGURED`, `SMS_NOT_CONFIGURED`, `PREFERENCE_DISABLED`, `ALREADY_SENT`), not provider responses or personal data.

## 6. Retry handling

- Delivery is attempted by the background job `notification.deliver` (see [`BACKGROUND_JOB_OPERATIONS.md`](BACKGROUND_JOB_OPERATIONS.md)). Jobs are enqueued with a dedupe key derived from the notification id so repeated enqueues are idempotent (Prisma unique `dedupeKey`, duplicate create ignored as `P2002`).
- A duplicate run of an already `SENT`/`DELIVERED`/`READ` notification returns `ALREADY_SENT` without re-publishing.
- Non-retryable provider failures (`*_NOT_CONFIGURED`, preference disabled) go straight to `DEAD_LETTER`; they are never retried with fake success.
- Transient processing errors use bounded exponential retries (default 3 attempts, base 30 s), then `DEAD_LETTER`; the Notification row becomes `FAILED` with a bounded reason code.
- Delivery history (`GET /notifications/{id}/history`) exposes each job attempt with status, attempts/maxAttempts, `lastError` and timestamps for operator/user transparency.

## 7. Client surfaces

| Surface | Location | Features |
| --- | --- | --- |
| Web header | `src/layout/AppShell.tsx` | Bell with unread badge, preview of latest 4 notifications, link to notification centre, `NOT_CONFIGURED` push note |
| Web notification centre | `src/features/notifications/NotificationsLive.tsx` (nav `Notifications`) | All/Unread filter, unread count, mark read/unread, mark all read, delivery history per item, FAILED explanation, preference toggles (in-app + operational alerts), disabled `NOT_CONFIGURED` push/email/SMS rows, realtime `notification.created` refresh |
| Android header | `mobile/src/app/app/_layout.tsx` | Bell with unread badge → `/app/notifications`, live connection pill and stale banner |
| Android notification centre | `mobile/src/app/app/notifications.tsx` | List, All/Unread filter, unread count, mark read/unread, mark all read, delivery history, preference toggles, pull-to-refresh, explicit `NOT_CONFIGURED` push note |
| Android boundary | `mobile/src/notifications/notificationBoundary.ts` | `pushProvider = null`, capability `NOT_CONFIGURED`, honest account/notification copy |

## 8. Tests and known limitations

- `server/tests/notifications.api.test.ts` (10 tests) covers owner isolation, read/unread rules, FAILED handling, preferences, device token encryption/registration/removal, history, push provider `NOT_CONFIGURED` and sanitized data output.
- `server/tests/jobs.queue.test.ts` covers in-app `SENT` + publish, duplicate `ALREADY_SENT`, preference-disabled and push `NOT_CONFIGURED` → `DEAD_LETTER`.
- **Limitations:** no real push/email/SMS provider exists; no live database runtime test; Android background delivery while the app is closed is not available (only in-app while open). Push must not be presented as working until a provider, device registration API integration and device tests exist.
