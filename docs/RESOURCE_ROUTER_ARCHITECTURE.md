# Resource Router Architecture (Milestone J)

## Purpose

The Resource Router compares a target facility's requested blood component or group with recorded availability at verified blood banks. It returns ranked, explained, advisory options for staff review. It never transfers inventory, reserves blood, dispatches ambulances, creates requests or changes hospital operations. Human approval is mandatory.

Implementation: `server/src/modules/ecosystem/resourceRouter.ts`, with constants in `constants.ts` and facility resolution in `access.ts`. The route is mounted at `/api/v1/resource-router` in `router.ts`.

## Interface and authorization

- The only route is `GET /api/v1/resource-router/recommendations`. There is no POST, PATCH or DELETE route and no write path in the service.
- It requires authentication and the `transfers.manage` permission.
- Query parameters are strict (unknown parameters return 400):
  - `targetHospitalId` (UUID, optional)
  - `targetBloodBankId` (UUID, optional)
  - `bloodGroup` (optional enum)
  - `component` (optional enum)
  - `requiredUnits` (integer 1-500, default 4)
  - `maxResults` (integer 1-20, default 8)
- The target is resolved with the shared facility resolver:
  - non-admin staff are limited to active linked facilities; inactive links give no scope; cross-facility targeting returns 403;
  - with no target, staff resolve their linked blood bank first, then their linked hospital;
  - admins may name a target facility; with no target they get the oldest blood bank, then the oldest hospital;
  - naming both `targetHospitalId` and `targetBloodBankId` returns 400.
- Tenant isolation is deployment-level (`TENANT_ID`).

## Candidate banks and stock rules

- Candidates are all blood banks with `verificationStatus = "VERIFIED"`, regardless of the caller's facility links.
- If the target is itself a blood bank, that bank is excluded. A hospital's linked blood banks are not excluded by the service.
- Units counted for a candidate are `InventoryUnit` rows with `status = "AVAILABLE"` and, when supplied, matching `bloodGroup` and `component.code`. Expired units are not filtered out by the stock query; they are counted in `nearExpiryUnits` (expiry within 7 days of the response time).
- `screenedUnits` counts available matching units with `screeningStatus = "PASSED"`.
- The response does not claim that physical stock or clinical compatibility is confirmed. Each recommendation includes a constraint that authorized staff must confirm physical stock and compatibility.

## Distance, fallback and data freshness

- Distance uses the haversine formula (`haversineDistanceKm`) on facility latitude and longitude. It returns `distanceKm: null` if either facility lacks coordinates or a coordinate is out of range.
- `distanceStatus` is `COMPUTED` when a finite distance is returned and `UNAVAILABLE_MISSING_COORDINATES` otherwise. No address geocoding or guessed distance is used.
- When distance is unavailable, the ranking falls back to location text:
  - same district gets 10 points and a reason `Same district (...); distance unavailable.`;
  - otherwise same state gets 5 points and a reason `Same state (...); distance unavailable.`;
  - otherwise no location score is added.
- Missing coordinates add a data gap to the bank, and the response `missingOrStaleData` list records that target coordinates are missing or one or more candidate banks lack verified coordinates.
- `dataFreshness` uses the newest `updatedAt` among the candidate's available matching units:
  - `FRESH`: updated within 48 hours (`STALE_INVENTORY_HOURS = 48`);
  - `STALE`: older than 48 hours (3 points and a data gap);
  - `MISSING`: no available matching unit with a timestamp.

## Ranking and scoring

Each candidate receives points capped at 100:

| Factor | Points |
| --- | --- |
| Availability | 50 when `availableUnits >= requiredUnits + 2` (safety reserve); 36 when enough for the request but within the safety reserve; 18 for partial availability; 0 when none. |
| Screening | 15 when all available matching units have `screeningStatus = "PASSED"`; 8 when some do; 0 otherwise. |
| Distance | 25 for ≤5 km, 20 for ≤15 km, 14 for ≤40 km, 8 for ≤100 km, 3 for more than 100 km. Only applied when distance is computed. Without distance: same district 10, same state 5. |
| Freshness | 10 when `FRESH`; 3 when `STALE`; 0 when `MISSING`. |

- Sort order: score descending, available units descending, then name ascending.
- Ranks start at 1 for the top bounded result. `maxResults` limits the bounded list.
- Tier rules:
  - `PRIMARY` or `ALTERNATIVE` when the bank covers `requiredUnits` and has score at least 60; rank 1 is `PRIMARY`, later ones are `ALTERNATIVE`;
  - `ALTERNATIVE` when the bank has some units but does not meet that condition;
  - `LIMITED` when it has no available matching units.
- `recommendations` contains the `PRIMARY` item or the rank-1 item. `alternatives` contains the remaining bounded items.
- `gapDetected` is true when every bounded candidate has fewer than `requiredUnits` available units (including the case of no candidates).

Each recommendation contains: `bloodBankId`, `name`, `city`, `district`, `state`, `verificationStatus`, `availableUnits`, `screenedUnits`, `surplusAboveReserve`, `nearExpiryUnits`, `distanceKm` (number or null), `distanceStatus`, `dataFreshness`, `score`, `rank`, `tier`, `reasons`, `dataGaps`, `constraints`, `advisoryOnly: true`, `automaticAction: "NONE"` and `requiresHumanApproval: true`.

## Advisory-only boundary

- The response includes `engineVersion: "rr-advisory-v1"`, `asOf`, `targetFacility`, `query`, `gapDetected`, `recommendations`, `alternatives`, `missingOrStaleData`, `limitations` and the advisory flags.
- The service only reads records. It does not create or change transfers, reservations, inventory units, requests, notifications or dispatch records.
- An actual transfer needs a separate, human-approved action through the existing `POST /api/v1/transfers` workflow. Resource Router never calls it.
- The `limitations` list states that recommendations need human review, distance needs verified coordinates, stock reflects database state only, and no automatic action is taken.

## PULSE AI

- `get_resource_recommendations` requires `transfers.manage` and runs the network agent.
- It accepts optional `bloodGroup`, `component`, `requiredUnits` (1-500, default 4) and `maxResults` (1-10, default 5). It calls the same read-only service for the caller's authorized target facility.
- PULSE AI cannot approve, transfer, reserve, dispatch or change any operational record. The reply states that recommendations are advisory and no automatic action runs.

## Clients

- Web: `src/features/ecosystem/ResourceRouterLive.tsx`, using `/resource-router/recommendations`.
- Android: `/app/resource-router` route and `mobile/src/features/ecosystem/ResourceRouterScreen.tsx`.
- Neither screen submits transfers or reservations.

## Known limitations

- Distances are straight-line haversine estimates, not road distance or travel time.
- Stock counts are recorded database rows. They are not a live physical count, and screening status is shown as a signal only.
- Candidates include every verified bank in the deployment; facility links do not restrict candidate visibility.
- Expired units are not excluded from `availableUnits` by the query; staff must check expiry dates and `constraints`.
- Data freshness uses the newest matching unit timestamp, not a guaranteed bank-wide stock sync time.
