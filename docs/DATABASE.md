# PULSE CONNECT — Database Design

Engine: PostgreSQL 17. ORM: Prisma 7. Schema file: `server/prisma/schema.prisma`.
IDs are time-ordered UUIDv7 (`uuid(7)`). Times are UTC `timestamptz`.

## 1. Model groups

| Group | Models |
| --- | --- |
| Identity and access | `User`, `Role`, `Permission`, `RolePermission`, `UserRole`, `RefreshToken`, `OtpCode`, `VerificationRecord` |
| Donors and patients | `Donor`, `ConsentRecord`, `Patient` |
| Care organisations | `Hospital`, `HospitalStaff`, `BloodBank`, `BloodBankStaff` |
| Requests and SOS | `BloodRequest`, `RequestTimelineEntry`, `DonorMatch`, `DonorResponse`, `Notification`, `PushDevice` |
| Inventory and transfer | `BloodComponent`, `InventoryUnit`, `Reservation`, `Transfer`, `TransferItem` |
| Trust and audit | `TrustFlag`, `AuditLog` |
| Donations and campaigns | `DonationRecord`, `DonationCampaign`, `CampaignRegistration` |
| Analytics | `Prediction` |

Total: 32 models, 29 enums.

## 2. Relationship overview

```
User 1─* UserRole *─1 Role 1─* RolePermission *─1 Permission
User 1─* RefreshToken / OtpCode / PushDevice / Notification
User 1─0..1 Donor 1─* ConsentRecord
                   1─* DonorMatch *─1 BloodRequest
                   1─* DonorResponse
                   1─* DonationRecord
                   1─* CampaignRegistration *─1 DonationCampaign
User 1─0..1 Patient 1─* BloodRequest
User 1─* HospitalStaff *─1 Hospital 1─* BloodRequest
User 1─* BloodBankStaff *─1 BloodBank 1─* InventoryUnit *─1 BloodComponent
Hospital 0..1─* BloodBank
BloodBank 1─* Reservation *─0..1 BloodRequest
BloodBank 1─* Transfer (from) ─* TransferItem *─1 InventoryUnit
BloodBank 0..1─* Transfer (to)
Hospital 0..1─* Transfer (receiving)
BloodRequest 1─* RequestTimelineEntry
BloodRequest 1─* DonorMatch 1─0..1 DonorResponse
BloodRequest 1─* TrustFlag
BloodRequest 1─* Notification
BloodRequest 0..* BloodRequest (duplicateOf self-relation)
AuditLog *─0..1 User (actor)
Prediction *─0..1 BloodComponent
```

## 3. Important constraints and indexes

- Unique: `User.email`, `User.phone`, `BloodRequest.code`, `BloodRequest.idempotencyKey`,
  `DonorMatch(requestId, donorId)`, `DonorResponse.matchId`, `InventoryUnit.unitCode`,
  `TransferItem.inventoryUnitId`, `Hospital.registrationNumber`,
  `BloodBank.licenseNumber`, `Notification.dedupeKey`, `CampaignRegistration(campaignId, donorId)`.
- Indexed for the hot paths:
  - donor lookup: `Donor(bloodGroup, availability, verificationStatus)`, `Donor(geohash)`, `Donor(state, district)`
  - request queue: `BloodRequest(status, priority, createdAt)`, `BloodRequest(bloodGroup, component, status)`, `BloodRequest(state, district, status)`
  - expiry sweeps: `InventoryUnit(expiryDate, status)`, `Reservation(status, expiresAt)`
  - notification retries: `Notification(status, nextAttemptAt)`
  - audit queries: `AuditLog(entityType, entityId, createdAt)`
- Deletes: reference data uses `Restrict` (cannot delete a blood bank that has inventory).
  User-owned data uses `Cascade`. Optional historical links use `SetNull`.
- Polymorphic references (`VerificationRecord.subjectId`, `InventoryUnit.reservedForRequestId`)
  are not foreign keys. Services validate them in one transaction.

## 4. Geospatial strategy

Phase 1 uses stored `approxLatitude`/`approxLongitude` (5 decimals, about 1.1 m resolution,
rounded to 3 decimals before sharing) plus a `geohash` prefix for candidate filtering.
Distance is computed with the haversine formula in code for Phase 4. If scaling requires
it, add PostGIS `geography(Point,4326)` in a later migration without changing the API.

## 5. Sensitive data at rest

App-level AES-256-GCM (`FIELD_ENCRYPTION_KEY`, 32 bytes) for:

- `Patient.emergencyContactEncrypted`
- `BloodRequest.contactPhoneEncrypted`
- `Donor.addressEncrypted`
- `Hospital.addressEncrypted`, `BloodBank.addressEncrypted`
- `VerificationRecord.documentRefEncrypted`

IP addresses are never stored raw; only a keyed hash (`ipHash`).

## 6. Transaction rules

| Operation | Transaction contents |
| --- | --- |
| Create SOS request | insert `BloodRequest` + `RequestTimelineEntry` + dedupe check + `AuditLog` |
| Notify donors | update `DonorMatch.status` + insert `Notification` rows + timeline, in batches |
| Donor response | lock match row (`SELECT ... FOR UPDATE` via Prisma `$transaction`), update match, insert `DonorResponse` + timeline + notification to requester |
| Reserve unit (Phase 5) | conditional update `InventoryUnit` (`status = AVAILABLE`, screening cleared, unexpired) → `RESERVED`, insert `Reservation` (`ACTIVE`), append audit, all in one transaction |
| Release / fulfil reservation | conditional update `Reservation` (`ACTIVE → RELEASED/FULFILLED`) + unit (`RESERVED → AVAILABLE/ISSUED`), append audit |
| Expiry sweep | conditional updates of overdue units → `EXPIRED` and active reservations → `EXPIRED`, append `INVENTORY_EXPIRED` audit rows |
| Approve / dispatch / receive transfer | conditional transfer transition + conditional unit transition (`AVAILABLE → RESERVED`, `RESERVED → IN_TRANSIT`, `IN_TRANSIT → TRANSFERRED`), set `receivedAt` on items at receipt, append audit |

All multi-row writes use `prisma.$transaction` with the default serializable-safe
row locking pattern. Retries are idempotent through unique keys.

## 7. Migrations, seed and tests (Phase 2)

### Migrations

- Location: `server/prisma/migrations/`. First migration: `20261221154920_init`.
  It creates all 32 tables, 29 enums, indexes, foreign keys and constraints.
- Phase 5 migration: `20261222142924_add_inventory_quarantined_status`. It is additive and
  contains one statement: `ALTER TYPE "InventoryStatus" ADD VALUE 'QUARANTINED';`.
  No table, column or index changes. Applied before using the new inventory states.
  After pulling or applying it, run `npm run prisma:generate` so the generated client
  includes the new enum value.
- Apply on a new database: `npm run prisma:migrate:deploy` in `server/`.
- Create a new migration after a schema change: `npm run prisma:migrate`.
- Check status: `npm run prisma:migrate:status`.
- Check drift: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`.
- Never edit an applied migration. Never run `prisma migrate reset` on the development
  schema `public`: it drops all data in that schema. Local dev credentials live in
  `docker-compose.yml` and `.env` (both for local use only).
- Rollback check: apply reset on the test schema only:
  `DATABASE_URL='postgresql://pulse:pulse_dev_password@localhost:5432/pulse_connect?schema=pulse_connect_test' npx prisma migrate reset --force`.
  The test schema is separate from development data.
- Prisma 7 uses the `@prisma/adapter-pg` driver adapter. `createPrismaClient` in
  `server/src/lib/prisma.ts` also sets the PostgreSQL `search_path` for the schema
  in `DATABASE_URL`, so raw SQL and the generated client use the same schema.

### Seed

- Logic: `server/src/db/seed.ts`. CLI: `prisma/seed.ts`. Run: `npm run db:seed`.
- Idempotent: every record uses a fixed UUID and an upsert.
- Reference data (always): 20 permissions, 7 roles, 52 role-permission links,
  5 blood components. Roles: `DONOR`, `PATIENT`, `HOSPITAL_STAFF`, `HOSPITAL_ADMIN`,
  `BLOOD_BANK_STAFF`, `BLOOD_BANK_ADMIN`, `ADMIN` (Super Admin).
- Demo data (only when `APP_MODE=demo`): 4 users, 2 donors, 1 patient, 1 hospital,
  1 blood bank, 1 request (`DEMO-REQ-0001`), 1 donor match, 2 audit rows.
  All demo emails use `@demo.pulse-connect.example`. All demo names start with
  `[DEMO]`. Demo users have no password. Create the first Super Admin with
  `npm run auth:create-admin` (environment variables `ADMIN_EMAIL`, `ADMIN_PASSWORD`).
- Phase 3 needs no schema migration. It uses the existing `User` (password hash, lock
  fields, status), `RefreshToken` (hash only, family, revocation, rotation link),
  `UserRole`, `Role`, `Permission`, `RolePermission` and `AuditLog` tables.
- Phase 4 also needs no schema migration. It uses existing `BloodRequest`, `RequestTimelineEntry`,
  `DonorMatch`, `DonorResponse`, `Notification`, `TrustFlag`, `ConsentRecord`, `Donor`, `Hospital`,
  `HospitalStaff` and `AuditLog` tables, plus three new seeded permissions
  (`matches.respond`, `requests.verify`, `requests.coordinate`). API lifecycle names map onto the
  existing `RequestStatus` enum (see `docs/API.md`); the database `ESCALATED` status is shown as API
  `MATCHING` with `escalated: true`. `BloodRequest.idempotencyKey` stores the caller's
  `Idempotency-Key`; `BloodRequest.contactPhoneEncrypted` stores AES-256-GCM ciphertext
  (`v1:iv:tag:cipher`).
- Demo seed adds `LOCATION_SHARING` consent records for the two synthetic demo donors so the
  matching filters can find them. All demo rows keep fixed UUIDs and upserts.
- Phase 5 also needs no seed changes. It uses the existing `Hospital`, `BloodBank`,
  `HospitalStaff`, `BloodBankStaff`, `VerificationRecord`, `BloodComponent`,
  `InventoryUnit`, `Reservation`, `Transfer`, `TransferItem`, `AuditLog` and
  `Request` tables with the existing 20 permissions, 7 roles and 52 links. Demo seed
  counts stay unchanged (4 users, 1 request `DEMO-REQ-0001`, 1 hospital, 1 blood bank,
  2 donors, 4 consent records). `InventoryStatus` gains `QUARANTINED`; effective
  `EXPIRED` is computed from `expiryDate` and written by the lazy expiry sweep.
- Phase 6 also needs no schema migration. Donor self-service reads and writes the existing `Donor`, `ConsentRecord`, `DonationRecord`, `BloodBank`, `Hospital`, `BloodComponent` and `AuditLog` tables. Consent changes add or close `ConsentRecord` rows; revoking a matching consent updates `Donor.availability` to `UNAVAILABLE`. The digital donor card is computed from the donor row and completed `DonationRecord` rows; no card table is added. Seed counts stay unchanged.
- `APP_MODE=production` seeds reference data only and skips demo data.
- Do not put real patient or donor data in seed files or tests.

### Integration tests

- Tests use their own schema, `pulse_connect_test` by default. Set `TEST_DATABASE_URL`
  to override. The helper refuses to run on a missing or `public` schema.
- Each test run resets only the test schema, then applies migrations.
- `npm test` runs unit tests (`tests/health.test.ts`, `tests/auth.unit.test.ts`,
  `tests/requests.unit.test.ts`, `tests/inventory.unit.test.ts`) and integration tests
  (`tests/integration/database.test.ts`, `tests/integration/auth.test.ts`,
  `tests/integration/sos.test.ts`, `tests/integration/facilities.test.ts`,
  `tests/integration/inventory.test.ts`, `tests/integration/transfers.test.ts`,
  `tests/integration/donors.test.ts`).
  Shared test factories live in `tests/helpers/factories.ts`. Test files run one at a
  time because they share one test schema.
- CI runs a PostgreSQL 17 service container with the same setup.

## 8. Reference data (seeded in Phase 2, not production records)

- `Role`: DONOR, PATIENT, HOSPITAL_STAFF, HOSPITAL_ADMIN, BLOOD_BANK_STAFF,
  BLOOD_BANK_ADMIN, ADMIN (Super Admin).
- `Permission`: resource.action codes such as `users.manage`, `requests.create`,
  `requests.read`, `requests.read.any`, `requests.cancel.own`, `requests.verify`,
  `requests.coordinate`, `matches.respond`, `donors.manage.self`, `hospital_staff.manage`,
  `bloodbank_staff.manage`, `inventory.manage`, `transfers.manage`, `audit.read`.
  Seeded totals: 20 permissions, 7 roles, 52 role-permission links.
- Phase 4 request lifecycle data lives in `BloodRequest`, `RequestTimelineEntry`, `DonorMatch`,
  `DonorResponse`, `Notification` (status `QUEUED`, channel `IN_APP` only) and `TrustFlag`
  (`DUPLICATE_REQUEST`). `DonorMatch` unique `(requestId, donorId)` and `DonorResponse.matchId`
  unique enforce idempotent donor responses.
- `BloodComponent`: WHOLE_BLOOD (35 days), PACKED_RBC (42), PLATELETS (5), PLASMA (365),
  CRYOPRECIPITATE (365). Shelf life values are configurable reference values and must be
  confirmed against local blood-bank SOPs before production use.
- Demo data (synthetic donors, hospitals, requests) only when `APP_MODE=demo`.
