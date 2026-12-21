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

### Auth (`/auth`) — Phase 3

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/register` | email or phone, password, role request. Argon2id hash |
| POST | `/login` | returns access token + refresh cookie |
| POST | `/refresh` | rotate refresh token |
| POST | `/logout` | revoke token family |
| POST | `/otp/request` | purpose: email/phone verification, password reset |
| POST | `/otp/verify` | mark destination verified / issue reset ticket |
| POST | `/password/reset` | with reset ticket |
| GET | `/me` | current user, roles, permissions |

### Users and verification (`/users`, `/verifications`) — Phase 3

- `GET/PATCH /users/me`
- `POST /verifications` (donor/hospital/blood bank document upload reference)
- `GET /verifications` (admin review queue), `POST /verifications/:id/decide`

### Donors (`/donors`) — Phases 3–4

- `GET/PUT /donors/me` profile, blood group, availability, radius, notification preferences
- `PATCH /donors/me/availability`
- `GET /donors/me/donations`, `GET /donors/me/card` (digital donor card data)
- `POST /donors/me/consents`, `DELETE /donors/me/consents/:type`
- `POST /donors/blackout` (temporary pause)

### SOS and requests (`/requests`) — Phase 4

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/requests` | create standard request or SOS (`type: SOS`). Validates, dedupes, saves, starts matching |
| GET | `/requests` | role-scoped list (own, hospital, admin) |
| GET | `/requests/:id` | role-filtered view (donor view hides patient name/phone) |
| GET | `/requests/:id/timeline` | audit-friendly timeline |
| POST | `/requests/:id/cancel` | requester, hospital staff or admin |
| POST | `/requests/:id/complete` | hospital/blood-bank staff, records fulfilled units |
| POST | `/requests/:id/escalate` | admin or hospital staff; activates backup wave |
| GET | `/requests/:id/matches` | hospital/requester view, no exact donor location |

Socket.IO events: `request:created`, `request:updated`, `match:notified`,
`match:response`, `request:escalated`.

### Donor responses (`/matches`) — Phase 4

- `POST /matches/:id/accept`
- `POST /matches/:id/decline` (optional reason)
- Both require donor auth, match ownership, and an open match.

### Notifications (`/notifications`) — Phase 4

- `GET /notifications` (own, cursor paginated)
- `POST /notifications/:id/read`, `POST /notifications/read-all`
- `POST /devices` / `DELETE /devices/:id` register push token

### Hospitals and blood banks (`/hospitals`, `/blood-banks`) — Phase 5

- `POST /hospitals/register`, `GET /hospitals`, `GET /hospitals/:id`
- `GET/POST/DELETE /hospitals/:id/staff`
- `GET /hospitals/:id/requests`, `GET /hospitals/:id/reports`
- `POST /blood-banks/register`, `GET /blood-banks`

### Inventory and transfers (`/inventory`, `/transfers`) — Phase 5

- `GET /inventory/summary`, `GET /inventory/units`, `POST /inventory/units`,
  `PATCH /inventory/units/:id`
- `POST /inventory/units/:id/reserve`, `POST /reservations/:id/release`,
  `POST /reservations/:id/fulfill`
- `POST /transfers` (request), `POST /transfers/:id/approve|reject|dispatch|receive`
- `GET /inventory/expiring`, `GET /inventory/alerts`

### Hospitals-to-hospitals coordination — Phase 5

Uses `/transfers` with `toHospitalId` and a `fromBloodBankId` of the supplying bank.

### Admin (`/admin`) — Phases 3–5

- `GET /admin/users`, `PATCH /admin/users/:id/status`
- `GET /admin/sos`, `GET /admin/flags`, `POST /admin/flags/:id/review`
- `GET /admin/audit-logs`
- `GET /admin/analytics/overview`

### TrustGuard (`/trust`) — Phase 4

Flags are created by the service layer, not by clients. Admin review endpoints above.

### Assistant (`/assistant`) — Phase 7

- `POST /assistant/chat` — `{ message, language, context }` → guidance only; no diagnosis
- `POST /assistant/extract` — text → structured draft request fields
- `POST /assistant/voice` — transcript or audio → draft fields with confirmation flag
- `GET /assistant/summary/hospital/:id` — dashboard summary (staff only)

### Analytics and predictions (`/analytics`) — Phases 7–8

- `GET /analytics/demand?scope=city&ref=Nagpur&horizon=7`
- `GET /analytics/shortage-risk`, `GET /analytics/expiry-risk`
- `GET /analytics/response-times`
- Every response includes `dataSource: REAL | HISTORICAL | SYNTHETIC`.

### Health (`/health`) — live

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | Liveness plus real database status. Always returns 200 while the process runs. `status` is `ok` when the database answers, else `degraded`. `database` holds `{ status: "up" \| "down", latencyMs }`. |
| GET | `/health/ready` | Readiness. 200 with `status: "ready"` when the database answers, 503 with `status: "not_ready"` when it does not. `checks.database` holds `{ status, latencyMs }`. |

Redis readiness is planned for Phase 4, when the first background jobs arrive.

### Docs (`/docs`) — live

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/docs` | Returns the OpenAPI 3.1 JSON document. |

## 3. Role-based access summary

| Action | Donor | Patient/attendant | Hospital staff | Blood bank staff | Admin |
| --- | --- | --- | --- | --- | --- |
| Create SOS/request | – | own | hospital | – | ✓ |
| See patient name | – | own | own hospital | assigned | ✓ |
| See donor distance | – | ✓ (band) | ✓ (band) | – | ✓ |
| Accept/decline match | own | – | – | – | – |
| Manage inventory | – | – | read (permission) | own bank | oversight |
| Approve transfer | – | – | receiving hospital | own bank | ✓ |
| Verify hospitals/banks | – | – | – | – | ✓ |
| Review TrustGuard flags | – | – | – | – | ✓ |
