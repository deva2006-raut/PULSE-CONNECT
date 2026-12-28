# Healthcare Digital Twin Architecture (Milestone J)

## Purpose

The Digital Twin shows an authorized facility's recorded state and runs deterministic planning scenarios. It is a planning aid only. Simulated values never represent current hospital or blood-bank conditions.

The implementation lives in `server/src/modules/ecosystem/digitalTwin.ts`, with shared facility scoping in `server/src/modules/ecosystem/access.ts` and constants in `server/src/modules/ecosystem/constants.ts`. Routes are mounted at `/api/v1/digital-twin` in `server/src/modules/ecosystem/router.ts`.

## Data labels and separation

- **Observed baseline:** `baseline.source = "LIVE_DATABASE"` and `baseline.dataLabel = "LIVE_HISTORICAL"`. It is computed from existing database records for a 14-day window.
- **Simulation output:** every summary and daily point carries `dataLabel: "SIMULATED"` (daily points use `label: "SIMULATED"`). Run responses also carry `baselineLabel: "LIVE_HISTORICAL"` to keep baseline and projection separate.
- **Stored modes:** `SimulationDataMode` has `HISTORICAL` and `SYNTHETIC`. A `HISTORICAL` request falls back to `SYNTHETIC` when the baseline has no historical data (`hasHistoricalData = false`). The effective mode is stored.
- **Advisory flags:** responses include `advisoryOnly: true`, `automaticAction: "NONE"` and `requiresHumanApproval: true`.
- `limitations` lists the engine limits on every overview, list, detail, run and compare response.

Web and Android views show baseline and simulated sections separately. No screen presents simulation output as live.

## Authorization and facility scope

- All Digital Twin routes require authentication and the `analytics.read` permission.
- A platform admin is an actor with role `ADMIN` or permission `requests.read.any`.
- Non-admin users are limited to facilities with an active `HospitalStaff` or `BloodBankStaff` link (`isActive: true`). Inactive links give no scope.
- Staff cannot request a facility outside their active links; the service returns 403. When no facility is named, staff auto-resolve their linked blood bank first, then their linked hospital.
- Admins may name `hospitalId` or `bloodBankId`. Naming both returns 400. If an admin names neither, the service picks the oldest blood bank, then the oldest hospital.
- Simulation history and detail use the same scope rules. Detail access failure returns 403. Compare hides another scope's simulation behind 404.
- Tenant isolation is deployment-level (`TENANT_ID`), as in prior milestones.

## Endpoints

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/api/v1/digital-twin/overview` | `analytics.read` | Strict query: optional `facilityKind` (`HOSPITAL` or `BLOOD_BANK`), `hospitalId` (UUID), `bloodBankId` (UUID). Returns facility identity, baseline, up to 10 recent saved simulations for the resolved facility, engine version, limitations and advisory flags. |
| GET | `/api/v1/digital-twin/simulations` | `analytics.read` | Strict query: optional `facilityKind`, `hospitalId`, `bloodBankId`, `limit` (1-50, default 20). Returns newest-first saved simulations in scope, default no more than 20. |
| POST | `/api/v1/digital-twin/simulations` | `analytics.read` | Runs a simulation. Rate limited to 30 per hour per user outside `NODE_ENV=test`. Returns 201 when saved and 200 when `save` is false. |
| GET | `/api/v1/digital-twin/simulations/:id` | `analytics.read` | Returns one saved simulation with `baselineState`, `simulatedState`, summary and parameters. |
| POST | `/api/v1/digital-twin/simulations/compare` | `analytics.read` | Strict body `{ simulationIds }` with 2-4 IDs. Duplicate IDs are removed; at least two distinct IDs are required. Returns side-by-side saved summaries with `dataLabel: "SIMULATED"`. |

There are no PATCH or DELETE routes for simulations.

### Run simulation body

The body is strict (unknown fields are rejected).

| Field | Rules |
| --- | --- |
| `name` | Required, trimmed, 3-140 characters. |
| `description` | Optional, trimmed, maximum 500 characters. |
| `facilityKind` | Optional, `HOSPITAL` or `BLOOD_BANK`. |
| `hospitalId`, `bloodBankId` | Optional UUIDs. Both together return 400. |
| `dataMode` | `SYNTHETIC` (default) or `HISTORICAL`. |
| `horizonDays` | Integer 1-30, default 7. |
| `demandMultiplier` | Number 0.25-5, default 1.2. Multiplies the effective baseline daily demand. |
| `dailyInflowUnits` | Integer 0-500, default 0. Added to projected stock each day. |
| `expiryShockPercent` | Number 0-80, default 0. Percent of starting stock lost to expiry over the horizon. |
| `syntheticBaseUnits` | Optional integer 0-5000. Used as starting stock only in `SYNTHETIC` mode. |
| `syntheticDailyDemand` | Optional number 0-500. Used as baseline daily demand only in `SYNTHETIC` mode. |
| `component` | Optional component code (`WHOLE_BLOOD`, `PACKED_RBC`, `PLATELETS`, `PLASMA`, `CRYOPRECIPITATE`). Filters baseline queries. |
| `bloodGroup` | Optional blood group enum. Filters baseline queries. |
| `save` | Boolean, default `true`. |

## Baseline calculation

`loadFacilityBaseline()` reads a 14-day window ending at the supplied `now`.

**Blood bank baseline**

- Inventory units are filtered by `bloodBankId`, optional `component` and optional `bloodGroup`.
- Units are grouped by component and blood group. `availableUnits` counts `status = "AVAILABLE"`; units expiring within 7 days are also counted as `nearExpiryUnits`. `reservedUnits` counts `RESERVED`; `quarantinedUnits` counts `QUARANTINED`.
- `baselineDailyDemand` = number of `Reservation` rows for the bank created in the last 14 days divided by 14. Reservation status is not filtered.
- `hasHistoricalData` is true when the bank has tracked units or reservations in the window.

**Hospital baseline**

- Blood requests are filtered by `hospitalId`, optional component and blood group, created in the last 14 days.
- `baselineDailyDemand` = sum of `unitsRequired` for those requests divided by 14.
- `openRequestsCount` counts the hospital's requests in open statuses (`SUBMITTED`, `VALIDATED`, `MATCHING`, `DONORS_NOTIFIED`, `DONOR_RESPONDED`, `ESCALATED`).
- Stock counts come from verified or unverified blood banks linked through `BloodBank.hospitalId = hospital.id`. Hospital inventory, if any, is not part of this baseline. If no bank is linked, all stock counts are zero.
- `hasHistoricalData` is true when the hospital has requests in the window or linked bank stock.

## Deterministic simulation engine

`runDeterministicSimulation()` is a pure arithmetic model. Engine version: `dt-deterministic-v1`.

1. Starting stock = `syntheticBaseUnits` when mode is `SYNTHETIC` and the value is provided; otherwise baseline `availableUnits`.
2. Effective daily demand = `syntheticDailyDemand` when mode is `SYNTHETIC` and the value is provided; otherwise baseline `baselineDailyDemand`. Demand per day = effective demand × `demandMultiplier`.
3. Total expiry loss = starting stock × `expiryShockPercent` / 100. The loss is spread evenly across the horizon.
4. For each day: add `dailyInflowUnits`; remove that day's expiry loss; subtract demand. A negative result becomes shortage units, and stock is held at zero.
5. Track peak shortage, first day stock reaches zero (`daysUntilDepletion`), days at or below the safety reserve of 2 units, and peak utilization.
6. Risk level:
   - `CRITICAL`: any shortage, or depletion within 2 days.
   - `HIGH`: depletion within 5 days, or days below the safety reserve at least half the horizon.
   - `MODERATE`: any day below the safety reserve, or peak utilization at least 75%.
   - `LOW`: otherwise.

The daily series carries `day`, `date`, `projectedDemand`, `projectedInflow`, `projectedExpiryLoss`, `projectedStock`, `shortageUnits`, `utilizationPercent` and `label: "SIMULATED"`. The summary carries `startingUnits`, `endingUnits`, `totalDemandUnits`, `totalInflowUnits`, `totalExpiryLossUnits`, `peakShortageUnits`, `daysUntilDepletion`, `daysBelowSafetyReserve`, `riskLevel`, `utilizationPeakPercent` and `dataLabel: "SIMULATED"`.

## Storage, audit and write boundaries

Additive migration `server/prisma/migrations/20261228120000_add_milestone_j_ecosystem/migration.sql` adds:

- enum `SimulationDataMode` (`HISTORICAL`, `SYNTHETIC`);
- table `DigitalTwinSimulation` with `id`, `name`, `description`, `facilityKind`, nullable `hospitalId`/`bloodBankId`, `createdById`, `dataMode`, `horizonDays`, `parameters` (JSON), `baselineState` (JSON), `simulatedState` (JSON), `summary` (JSON) and `createdAt`;
- indexes on facility/creation time and creator/creation time;
- foreign keys to `User` (restrict), `Hospital` (set null) and `BloodBank` (set null).

The migration also adds campaign registration consent columns described in [`COMMUNITY_CAMPAIGNS.md`](COMMUNITY_CAMPAIGNS.md).

When `save` is true, the service writes two records only:

1. one `DigitalTwinSimulation` row (`baselineState` holds the baseline snapshot, `simulatedState` holds `{ daily }`, `summary` holds the summary);
2. one `AuditLog` row with action `digital_twin.simulation.created`, entity `DigitalTwinSimulation`, and metadata `facilityKind`, `facilityId`, `dataMode`, `horizonDays`.

When `save` is false, nothing is written. Simulations never write inventory units, blood requests, reservations, transfers, donors, notifications, campaigns or clinical records. There is no automatic clinical or operational action.

## PULSE AI

- `get_digital_twin_summary` (`analytics.read`, network agent) returns the authorized overview (baseline plus recent saved simulations).
- It is read-only. PULSE AI cannot run simulations, save simulations or change live records.
- Its rendered reply labels recent saved scenarios as `SIMULATED` and states that they never represent live hospital conditions.

## Clients

- Web: `src/features/ecosystem/DigitalTwinLive.tsx`, with API helpers in `src/features/ecosystem/api.ts`.
- Android: `/app/digital-twin` route in `mobile/src/app/app/digital-twin.tsx`, screen in `mobile/src/features/ecosystem/DigitalTwinScreen.tsx`.
- Milestone N adds a separate 3D Healthcare Command Center experience; it does not change Digital Twin write boundaries.

## Known limitations

- The engine is deterministic arithmetic, not a validated clinical or operational forecast.
- Baseline demand uses recorded requests or reservations, not observed blood use or true patient demand.
- Hospital stock comes only from linked blood-bank records.
- Baseline filters by component and blood group apply to stock counts only for blood banks; hospital stock counts are not filtered by component or blood group.
- There is no edit, delete, schedule or scenario-sharing feature.
- Live PostgreSQL, browser and Android runtime checks remain environment-dependent; DB-free unit and HTTP tests use synthetic fakes.
