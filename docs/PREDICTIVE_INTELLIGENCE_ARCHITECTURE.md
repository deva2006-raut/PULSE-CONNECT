# PULSE CONNECT — Predictive Intelligence Architecture (Milestone G)

Status: implemented in the existing backend, web console, Android app and PULSE AI.
All forecasts are **advisory, deterministic and unvalidated**. The engine makes no accuracy claim
and no automatic operational change.

## 1. Purpose

Help authorized hospitals, blood banks and administrators see possible resource pressure **before**
an emergency escalates:

- Which blood components may face a shortage.
- Which inventory may deplete or expire soon.
- Whether recent SOS and request activity is rising unusually.
- Where demand is trending up at facility level.
- Whether aggregate donor response is falling.

Every output is a statistical baseline built only from stored records. A qualified person decides
every purchase, reservation, discard, transfer, issue, donor contact and clinical action.

## 2. Where it lives

| Layer | Path | Role |
| --- | --- | --- |
| Pure calculations | `server/src/modules/analytics/forecast.ts` | Deterministic math. No dates from the clock, no database, no randomness, no network. |
| Constants and labels | `server/src/modules/analytics/constants.ts` | Model version `pulse-forecast-v1`, algorithm id, windows, limitations text, advisory flags. |
| Data loading and composition | `server/src/modules/analytics/service.ts` | Reads existing Prisma models, applies RBAC and facility scope, builds responses, stores snapshots. |
| HTTP API | `server/src/modules/analytics/router.ts` | Auth + `analytics.read` on every route under `/api/v1/analytics`. |
| Validation | `server/src/modules/analytics/schemas.ts` | Strict Zod schemas, max 30-day horizon. |
| Web console | `src/features/analytics/PredictiveIntelligenceLive.tsx` | Overview cards, charts, explorer, explanation, snapshot history. |
| Android | `mobile/src/features/analytics/PredictiveScreen.tsx` | Overview, facility forecast, confidence, limitations, history. |
| PULSE AI tools | `server/src/modules/assistant/tools.ts`, `engine.ts` | Three read-only tools + rendered answers. |

The engine reuses existing models only. No new table was added: snapshots use the existing
`Prediction` model, and history/forecast points live in its `features` JSON field.

## 3. Data sources (existing models only)

| Module | Reads | Notes |
| --- | --- | --- |
| Blood demand (hospital) | `BloodRequest` (units, status, duplicate flag) | Cancelled and duplicate-suspect rows are excluded. |
| Blood demand (blood bank) | `Reservation`, `InventoryUnit`, `BloodComponent` | Reservation rows are recorded stock demand. Stock counts use real inventory rows. |
| Inventory intelligence | `InventoryUnit`, `Reservation`, `BloodComponent` | Usable = `AVAILABLE` + screening passed/not required + not expired. |
| Hospital demand | `BloodRequest` | Volume (requests) and units are forecast separately. |
| Emergency intelligence | `BloodRequest` (via hospital scope or bank reservations) | Duplicate suspects excluded; cancelled rows stay in activity counts. |
| Donor availability | `DonorResponse`, `DonationRecord`, `DonorMatch` | Aggregate counts only. No donor row fields leave the service. |
| Snapshots | `Prediction`, `AuditLog` | One `Prediction` row + one `FORECAST_SNAPSHOT_CREATED` audit row. |

Data origin is always `OBSERVED_RECORDS`. The engine never invents history, never fills missing
inventory with guesses and never marks a forecast validated.

## 4. Windows and horizons

- History window: 28 complete UTC days, ending before today. A day with no rows is an explicit zero.
- Minimum history: 14 complete days of facility history. Below that: `INSUFFICIENT_DATA`, empty
  forecast array and `predictedUnits: null`.
- Horizon: 1–30 days; default 7. Forecast dates start today (UTC) and never overlap history.
- A recorded snapshot is marked stale after 24 hours.

## 5. API surface

All routes require a bearer token and the existing `analytics.read` permission.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/analytics/overview` | Scope-scoped cards, shortage and inventory attention lists, emergency trend, donor aggregate. |
| GET | `/api/v1/analytics/blood-demand` | Component demand forecast with history, explanation and shortage signal. |
| GET | `/api/v1/analytics/inventory` | Depletion, expiry and replenishment review levels (blood bank only). |
| GET | `/api/v1/analytics/hospital-demand` | Request volume and unit demand (hospital only). |
| GET | `/api/v1/analytics/donor-availability` | Aggregate response trend and possible supply gap. |
| GET | `/api/v1/analytics/emergency-demand` | Recent vs prior 7-day activity and early-warning level. |
| GET | `/api/v1/analytics/history` | Stored snapshots in the caller scope, marked stale when old. |
| GET | `/api/v1/analytics/forecasts/:id` | One stored snapshot with signals, limitations and stale warning. |
| POST | `/api/v1/analytics/forecasts` | Record one advisory snapshot. Rejects extra body fields and insufficient history. |

## 6. Access control and isolation

- `analytics.read` is added to the permission catalogue and granted to hospital staff/admin and
  blood bank staff/admin. Super Admin holds all permissions.
- Super Admin (`requests.read.any`) sees the platform network or selects one facility.
- Facility users are limited to their **active** `HospitalStaff` / `BloodBankStaff` links.
- Requesting another facility returns 403. Reading a stored snapshot outside scope returns 404.
- Hospital users never receive blood bank stock figures. Hospital shortage signals use the
  hospital's own recorded unmet demand only.
- Donor outputs are aggregate counts. No donor id, contact, location or eligibility is returned.
- Every snapshot write is audited; reads change no data.

## 7. Response contract

Every forecast returns:

- `forecastType`, facility or scope, `horizonDays`, `generatedAt`.
- `modelVersion` (`pulse-forecast-v1`) and `algorithm` (`damped-recent-moving-average-v1`).
- `dataStatus` (`SUFFICIENT`, `INSUFFICIENT_DATA`, `MISSING_INVENTORY_DATA`) and `sufficient`.
- `observedDays`, `requiredHistoryDays`.
- `confidence` (0–0.9), `confidenceLevel` (`NONE`/`LOW`/`MODERATE`/`HIGH`) and its breakdown.
- `history` and `forecast` as separate point arrays.
- `signals` (what influenced the forecast) and `limitations` (fixed data-limitation text).
- `advisoryOnly: true`, `automaticAction: 'NONE'`, `humanApprovalRequired: true`,
  `validationStatus: 'UNVALIDATED'`.

## 8. Web console

`Predictive Intelligence` appears for users with `analytics.read`. It shows:

- Overview cards (facilities in scope, forecastable, insufficient data, shortage warnings,
  inventory attention, increasing demand, usable units).
- Shortage warnings and inventory depletion/expiry tables.
- Emergency trend and donor availability cards.
- Facility explorer with forecast type, component and blood group filters.
- History vs forecast charts with a boundary marker and legend.
- Confidence bar with breakdown, signal list, limitations list, and explicit
  insufficient-data and missing-inventory boxes.
- Snapshot history with stale labels and recorded forecast detail.

## 9. Android

`/app/predictive` is reachable from hospital, blood bank and admin home screens. It reuses the
shared design tokens, supports light and dark themes, and shows loading, error, offline and stale
states. It lists only facilities the API already returned for the account. A user without
`analytics.read` sees a permission message, not data.

## 10. PULSE AI

Three read-only tools, each gated on `analytics.read` and always labelled unvalidated:

- `get_predictive_overview`
- `get_blood_demand_forecast`
- `get_inventory_forecast`

The Network & Predictive Intelligence Agent (E) owns them. Answers state confidence, data status,
insufficient-history limits and the advisory-only rule. There is no write, reserve, purchase,
discard, transfer, donor-selection or priority-change tool. A write-style question
("restock", "auto-reserve", "place an order") returns navigation guidance with the advisory limit.

## 11. Safety guarantees

- No fabricated production statistics.
- No automatic inventory change, reservation, discard, transfer or issue.
- No automatic donor selection and no clinical eligibility decision.
- No diagnosis, treatment or priority change.
- No cross-facility or cross-tenant leakage.
- No donor or patient personal data in explanations.
- All consequential actions stay with authorized humans and the existing audited workflows.

## 12. Testing

DB-free tests run without PostgreSQL:

- `server/tests/analytics.forecast.test.ts` — 12 calculations, boundaries, insufficient data,
  zero demand, missing stock, expiry and emergency/donor logic.
- `server/tests/analytics.api.test.ts` — 18 API tests: auth/RBAC denials, facility isolation,
  missing inventory, snapshots (only `Prediction` + `AuditLog` written), stale and invalid stored
  data, AI tool gating and write-intent blocking.

Regression: the full DB-free suite also runs the assistant, voice and TrustGuard tests.

## 13. Known limits

- The baseline is not trained, not back-tested and not calibrated. No accuracy figure is claimed.
- Blood bank demand uses reservations, not fulfilled issues, because reservations are the recorded
  stock-demand signal available in all seeded paths.
- 28 days is too short for seasonality. No seasonal or ML model is used.
- Live PostgreSQL runtime, browser and Android-device verification remain blocked where those
  services are unavailable (see `PREDICTION_DATA_LIMITATIONS.md`).
