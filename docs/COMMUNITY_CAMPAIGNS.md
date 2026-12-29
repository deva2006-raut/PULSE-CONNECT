# Community Donation Campaigns (Milestone J)

## Purpose

Community campaigns let hospitals and blood banks publish donation awareness events and let signed-in users with a donor profile register as volunteers with explicit consent. Campaign progress reports volunteer registrations and staff-set attendance states. It never creates a donation record, and attendance must not be described as proof of a confirmed blood donation.

Implementation: `server/src/modules/ecosystem/campaigns.ts`, routes in `server/src/modules/ecosystem/router.ts`, schemas in `server/src/modules/ecosystem/schemas.ts`, constants in `server/src/modules/ecosystem/constants.ts`. Routes are mounted at `/api/v1/campaigns`.

## Data model

Existing campaign tables are extended by additive migration `server/prisma/migrations/20261228120000_add_milestone_j_ecosystem/migration.sql`:

- `DonationCampaign`: existing table. Organizer is either `organizerHospitalId` or `organizerBloodBankId` (mutually exclusive), with `createdById`, title, description, state, district, city, venue, `startsAt`, `endsAt`, `targetUnits`, status (`PLANNED`, `ACTIVE`, `COMPLETED`, `CANCELLED`) and timestamps.
- `CampaignRegistration`: existing table, unique on `(campaignId, donorId)`. Added columns:
  - `consentGranted` (boolean, not null, default false);
  - `consentVersion` (varchar 40, nullable);
  - `consentGrantedAt` (timestamp, nullable);
  - `cancelledAt` (timestamp, nullable);
  - `notes` (varchar 300, nullable).
  Status remains `REGISTERED`, `ATTENDED`, `CANCELLED` or `NO_SHOW`. Default status is `REGISTERED`.
- `Donor` remains the volunteer profile. Without a donor profile, registration returns 400.
- `DonationRecord` is never written by campaign routes. No attendance status creates or implies a donation record.
- `AuditLog` is reused with `entityType = "DonationCampaign"` and `entityId = campaign id`.

The same migration creates `SimulationDataMode` and `DigitalTwinSimulation` for Digital Twin. It has no destructive changes.

## Endpoints and permissions

| Method and path | Access | Behavior |
| --- | --- | --- |
| `GET /api/v1/campaigns` | Any authenticated user | Strict query: optional `state`, `district`, `status`, `limit` (1-50, default 25). Returns campaigns ordered by `startsAt` ascending then newest, with aggregate progress and a notice. |
| `GET /api/v1/campaigns/:id` | Any authenticated user | Returns campaign detail, aggregate progress, `canManage`, caller's own `myRegistration`, manager-only anonymous `registrations`, and manager-only `auditHistory`. Unknown ID returns 404. |
| `POST /api/v1/campaigns` | `donations.manage` | Creates a `PLANNED` campaign. Rate limited to 10 per hour per user outside `NODE_ENV=test`. Placement rules below. Audit action `campaign.created`. |
| `PATCH /api/v1/campaigns/:id/status` | `donations.manage` | Changes status using the allowed transition table. Unknown ID 404; not an organizer manager 403; invalid transition 409. Audit action `campaign.status_updated`. |
| `POST /api/v1/campaigns/:id/register` | Any authenticated user with a donor profile | Requires strict body `{ consentGranted: true, consentVersion?, notes? }`. Campaign must be `PLANNED` or `ACTIVE` (409 otherwise). Creates or reactivates a registration with fresh consent. Audit action `campaign.registration.created`. |
| `DELETE /api/v1/campaigns/:id/register` | Any authenticated user with a donor profile | Withdraws the caller's existing registration by setting status `CANCELLED` and `cancelledAt`. Missing registration returns 404. Audit action `campaign.registration.withdrawn`. |
| `PATCH /api/v1/campaigns/:id/registrations/:registrationId` | `donations.manage` | Organizer manager only. Sets `ATTENDED`, `CANCELLED` or `NO_SHOW`, with optional notes. Cannot confirm `ATTENDED` on a `CANCELLED` campaign (409). Audit action `campaign.registration.status_updated`. |

### Campaign creation rules

Strict body fields: `title` (trimmed 4-140), optional `description` (max 2000), optional `organizerHospitalId` or `organizerBloodBankId` (not both; both returns 400), `state`, `district`, `city`, `venue`, `startsAt` and `endsAt` (ISO date-time, `endsAt` must be after `startsAt`), `targetUnits` (integer 1-10000).

- Named organizer IDs must exist (404 otherwise).
- A platform admin may name any existing organizer, or no organizer.
- A non-admin must hold `donations.manage` and may only name an organizer with an active staff link to it (403 otherwise). If no organizer is named, the service uses the caller's linked blood bank first, then linked hospital. With no active link, creation returns 403.
- The service does not require the organizer to have `verificationStatus = "VERIFIED"`; any existing linked hospital or blood bank is accepted.

### Campaign status transitions

`CAMPAIGN_STATUS_TRANSITIONS`:

- `PLANNED` → `ACTIVE` or `CANCELLED`;
- `ACTIVE` → `COMPLETED` or `CANCELLED`;
- `COMPLETED` → none;
- `CANCELLED` → none.

Other transitions return 409. `reason` is optional in the request and is stored in audit metadata, not in the campaign row.

### Who can manage a campaign

`canManageCampaign` returns true for:

- a platform admin (role `ADMIN` or permission `requests.read.any`); or
- a user with `donations.manage` and an active staff link to the campaign's organizer hospital or blood bank.

The campaign creator flag is not used for authorization. A creator without `donations.manage` or an active organizer link cannot manage the campaign.

### Registration and withdrawal details

- `POST /:id/register` requires `consentGranted` to be the literal boolean `true`. `consentVersion` defaults to `campaign-participation-v1` and is limited to 40 characters. `notes` is limited to 300 characters. Unknown fields return 400.
- The campaign must be `PLANNED` or `ACTIVE`. Closed campaigns return 409.
- The caller must have a `Donor` row (400 otherwise).
- If a registration already exists for `(campaign, donor)`, the service updates it to `REGISTERED`, sets `consentGranted = true`, stores the consent version, sets `consentGrantedAt` to the server clock, clears `cancelledAt`, and replaces `notes` with the submitted value (or null). This also reactivates a `CANCELLED`, `ATTENDED` or `NO_SHOW` row. There is no duplicate-registration 409.
- `DELETE /:id/register` finds the caller's donor profile and registration (404 otherwise) and sets `CANCELLED` with `cancelledAt`. It does not check campaign status and does not clear consent fields.
- `PATCH /:id/registrations/:registrationId` checks manager rights first (403), then that the registration belongs to the campaign (404). A `CANCELLED` campaign blocks only `ATTENDED` (409). The route does not block updates to a registration already in a terminal status. On `CANCELLED`, `cancelledAt` is set to the server clock. Notes are updated only when the field is provided.
- Returned registration data depends on the route: registration creation returns `id`, `status`, `consentGranted`, `consentVersion`, `consentGrantedAt` and `createdAt`; withdrawal returns `id`, `status` and `cancelledAt`; status update returns `id`, `status` and `updatedAt`.

## Progress semantics and wording concern

Campaign list and detail `progress` contains:

- `registeredCount`: registrations with status `REGISTERED` only;
- `attendedCount`: registrations with status `ATTENDED` only;
- `cancelledCount`: registrations with status `CANCELLED` only;
- `confirmedDonations`: currently equal to `attendedCount`;
- `targetUnits`: the organizer's planning goal, never a collected amount.

`NO_SHOW` is not counted in these fields. `registeredCount` does not include `ATTENDED`.

**Semantic concern:** the existing API field `confirmedDonations` counts staff-set `ATTENDED` registrations. Attendance is not proof that a person donated blood, and no `DonationRecord` is created. The list `notice` says "Confirmed counts reflect only staff-verified ATTENDED registrations. Target units are planning goals, not completed donations.", and the Command Center note says "Confirmed donations count only staff-verified ATTENDED registrations." These notes still leave the field name misleading. This documentation keeps the field unchanged for API compatibility and does not silently rename it. A future API version should replace it with an attendance-named field or join verified `DonationRecord` data.

## Consent and privacy

- Registration stores `consentGranted`, `consentVersion` and `consentGrantedAt` from the server clock. Re-registering records a fresh consent timestamp.
- List responses return no donor identity or contact data.
- Detail `myRegistration` returns only the caller's own registration: `id`, `status`, `consentGranted`, `consentVersion`, `consentGrantedAt`, `cancelledAt` and `createdAt`.
- Manager `registrations` returns only `id`, an anonymous `volunteerLabel` (`Volunteer #N`), `bloodGroup`, `status`, `consentGranted`, `consentVersion` and `createdAt`. It does not return name, phone, address, donor ID or notes.
- Campaign lists and details are readable by signed-in users, including patients and donors, for awareness.

## Audit history

Manager detail returns `auditHistory`: the latest 25 `AuditLog` rows with `entityType = "DonationCampaign"` and `entityId = campaign id`, newest first, with `id`, `action`, `actorRole`, `metadata` and `createdAt`. Non-managers receive an empty array.

Actual action names are lowercase dotted keys:

- `campaign.created` — metadata includes organizer IDs, target units and initial status;
- `campaign.status_updated` — metadata includes `from`, `to`, `reason`;
- `campaign.registration.created` — metadata includes `registrationId`, `consentVersion`, `consentGranted`;
- `campaign.registration.withdrawn` — metadata includes `registrationId`;
- `campaign.registration.status_updated` — metadata includes `registrationId`, `from`, `to`.

Audit metadata is written directly from these service-defined fields. There is no output key allowlist on `auditHistory` in this implementation. Managers can see metadata written by other campaign actions. No donor name, phone, address or clinical text is placed in campaign audit metadata.

## Write boundaries and PULSE AI

- Campaign routes write only `DonationCampaign`, `CampaignRegistration` and `AuditLog`.
- They never create or update `DonationRecord`, `BloodRequest`, `InventoryUnit`, `Reservation`, `Transfer` or notifications.
- PULSE AI tool name is `get_community_campaigns` (general agent, no extra permission required). It accepts optional `state`, `district`, `status` and `limit` (1-20, default 10) and returns aggregate listings only.
- PULSE AI cannot create campaigns, register or withdraw volunteers, change status, confirm attendance or record donations.

## Clients

- Web: `src/features/ecosystem/CampaignsLive.tsx` and `src/features/ecosystem/api.ts`.
- Android: `/app/campaigns` route and `mobile/src/features/ecosystem/CampaignsScreen.tsx`.
- UI progress text must keep attendance separate from blood donation, even where the API field is named `confirmedDonations`.

## Known limitations

- No awareness-content moderation, campaign analytics endpoint, care-journey timeline or notification preference workflow is part of the campaign module.
- No donation collection or `DonationRecord` linkage exists.
- `consentVersion` is recorded but there is no server-side registry of consent text versions.
- Re-registration overwrites `notes` with the new value or null.
- Live PostgreSQL, browser and Android runtime checks remain environment-dependent; DB-free tests use synthetic fakes.
