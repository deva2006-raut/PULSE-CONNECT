# PULSE CONNECT — API Design

Base path: `/api/v1`. JSON only. The OpenAPI 3.1 document is served live at
`GET /api/v1/docs` (live in Phase 2). The same document is committed as
[`docs/openapi.json`](openapi.json). Update it with `npm run docs:openapi` in `server/`.

## 1. Conventions

- Success: resource JSON. Lists: `{ items, nextCursor }`.
- Errors: `{ "error": { "code", "message", "details"? }, "requestId" }`.
- Auth: `Authorization: Bearer <access token>` (15 min). Refresh token in an
  `HttpOnly; Secure; SameSite=Strict` cookie with rotation and reuse detection.
- Idempotency: `Idempotency-Key` header required for request creation and donor responses.
- Every response carries `x-request-id`.
- Rate limits: 300 req/15 min global; SOS creation 5/hour/user; OTP 5/hour/destination;
  login 10/15 min/IP.

## 2. Endpoints by module

### Auth (`/auth`) — live (Phase 3 API foundation)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/register` | `{ fullName, email? \| phone?, password, role }`. `role` is limited to `DONOR` or `PATIENT`. Unknown fields are rejected (400). Creates `PENDING_VERIFICATION` user + donor or patient profile. Argon2id hash. Generic 409 on duplicate. |
| POST | `/login` | `{ identifier, password }`. `identifier` is email or international phone. Returns `{ accessToken, tokenType, expiresIn, user }` and sets the `pulse_refresh` cookie (`HttpOnly; SameSite=Strict; Path=/api/v1/auth`; `Secure` in production). Wrong credentials always return 401 `INVALID_CREDENTIALS` "Invalid credentials.". 5 failures lock the account for 15 minutes (423 `ACCOUNT_LOCKED`). |
| POST | `/refresh` | Reads the refresh cookie, revokes the old token and returns a new access token and cookie. Reuse of a revoked token revokes the whole family (401). |
| POST | `/logout` | Revokes the token family from the cookie and clears the cookie. Idempotent. |
| GET | `/me` | Bearer token. Returns the public user, role codes and permissions. No sensitive fields. |
| GET | `/sessions` | Bearer token. Lists active sessions of the current account (`{ items }`). |
| DELETE | `/sessions/:id` | Bearer token. Revokes one own session (404 for other users' sessions). |
| DELETE | `/sessions` | Bearer token. Revokes all sessions of the current account. |

Auth error codes: `INVALID_CREDENTIALS` (401), `UNAUTHENTICATED` (401), `ACCOUNT_UNVERIFIED` (403, pending account), `ACCOUNT_INACTIVE` (403, suspended or deactivated), `ACCOUNT_LOCKED` (423), `FORBIDDEN` (403, missing permission), `VALIDATION_ERROR` (400), `RATE_LIMITED` (429).

Auth rate limits (per IP, 15 minutes): register 5, login 10, refresh 60, plus the global 300.

Planned after this foundation: `/otp/request`, `/otp/verify`, `/password/reset` (email/phone verification transport).

### Users (`/users`) — live (Phase 3)

- `GET /users/me` — own public profile, roles and permissions.
- `PATCH /users/me` — `{ fullName }` only. Unknown fields rejected.

### Admin (`/admin`) — live (Phase 3–4)

Requires the `users.manage` permission (Super Admin by default) for user routes, or `hospital_staff.manage` for staff linking.

- `GET /admin/users?limit=20&cursor=<uuid>` — cursor paginated `{ items, nextCursor }`.
- `PATCH /admin/users/:id/status` — `{ status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED" }`. Activating a pending account also marks the email verified. Suspending or deactivating revokes all sessions of that account. Admins cannot change their own status.
- `PATCH /admin/users/:id/roles` — `{ roles: [roleCode, ...] }`. Replaces roles. Takes effect on the next request. Admins cannot change their own roles.
- `POST /admin/hospitals/:id/staff` — `{ userId, staffRole? }`. Links an ACTIVE account as active staff of the hospital and assigns the `HOSPITAL_STAFF` role if it is missing. Returns `201 { staff }`. Admins only (`hospital_staff.manage`).

- `GET /admin/trust-guard/overview` — aggregate flag counts by status/severity/rule, rule catalogue, review decision guide and last scan summary. Requires `flags.review`.
- `GET /admin/trust-guard/rules` — TrustGuard rule catalogue with descriptions, windows and thresholds.
- `POST /admin/trust-guard/scan` — run the five read-only detection rules, create deduplicated advisory `OPEN` flags and audit entries. Per-admin rate limit (default 5 per 5 min). Never bans, rejects SOS, changes inventory/sessions or makes clinical decisions.
- `GET /admin/trust-guard/flags?status=&severity=&rule=&userId=&requestId=&limit=20&cursor=` — cursor-paginated review queue with safe flag explanations only.
- `GET /admin/trust-guard/flags/:id` — flag detail with reasons, safe evidence, minimal subject summary (account id/status/created; request code/type/status/priority/created; no patient/contact details) and audit investigation history.
- `POST /admin/trust-guard/flags/:id/review` — `{ decision: "START_REVIEW" | "ESCALATE" | "CONFIRM" | "CLEAR_FALSE_POSITIVE" | "REOPEN", notes }` (notes required, 3–600 chars). Updates only flag review fields and appends an audit row with previous/new status, decision and notes; invalid transition returns 409. No enforcement action exists.
- `GET /admin/trust-guard/risk/:userId` — on-demand read-only advisory risk score with reasons and safe findings; creates no flags.

All TrustGuard routes require authentication and `flags.review`; missing auth returns 401 and missing permission returns 403 before data access. Facility-scoped staff cannot access TrustGuard flags. Full rules, scoring, workflow and limits: [`TRUSTGUARD_AI.md`](TRUSTGUARD_AI.md).

Seeded roles: `DONOR`, `PATIENT`, `HOSPITAL_STAFF`, `HOSPITAL_ADMIN`, `BLOOD_BANK_STAFF`, `BLOOD_BANK_ADMIN`, `ADMIN` (Super Admin). Permissions come from the database, never from the token claims or request body.

### Verification (`/verifications`) — pending

- `POST /verifications` (donor/hospital/blood bank document upload reference)
- `GET /verifications` (admin review queue), `POST /verifications/:id/decide`

### Donors (`/donors`) — live (Phase 6)

All routes require a Bearer access token and `donors.manage.self` (seeded for `DONOR`). Responses use explicit privacy-safe DTOs only: no exact coordinates, address ciphertext or contact data. Every availability or consent change writes an `AuditLog` row (`DONOR_AVAILABILITY_UPDATED`, `DONOR_CONSENT_UPDATED`).

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/me` | Own donor profile: blood group, availability, verification status, coarse area, notification preferences, `matchingReady` and the four effective consents. 404 when the account has no donor profile. |
| PATCH | `/me/availability` | `{ availability: "AVAILABLE" \| "UNAVAILABLE" \| "DO_NOT_DISTURB" }`. `AVAILABLE` requires active `DATA_PROCESSING` and `LOCATION_SHARING` consents; otherwise 409 `CONSENT_REQUIRED`. |
| GET | `/me/consents` | `{ items }` for `DATA_PROCESSING`, `LOCATION_SHARING`, `NOTIFICATIONS`, `EMERGENCY_CONTACT`. |
| POST | `/me/consents` | `{ type, granted, version? }` (version defaults to `2026-1`). Grant adds a `ConsentRecord`; revoke closes the active record. Revoking `DATA_PROCESSING` or `LOCATION_SHARING` also sets availability to `UNAVAILABLE`. Returns `{ consent, donor }`. |
| GET | `/me/donations?limit=20` | Own donation records, latest first (limit 1–50), with blood bank, hospital and component names. |
| GET | `/me/card` | `{ card, donor }`: coordination card with `cardId` (`PC-D-XXXXXXXX`), blood group, coarse area, status, completed donation counts and a note that it is not a government ID or proof of eligibility. |

Mobile client (Phase 6): the Expo app uses these routes plus the existing auth, requests, matches, hospitals, inventory, transfers, network and admin APIs. The browser build uses the `HttpOnly` refresh cookie. On Android/iOS the refresh token from `Set-Cookie` is stored in `expo-secure-store` and sent in the `Cookie` header; the backend auth contract is unchanged. `POST /donors/me/consents` replaces the earlier planned `DELETE /donors/me/consents/:type` design. `POST /donors/blackout` is not implemented.

### SOS and requests (`/requests`) — live (Phase 4)

All routes require a Bearer access token. Every action writes `RequestTimelineEntry` and `AuditLog` rows.

| Method | Path | Permission / notes |
| --- | --- | --- |
| POST | `/requests` | `requests.create`. Requires `Idempotency-Key` header (8–64 chars, `[A-Za-z0-9_-]`). Starts as `PENDING`; does not start matching automatically. Strict body: `type` (`SOS`/`STANDARD`), `priority`, `bloodGroup`, `component`, `unitsRequired` 1–10, `patientName`, optional `patientAge`, `patientGender`, `hospitalId` or `hospitalName`, `state`, `district`, optional `city`, `area`, `latitude`+`longitude` (both or none), `searchRadiusKm` 1–100, `neededBy` ISO time, `contactPhone` E.164 (stored encrypted, never returned). Duplicate suspect flag + TrustGuard flag when the same account, blood group and hospital has an open request in the last 30 minutes. Rate limit `SOS_CREATE_LIMIT_PER_HOUR` (default 5/hour/user). |
| GET | `/requests?limit=&cursor=` | `requests.read` scope. Admin: all. Hospital staff: own hospital and own requests. Requester: own. Donors: 403. Cursor-paginated `{ items, nextCursor }`. |
| GET | `/requests/:id` | Requester, active staff of the request hospital, or admin. Other accounts get 404. Includes matches (no donor identity/contact/coordinates) and timeline. |
| GET | `/requests/:id/timeline` | Same access scope. `{ items }`. |
| GET | `/requests/:id/matches` | Same access scope. `{ items }` of match summaries with anonymous `donorLabel`, coarse `distanceBand`, compatible note only. |
| POST | `/requests/:id/verify` | `requests.verify` + hospital staff scope for the request hospital (admin bypass). `PENDING → VERIFIED`. |
| POST | `/requests/:id/matching` | `requests.coordinate` + hospital staff scope. `VERIFIED → MATCHING`. Proposes wave 1 (up to 3 `NOTIFIED`, 30 minute response window) and wave 2 backup (up to 3 `BACKUP_QUEUED`). Queues `Notification` rows with status `QUEUED`; no external message is sent. |
| POST | `/requests/:id/escalate` | `requests.coordinate` + hospital staff scope. Activates queued backup matches. 409 when there are no backups. Database status becomes `ESCALATED` → API `MATCHING` with `escalated: true`. |
| POST | `/requests/:id/confirm` | `requests.coordinate` + hospital staff scope. `MATCHED → IN_PROGRESS`. |
| POST | `/requests/:id/fulfill` | `requests.coordinate` + hospital staff scope. Body `{ unitsFulfilled }`. `IN_PROGRESS → FULFILLED`. |
| POST | `/requests/:id/cancel` | Requester (`requests.cancel.own`), active staff of the request hospital, or admin. Optional `{ reason }`. Open matches are cancelled. |
| POST | `/requests/:id/expire` | `requests.coordinate` + hospital staff scope. Open matches are marked `EXPIRED`. |

API lifecycle status ↔ existing database `RequestStatus` (no schema migration):

| API `status` | Database `status` |
| --- | --- |
| `PENDING` | `SUBMITTED` |
| `VERIFIED` | `VALIDATED` |
| `MATCHING` | `MATCHING`, `DONORS_NOTIFIED`, `ESCALATED` (`escalated: true` for `ESCALATED`) |
| `MATCHED` | `DONOR_RESPONDED` |
| `IN_PROGRESS` | `HOSPITAL_CONFIRMED` |
| `FULFILLED`, `CANCELLED`, `EXPIRED` | same code |

DTOs also return `dbStatus`. Request views never include contact phone, its ciphertext, requester identity or exact coordinates. Donor views never include patient name, phone or requester details.

Matching filters (donor must pass all): `Donor.bloodGroup` known, availability `AVAILABLE`, `verificationStatus` `VERIFIED`, user `ACTIVE` with role `DONOR`, same state and district (case-insensitive), active `DATA_PROCESSING` and `LOCATION_SHARING` consent records, and within `searchRadiusKm` when both request and donor have approximate coordinates. Rank order: exact group (50) > compatible group (40), plus location score (20) and distance score. Clinical eligibility (age, weight, health, recent donation) and final cross-match are **not** judged by the app; hospital/blood-bank staff decide.

Compatibility rules (version `2026.1`, source notes in `server/src/modules/requests/compatibility.ts`): packed RBC / whole blood use the published ABO donor matrix with a conservative Rh rule (Rh-negative recipient receives Rh-negative donor only); plasma uses the reverse ABO matrix (Rh ignored); platelets require ABO-identical and Rh-compatible donors; cryoprecipitate accepts any known group; `BOMBAY_HH`, `RH_NULL` and `RARE_PHENOTYPE` match exact recorded group only; `UNKNOWN` recipient never matches. Every note says candidate only and must be confirmed by blood-bank staff. **These rules still need documented clinical sign-off before production use.**

Socket.IO real-time events (`request:created`, `request:updated`, `match:notified`, `match:response`, `request:escalated`) are planned, not implemented yet.

### Donor responses (`/matches`) — live (Phase 4)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/matches` | `matches.respond`. Lists matches offered to the caller's own donor profile, with patient identity removed and coarse distance band only. 404 when the caller has no donor profile. |
| POST | `/matches/:id/accept` | `matches.respond` + match ownership. Only an open `NOTIFIED` match before `expiresAt`. Other open matches are cancelled, the request becomes `MATCHED` (`DONOR_RESPONDED`), a notification row is queued for the requester and partner organisations, and an audit row is written. Repeating the same response returns 200 with `idempotent: true`; a conflicting response returns 409. Expired matches return 409 and trigger escalation checks. |
| POST | `/matches/:id/decline` | Same controls as accept. Optional `{ reason }` (max 300 chars). When all open wave-1 matches are declined or expired, queued backups are activated automatically and the request is marked escalated; if no backup exists the request stays escalated with timeline reason `no_backup_candidates`. |

### Hospitals directory (`/hospitals`) — live (Phase 4)

- `GET /hospitals?state=&district=&limit=` — Bearer token required. Lists `VERIFIED` hospitals only with minimal fields: `id`, `name`, `type`, `state`, `district`, `city`. Registration details, addresses and contacts are not returned.

### Realtime (`/realtime`) — Milestone I live

All routes require authentication. WebSocket upgrade uses a one-time ticket, not a bearer token.

- `POST /realtime/ticket` — issue a single-use connection ticket (default TTL 30 s, rate limited 60/min/user) returning `{ ticket, expiresInSeconds, path, tenantId, heartbeatMs }`; returns `503 REALTIME_UNAVAILABLE` when realtime is disabled.
- `GET /realtime/status` — transport capability: `LIVE`/`UNAVAILABLE`, tenant id, combined Redis status (`NOT_CONFIGURED`, `CONNECTED`, `DEGRADED`, `UNAVAILABLE`), per-connection `redisHealth` (publisher, subscriber, subscribed, lastErrorAt), heartbeat/staleness thresholds and `pushProvider: NOT_CONFIGURED`.
- WebSocket `GET /api/v1/realtime/ws?ticket=...` — authenticated connection. Server sends `ready` then `event` envelopes `{ id, v, type, issuedAt, data }` scoped to the user's authorized channels. Client may send `{ "type": "ping" }` (→ `{ "type": "pong" }`) or `ack` only; 3 invalid frames close the socket with code `1008`. Event types: `sos.created`, `sos.status_changed`, `sos.donor_responded`, `sos.hospital_acknowledged`, `sos.escalated`, `sos.cancelled`, `sos.fulfilled`, `inventory.changed`, `reservation.updated`, `transfer.updated`, `facility.verification_changed`, `operational.alert`, `notification.created`. Payloads are strict allowlists with no patient/donor personal data.

### Notifications (`/notifications`) — Milestone I live

All routes require authentication and act only on the caller's own records (another user's id returns 404). Push/email/SMS providers are `NOT_CONFIGURED`.

- `GET /notifications?limit=&cursor=&unreadOnly=&status=` — own notifications newest first with `unreadCount` and `pushProvider` status.
- `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/:id/unread`, `POST /notifications/read-all` — unread count and read state (`FAILED` notifications cannot be marked read/unread → 409).
- `GET /notifications/:id`, `GET /notifications/:id/history` — detail and delivery history (attempts, timestamps, safe error codes, `pushProvider: NOT_CONFIGURED`).
- `GET /notifications/preferences`, `PUT /notifications/preferences` — in-app and operational-alert preferences (push/email/SMS stored but not delivered).
- `POST /notifications/devices`, `DELETE /notifications/devices/:id` — register/remove the caller's push device record (token stored encrypted; registration never sends anything while push is `NOT_CONFIGURED`).
- `GET /admin/jobs` — read-only latest 50 background jobs (`users.manage`). See [`BACKGROUND_JOB_OPERATIONS.md`](BACKGROUND_JOB_OPERATIONS.md).

Full request/response schemas are in `docs/openapi.json` (v0.11.0).

### Hospitals (`/hospitals`) — live (Phases 4–5)

- `GET /hospitals?state=&district=&limit=` — verified directory (Phase 4), minimal fields only.
- `POST /hospitals/register` — any authenticated account. Strict body: `name`, `registrationNumber`, `type`, `phone` (E.164), optional `email`, `state`, `district`, `city`, optional `area`, `address` (stored encrypted), `documentType`. Creates a `PENDING` hospital with a `VerificationRecord`, links the creator as active hospital admin staff and grants the `HOSPITAL_ADMIN` role on the next request. Returns `201 { hospital }`.
- `GET /hospitals/mine` — `hospitals.manage.own`. Owner view of hospitals where the caller has an active staff link (admin sees all). `{ items }`.
- `GET /hospitals/:id` — active staff/admin get `{ hospital, view: "owner" }` with decrypted address; other accounts get a minimal public view for `VERIFIED` hospitals only (`{ hospital, view: "public" }`), or 404.
- `PATCH /hospitals/:id` — `hospitals.manage.own` + hospital staff scope. Update `name`, `type`, `phone`, `email`, `state`, `district`, `city`, `area`, `address`, `latitude`+`longitude`. Audited; address stays encrypted at rest.
- `GET /hospitals/:id/dashboard` — `hospitals.manage.own` + hospital staff scope. Returns hospital profile, request totals/open counts/per-status counts/recent requests, staff counts and linked blood banks.
- `GET /hospitals/:id/requests?status=&limit=&cursor=` — `hospitals.manage.own` + hospital staff scope. Incoming SOS requests for that hospital only, `{ items, nextCursor }`.
- `GET/POST /hospitals/:id/staff`, `PATCH /hospitals/:id/staff/:staffId` — `hospital_staff.manage` + hospital staff scope (or platform admin). Link `{ userId, staffRole? }`; staff role `ADMIN` (case-insensitive) assigns `HOSPITAL_ADMIN`, any other role assigns `HOSPITAL_STAFF`. PATCH `{ staffRole?, isActive? }`. Self-deactivation returns 400. All changes audited.

### Blood banks (`/blood-banks`) — live (Phase 5)

- `POST /blood-banks/register` — any authenticated account. Body like hospital registration with `licenseNumber` and optional `hospitalId`. Creates `PENDING` blood bank + `VerificationRecord`; creator becomes blood bank admin staff (`BLOOD_BANK_ADMIN`). Returns `201 { bloodBank }`.
- `GET /blood-banks/mine` — `bloodbanks.manage.own`, owner view.
- `GET /blood-banks/:id` — owner view for active staff/admin; minimal public view for `VERIFIED` banks only, else 404.
- `PATCH /blood-banks/:id` — `bloodbanks.manage.own` + bank staff scope. Update `name`, `hospitalId`, `phone`, `email`, `state`, `district`, `city`, `area`, `address`, `latitude`+`longitude`.
- `GET /blood-banks/:id/dashboard` — `bloodbanks.manage.own` + bank staff scope. Returns profile, inventory summary, low-stock and near-expiry alerts, active reservation count and open transfer counts.
- `GET/POST /blood-banks/:id/staff`, `PATCH /blood-banks/:id/staff/:staffId` — `bloodbank_staff.manage` + bank staff scope (or platform admin). Role `ADMIN` assigns `BLOOD_BANK_ADMIN`, others assign `BLOOD_BANK_STAFF`.

### Inventory (`/blood-banks/:bankId/inventory`) — live (Phase 5)

All routes require an active staff link to the blood bank (or platform admin). Reads require `inventory.read`; writes require `inventory.manage`. Every operation first runs a lazy expiry sweep that marks overdue `AVAILABLE`, `RESERVED` and `QUARANTINED` units as `EXPIRED`, closes overdue active reservations as `EXPIRED`, and writes `INVENTORY_EXPIRED` audit rows. Effective states are `AVAILABLE`, `RESERVED`, `QUARANTINED`, `EXPIRED`, `ISSUED`, `IN_TRANSIT`, `TRANSFERRED`, `DISCARDED`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/` | Filters: `component`, `bloodGroup`, `state`, `expiringWithinDays`, `limit`, `cursor`. `{ items, nextCursor }`. |
| POST | `/` | Add a collection/stock unit: `component`, `bloodGroup`, `collectionDate`, optional `expiryDate` (default collection date + shelf life), `screeningStatus` (`PENDING` default), optional `unitCode`, `storageLocation`, `note`. Screening `PENDING`/`FAILED` starts `QUARANTINED`; `PASSED`/`NOT_REQUIRED` starts `AVAILABLE`. Future collection dates, expiry on or before collection, and already-expired units are rejected (400). |
| GET | `/summary` | Component × blood group counts for all states plus thresholds, low-stock and near-expiry alerts. |
| GET | `/alerts?withinDays=3` | `{ lowStock, nearExpiry, thresholds, withinDays }`. Low-stock thresholds (available units only): whole blood 5, packed RBC 8, platelets 4, plasma 5, cryoprecipitate 4. Near-expiry lists unexpired available or reserved units in the window. |
| POST | `/expire` | Run the expiry sweep explicitly. Returns `{ expiredUnits, expiredReservations, expiredUnitCodes }`. |
| GET | `/reservations?status=&limit=` | List reservations, `{ items }`. |
| POST | `/reservations/:reservationId/release` | Release an active reservation and return the unit to `AVAILABLE`. |
| POST | `/reservations/:reservationId/fulfill` | Fulfil an active reservation; unit becomes `ISSUED`. |
| GET | `/units/:unitId` | Read one unit. |
| POST | `/units/:unitId/screening` | `{ screeningStatus: "PASSED" | "FAILED" | "NOT_REQUIRED", note? }`. Only `QUARANTINED` units. Cleared results release the unit to `AVAILABLE`; failed results keep it `QUARANTINED`. |
| POST | `/units/:unitId/quarantine` | `{ reason }`. Only `AVAILABLE` unexpired units. |
| POST | `/units/:unitId/discard` | `{ reason }`. Only `QUARANTINED` or `EXPIRED` units. |
| POST | `/units/:unitId/adjust` | `{ expiryDate?, storageLocation?, reason }`. Only `AVAILABLE` or `QUARANTINED`; reason required; audited. |
| POST | `/units/:unitId/reserve` | Optional `{ requestId?, expiresAt?, notes? }`. Atomic conditional update inside a transaction: only an `AVAILABLE`, screening-cleared, unexpired unit can become `RESERVED`, so concurrent attempts cannot double-reserve or create negative stock. Default hold 24 hours, maximum 7 days. |

Invalid state transitions return 409 `CONFLICT`; validation errors return 400 `VALIDATION_ERROR`. Stock changes write `AuditLog` rows (`INVENTORY_UNIT_ADDED`, `INVENTORY_SCREENING_UPDATED`, `INVENTORY_UNIT_QUARANTINED`, `INVENTORY_UNIT_DISCARDED`, `INVENTORY_UNIT_ADJUSTED`, `INVENTORY_RESERVED`, `INVENTORY_RESERVATION_RELEASED`, `INVENTORY_RESERVATION_FULFILLED`, `INVENTORY_EXPIRED`).

### Transfers (`/transfers`) and network (`/network`) — live (Phase 5)

All routes require `transfers.manage`. Transfers are created by active staff of the receiving hospital or blood bank (or platform admin) and require a `VERIFIED` sending blood bank and `VERIFIED` receiving facility.

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/transfers` | `{ fromBloodBankId, toHospitalId | toBloodBankId, unitIds[1..10], note? }`. Exactly one receiver. Units must belong to the sender, be `AVAILABLE`, screening-cleared, unexpired and not already in any transfer. Creates `REQUESTED` transfer. |
| GET | `/transfers?status=&limit=&cursor=` | Transfers where the caller's organisations are sender or receiver (platform admin sees all). |
| GET | `/transfers/:id` | Related organisations or platform admin; others get 404. |
| GET | `/transfers/:id/history` | `{ items }` of transfer audit actions (`TRANSFER_*`). |
| POST | `/transfers/:id/approve` | Sending blood bank staff/admin. `REQUESTED → APPROVED`; atomically moves units `AVAILABLE → RESERVED`. |
| POST | `/transfers/:id/reject` | Sending blood bank staff/admin; `{ reason }` required. `REQUESTED → REJECTED`. |
| POST | `/transfers/:id/dispatch` | Sending blood bank staff/admin; optional `{ note }`. `APPROVED → DISPATCHED`; units `RESERVED → IN_TRANSIT`. |
| POST | `/transfers/:id/receive` | Receiving organisation staff/admin. `DISPATCHED → RECEIVED`; units `IN_TRANSIT → TRANSFERRED` and `receivedAt` recorded. |
| POST | `/transfers/:id/cancel` | `REQUESTED` by either party; `APPROVED` by sender only; optional `{ reason }`. Releases held units back to `AVAILABLE`. |
| GET | `/network/availability?state=&district=&kind=&component=&bloodGroup=&limit=` | Verified blood banks with aggregate counts of `AVAILABLE`, screening-cleared, unexpired units per component and blood group, plus verified hospitals. No unit codes, addresses or contacts. |

Terminal statuses (`RECEIVED`, `REJECTED`, `CANCELLED`) reject further transitions with 409. Wrong party actions return 403; unrelated organisations receive 404.

### Admin (`/admin`) — live (Phases 3–5)

Each route checks its own permission: `users.manage` for user routes, `hospital_staff.manage` for staff linking and `verifications.review` for facility verification.

- `GET /admin/users`, `PATCH /admin/users/:id/status`, `PATCH /admin/users/:id/roles`
- `POST /admin/hospitals/:id/staff`
- `GET /admin/hospitals?verificationStatus=&limit=&cursor=`, `GET /admin/blood-banks?verificationStatus=&limit=&cursor=` — `verifications.review`; list facilities for review.
- `POST /admin/hospitals/:id/verification`, `POST /admin/blood-banks/:id/verification` — `verifications.review`; body `{ decision: "VERIFIED" | "REJECTED" | "EXPIRED", notes? }`. `REJECTED` requires notes. Allowed transitions: `PENDING`/`UNVERIFIED` → `VERIFIED`/`REJECTED`; `REJECTED`/`EXPIRED` → `VERIFIED`; `VERIFIED` → `EXPIRED`; anything else returns 409. Each decision is audited.
- Planned: `GET /admin/sos`, `GET /admin/flags`, `POST /admin/flags/:id/review`, `GET /admin/audit-logs`, `GET /admin/analytics/overview`.

### TrustGuard (`/trust`) — Phase 4

Flags are created by the service layer, not by clients. Admin review endpoints above.

### Assistant (`/assistant`) — Phase 7

- `POST /assistant/chat` — `{ message, language, context }` → guidance only; no diagnosis
- `POST /assistant/extract` — text → structured draft request fields
- `POST /assistant/voice` — transcript or audio → draft fields with confirmation flag
- `GET /assistant/summary/hospital/:id` — dashboard summary (staff only)
- PULSE AI has 26 read-only tools; Milestone I adds `get_operational_status` (realtime/notification/background-job status with LIVE/CACHED/STALE/UNAVAILABLE, no writes). Milestone J adds `get_digital_twin_summary` (`analytics.read`), `get_resource_recommendations` (`transfers.manage`), `get_community_campaigns` (general agent, no extra permission) and `get_command_center_summary` (`analytics.read`). All four are read-only; none can run simulations, transfer stock, register volunteers, change attendance or enforce TrustGuard actions.

### Analytics and predictions (`/analytics`) — Phases 7–8

- `GET /analytics/demand?scope=city&ref=Nagpur&horizon=7`
- `GET /analytics/shortage-risk`, `GET /analytics/expiry-risk`
- `GET /analytics/response-times`
- Every response includes `dataSource: REAL | HISTORICAL | SYNTHETIC`.

### Documents (`/documents`) — Milestone H live

All routes require authentication and enforce ownership, RBAC and explicit consent. No document is exposed through a public URL. Full request/response schemas are in `docs/openapi.json` (v0.11.0) and [`DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`](DOCUMENT_INTELLIGENCE_ARCHITECTURE.md). Security controls are in [`DOCUMENT_SECURITY_AND_PRIVACY.md`](DOCUMENT_SECURITY_AND_PRIVACY.md).

- `GET /documents/status` — honest OCR, summary, classifier, structured extraction and storage capability report.
- `POST /documents` — raw PDF/PNG/JPEG upload with metadata query and `X-File-Name` header (`documents.manage.own`); returns metadata, extraction and limitations. OCR `NOT_CONFIGURED` returns 201 with status `PROCESSED_NO_OCR`; provider failure returns 201 with `FAILED`.
- `GET /documents` — own document metadata with optional `type` and `status` filters; `GET /documents/shared` — documents shared with the caller or active facility (`documents.read` + active consent), optional `type` filter.
- `GET /documents/:id` — detail with labelled extraction/summary and limitations; `GET /documents/:id/status` — processing status, attempts, retryable flag and per-version history; `GET /documents/:id/extraction` — extracted information only (structured fields v2, summary null); `GET /documents/:id/summary` — labelled summary only (no raw OCR text); `GET /documents/:id/content` — audited authenticated download. These views use the same owner/consent authorization and log distinct access actions.
- `POST /documents/:id/retry`, `GET/POST /documents/:id/versions`, `POST /documents/:id/share`, `GET /documents/:id/shares`, `DELETE /documents/:id/shares/:shareId`, `DELETE /documents/:id`, `GET /documents/:id/access-log`.

### Digital Twin (`/digital-twin`) — Milestone J live (logic and fake-DB HTTP tests; live PostgreSQL runtime blocked)

All routes require authentication and `analytics.read`. Staff are scoped to active linked facilities; admins (role `ADMIN` or `requests.read.any`) may name a facility. Full details: [`DIGITAL_TWIN_ARCHITECTURE.md`](DIGITAL_TWIN_ARCHITECTURE.md).

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/digital-twin/overview` | Optional strict query `facilityKind`, `hospitalId`, `bloodBankId`. Returns `LIVE_HISTORICAL` 14-day baseline (stock, expiry buckets, request/reservation-derived daily demand), up to 10 recent saved `SIMULATED` scenarios, limitations and advisory flags (`advisoryOnly: true`, `automaticAction: "NONE"`, `requiresHumanApproval: true`). |
| GET | `/digital-twin/simulations` | Optional `facilityKind`, `hospitalId`, `bloodBankId`, `limit` (1-50, default 20). Newest-first scoped history, labelled `SIMULATED`. |
| POST | `/digital-twin/simulations` | Strict body `name` (3-140), optional `description`, `facilityKind`, `hospitalId`, `bloodBankId`, `dataMode` (`HISTORICAL` or `SYNTHETIC`, default `SYNTHETIC`), `horizonDays` (1-30, default 7), `demandMultiplier` (0.25-5, default 1.2), `dailyInflowUnits` (0-500, default 0), `expiryShockPercent` (0-80, default 0), `syntheticBaseUnits`, `syntheticDailyDemand`, `component`, `bloodGroup`, `save` (default true). Returns 201 when saved and 200 when `save: false`. `HISTORICAL` falls back to `SYNTHETIC` when the baseline has no historical data. 30 runs/hour/user outside tests. |
| GET | `/digital-twin/simulations/:id` | One saved simulation with parameters, `baselineState`, `simulatedState` (`{ daily }`) and summary. Scope-protected. |
| POST | `/digital-twin/simulations/compare` | Strict body `{ simulationIds }` (2-4 UUIDs, at least two distinct). Returns `dataLabel: "SIMULATED"` summaries side by side. Scoped-out IDs return 404. |

A saved run writes only one `DigitalTwinSimulation` row and one audit row (`digital_twin.simulation.created`). It never writes inventory, requests, reservations, transfers, donors or notifications. `DigitalTwinSimulation` and `SimulationDataMode` come from additive migration `20261228120000_add_milestone_j_ecosystem`.

### Resource Router (`/resource-router`) — Milestone J live (logic and fake-DB HTTP tests; live PostgreSQL runtime blocked)

Advisory only: every response carries `advisoryOnly: true`, `automaticAction: "NONE"` and `requiresHumanApproval: true`. No write route exists. Existing human-approved transfers still use `POST /transfers`. Full details: [`RESOURCE_ROUTER_ARCHITECTURE.md`](RESOURCE_ROUTER_ARCHITECTURE.md).

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/resource-router/recommendations` | Requires `transfers.manage`. Strict query: `targetHospitalId`, `targetBloodBankId`, `bloodGroup`, `component`, `requiredUnits` (1-500, default 4), `maxResults` (1-20, default 8). Ranks `VERIFIED` blood banks with `AVAILABLE` matching units (target bank excluded). Haversine distance only with valid coordinates; otherwise `distanceKm: null`, `distanceStatus: "UNAVAILABLE_MISSING_COORDINATES"` and district/state fallback reasons. Freshness uses newest matching unit `updatedAt` (stale after 48 h). Returns `recommendations`, `alternatives`, `gapDetected`, `missingOrStaleData` and constraints. |

### Campaigns (`/campaigns`) — Milestone J live (logic and fake-DB HTTP tests; live PostgreSQL runtime blocked)

Campaign progress reports volunteer registration and staff-set attendance states. **Attendance is not proof of a confirmed blood donation**, and no campaign route writes `DonationRecord`. Full details: [`COMMUNITY_CAMPAIGNS.md`](COMMUNITY_CAMPAIGNS.md).

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/campaigns` | authenticated | Strict query `state`, `district`, `status`, `limit` (1-50, default 25). Aggregate progress only; no donor identity. |
| GET | `/campaigns/:id` | authenticated | Campaign detail, aggregate progress, caller's `myRegistration`; managers also get anonymous `registrations` (volunteer label and blood group only) and latest 25 `auditHistory` entries. |
| POST | `/campaigns` | `donations.manage` | Strict body `title`, optional `description`, `organizerHospitalId` or `organizerBloodBankId` (not both), `state`, `district`, `city`, `venue`, `startsAt`, `endsAt` (`endsAt` after `startsAt`), `targetUnits` (1-10000). Creates `PLANNED`; non-admins limited to active linked organizer facilities. 10 creations/hour/user outside tests. Audit `campaign.created`. |
| PATCH | `/campaigns/:id/status` | `donations.manage` | Organizer manager or admin. `PLANNED` → `ACTIVE`/`CANCELLED`; `ACTIVE` → `COMPLETED`/`CANCELLED`; terminal states cannot change (409). Optional `reason` is stored in audit metadata. Audit `campaign.status_updated`. |
| POST | `/campaigns/:id/register` | authenticated + donor profile | Strict body `{ consentGranted: true, consentVersion?, notes? }`; default consent version `campaign-participation-v1`. Campaign must be `PLANNED` or `ACTIVE`. Creates or updates the unique `(campaign, donor)` registration to `REGISTERED` with fresh `consentGrantedAt` and clears `cancelledAt`. Audit `campaign.registration.created`. |
| DELETE | `/campaigns/:id/register` | authenticated + donor profile | Sets own existing registration to `CANCELLED` with `cancelledAt`. Audit `campaign.registration.withdrawn`. |
| PATCH | `/campaigns/:id/registrations/:registrationId` | `donations.manage` | Organizer manager or admin. Sets `ATTENDED`, `CANCELLED` or `NO_SHOW`, optional `notes`. Cannot set `ATTENDED` on a `CANCELLED` campaign (409). Audit `campaign.registration.status_updated`. |

`CampaignRegistration` consent columns (`consentGranted`, `consentVersion`, `consentGrantedAt`, `cancelledAt`, `notes`) come from migration `20261228120000_add_milestone_j_ecosystem`.

**Wording concern:** `progress.confirmedDonations` and Command Center `campaigns.confirmedDonations` currently equal the count of staff-set `ATTENDED` registrations. The name is misleading. The API field is kept for compatibility; treat it as an attendance count, not a verified donation count. `targetUnits` is a planning goal.

### Healthcare Command Center (`/command-center`) — Milestone J live (logic and fake-DB HTTP tests; live PostgreSQL runtime blocked)

Aggregate-only and read-only. Response has `privacyNotice` and includes no patient or donor personal details. Full details: [`HEALTHCARE_COMMAND_CENTER.md`](HEALTHCARE_COMMAND_CENTER.md).

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/command-center/summary` | Requires `analytics.read`. Strict query `horizonDays` (1-30, default 7). `scope` is `PLATFORM` for admins (role `ADMIN` or `requests.read.any`) or `AUTHORIZED_FACILITIES` for active staff links. Returns aggregate `hospitals`, `bloodBanks` inventory totals, `sos`, `networkActivity`, `campaigns`, `predictive` status (from Predictive Intelligence overview; unavailable state if the call fails), `trustGuard` (summary only with `flags.review`; otherwise `restricted: true` with no counts) and `realtime` freshness, plus advisory flags. No write route. |

### Health (`/health`) — live

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | Liveness plus real database status. Always returns 200 while the process runs. `status` is `ok` when the database answers, else `degraded`. `database` holds `{ status: "up" \| "down", latencyMs }`. |
| GET | `/health/ready` | Readiness. 200 with `status: "ready"` when the database answers, 503 with `status: "not_ready"` when it does not. `checks.database` holds `{ status, latencyMs }`. `checks.redis.status` reports the live bridge status when a realtime hub exists, plus `publisher`, `subscriber`, `subscribed` and `lastErrorAt` when bridge health is available; otherwise it falls back to `configured_unverified` or `not_configured`. |

### Docs (`/docs`) — live

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/docs` | Returns the OpenAPI 3.1 JSON document. |

## 3. Role-based access summary

Live permissions seeded (Phases 4–6 use the same 20 permissions, 7 roles, 52 links): `donors.manage.self` (DONOR), `matches.respond` (DONOR); `requests.verify`, `requests.coordinate` (HOSPITAL_STAFF, HOSPITAL_ADMIN); `requests.create`, `requests.read`, `requests.cancel.own` (PATIENT, HOSPITAL_STAFF, HOSPITAL_ADMIN, ADMIN as seeded); `hospitals.manage.own`, `bloodbanks.manage.own`, `inventory.read`, `inventory.manage`, `transfers.manage`, `hospital_staff.manage`, `bloodbank_staff.manage`, `verifications.review`; `requests.read.any` and all permissions for `ADMIN`. A platform admin is an account with `requests.read.any` and bypasses organisation scope. Organisation actions still require an active staff link for other accounts. Free-text hospital requests (no `hospitalId`) can be verified or coordinated by `ADMIN` only.


| Action | Donor | Patient/attendant | Hospital staff | Blood bank staff | Admin |
| --- | --- | --- | --- | --- | --- |
| Create SOS/request | – | own | hospital | – | ✓ |
| Verify request (`requests.verify`) | – | – | own hospital only | – | ✓ |
| Start matching / escalate / confirm / fulfill / expire (`requests.coordinate`) | – | – | own hospital only | – | ✓ |
| Cancel request | – | own | own hospital | – | ✓ |
| See patient name | – | own | own hospital | – | ✓ |
| See donor distance | – | ✓ (band) | ✓ (band) | – | ✓ |
| Accept/decline match | own | – | – | – | – |
| Manage inventory | – | – | read (permission) | own bank | oversight |
| Approve transfer | – | – | receiving hospital | own bank | ✓ |
| Verify hospitals/banks | – | – | – | – | ✓ |
| Review TrustGuard flags | – | – | – | – | ✓ |
| Manage own documents (`documents.manage.own`) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Read consented shared documents (`documents.read` + active share) | ✓ | ✓ | own linked facility share | own linked facility share | ✓ (still needs share) |
