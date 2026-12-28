# Healthcare Command Center (Milestone J)

## Purpose

The Command Center is a permission-protected, aggregate-only operations summary for hospitals, blood banks and platform admins. It combines scoped facility counts, blood inventory totals, SOS request counts, transfer activity, campaign progress, a Predictive Intelligence status block, a TrustGuard summary block and realtime freshness. It contains no patient or donor personal details and has no write route.

Implementation: `server/src/modules/ecosystem/commandCenter.ts`, mounted at `/api/v1/command-center` in `server/src/modules/ecosystem/router.ts`.

## Access model

- Route: `GET /api/v1/command-center/summary?horizonDays=1..30` (strict; default 7).
- Requires authentication and the `analytics.read` permission (403 otherwise).
- Scope is determined from active staff links:
  - Platform admins (role `ADMIN` or permission `requests.read.any`) get `scope: "PLATFORM"` and all facilities.
  - Other users get `scope: "AUTHORIZED_FACILITIES"` and only their active linked hospitals and blood banks. Inactive links are ignored.
- A non-admin with no active facility link is not rejected by a scope guard; the response still runs with empty facility lists, campaign visibility limited to public `PLANNED`/`ACTIVE` campaigns, and `scope: "AUTHORIZED_FACILITIES"`.
- Tenant isolation is deployment-level (`TENANT_ID`). Scope filters use the caller's active hospital and blood-bank IDs.

## Scoped queries

| Section | Admin scope | Non-admin scope |
| --- | --- | --- |
| Hospitals | All hospitals. | Hospitals whose IDs are in the caller's active hospital links. |
| Blood banks | All blood banks. | Blood banks whose IDs are in the caller's active blood-bank links. |
| Inventory units | All units. | Units belonging to the caller's active blood-bank links only. |
| SOS requests | All requests. | Requests for the caller's linked hospitals when any hospital link exists; otherwise requests created by the caller (`requestedById = userId`). |
| Transfers | All transfers. | Transfers where the caller's blood bank is sender or receiver, or where the destination hospital is one of the caller's linked hospitals. |
| Campaigns | All campaigns. | Campaigns organized by the caller's linked hospitals or blood banks, plus all `PLANNED` and `ACTIVE` campaigns for awareness. |

## Response sections

Every response includes:

- `asOf` (ISO timestamp), `scope` (`PLATFORM` or `AUTHORIZED_FACILITIES`);
- `privacyNotice`: `Aggregate operational counts only. No patient or donor personal information is included.`;
- `hospitals`: `total` and `byVerificationStatus` counts;
- `bloodBanks`: `total`, `byVerificationStatus`, and `inventory` with `availableUnits`, `reservedUnits`, `quarantinedUnits`, `nearExpiryUnits` (available units expiring within 7 days of `asOf`) and `lowStockIndicator` (`availableUnits < 5`);
- `sos`: `total`, `openCount` (statuses `SUBMITTED`, `VALIDATED`, `MATCHING`, `DONORS_NOTIFIED`, `DONOR_RESPONDED`, `ESCALATED`), `byStatus` and `byPriority`;
- `networkActivity`: `transfersTotal` and `transfersByStatus`;
- `campaigns`: `total`, `byStatus`, `registeredVolunteers` (registrations with status `REGISTERED` only), `confirmedDonations` (registrations with status `ATTENDED` only) and a wording `note`;
- `predictive`: result of the Predictive Intelligence overview status or `{ available: false, reason }`;
- `trustGuard`: restricted or included TrustGuard advisory summary;
- `realtime`: freshness classification from the realtime hub status;
- `advisoryOnly: true`, `automaticAction: "NONE"`, `requiresHumanApproval: true`.

The payload contains counts, status maps, facility totals and selected metadata only. It never selects or returns patient names, requester details, donor identity, phone numbers, email addresses, notes or clinical text.

## Predictive Intelligence integration

When the caller has `analytics.read` (always true for this route), the service calls the existing `getAnalyticsOverview(client, actor, { horizonDays }, now)` for the same actor and horizon and keeps only the status block:

`available: true`, `validationStatus`, `dataOrigin`, `modelVersion` and `horizonDays`.

If the call fails, the section becomes `{ available: false, reason: "Predictive overview could not be computed for this scope." }`. No numbers are invented. Forecasts remain unvalidated and advisory.

## TrustGuard integration

- If the caller has `flags.review`, the service calls the existing `getTrustGuardSummary(client)` and returns `{ available: true, restricted: false, summary }`.
- Without `flags.review`, the response contains no security counts: `{ available: false, restricted: true, reason: "TrustGuard advisory summary requires flags.review permission." }`.
- If the TrustGuard summary call fails, the section becomes `{ available: false, restricted: false, reason: "TrustGuard summary unavailable." }`.
- TrustGuard remains advisory and human-reviewed. The Command Center cannot resolve flags, ban accounts, reject requests or change inventory.

## Campaign data wording concern

The `campaigns.confirmedDonations` field and the campaign `progress.confirmedDonations` field currently equal the number of registrations whose status a staff member set to `ATTENDED`. This is an attendance confirmation, not proof of an actual blood donation, and no `DonationRecord` is written. The field name is misleading. Documentation keeps the actual API field for compatibility and states its real meaning. A future API version should rename or replace it without silently changing semantics.

## Write boundaries

- The Command Center has one read-only route. It cannot verify facilities, change SOS requests, move stock, approve transfers, resolve TrustGuard flags or modify campaigns.
- It does not create notifications, jobs or audit entries.

## PULSE AI

- `get_command_center_summary` (`analytics.read`, network agent) returns the same aggregate summary for the caller's scope.
- Its reply includes the aggregate-only statement and shows the TrustGuard block as restricted when `flags.review` is absent.
- PULSE AI cannot change operations or enforce security actions.

## Clients

- Web: `src/features/ecosystem/CommandCenterLive.tsx` and `src/features/ecosystem/api.ts`.
- Milestone N adds `src/features/command3d/CommandCenter3DLive.tsx` as a 3D experience around the same summary and related network views; demo data in that folder is separate from live API data.
- Android: `/app/command-center` route and `mobile/src/features/ecosystem/CommandCenterScreen.tsx`.

## Known limitations

- `horizonDays` affects only the Predictive Intelligence status call on this route.
- Campaign progress counts are not donations. See the wording concern above.
- The summary is a point-in-time aggregate; `realtime.status` describes transport freshness, not freshness of every database section.
- `nearExpiryUnits` includes available units with expiry dates at or before `asOf + 7 days`, including already expired units if present.
