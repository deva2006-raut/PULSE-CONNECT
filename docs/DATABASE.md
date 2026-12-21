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
| Reserve unit | lock `InventoryUnit`, check status `AVAILABLE`, insert `Reservation`, set unit `RESERVED` |
| Dispatch transfer | set unit `IN_TRANSIT`, transfer `DISPATCHED`, append audit |
| Receive transfer | set unit `TRANSFERRED` or `AVAILABLE` at receiving bank, transfer `RECEIVED`, append audit |

All multi-row writes use `prisma.$transaction` with the default serializable-safe
row locking pattern. Retries are idempotent through unique keys.

## 7. Reference data (seeded in Phase 2, not production records)

- `Role`: DONOR, PATIENT, HOSPITAL_STAFF, BLOOD_BANK_STAFF, ADMIN.
- `Permission`: resource.action codes such as `sos:create`, `sos:moderate`, `donor:read_own`,
  `hospital:verify`, `inventory:manage`, `transfer:approve`, `admin:audit`.
- `BloodComponent`: WHOLE_BLOOD (35 days), PACKED_RBC (42), PLATELETS (5), PLASMA (365),
  CRYOPRECIPITATE (365). Shelf life values are configurable reference values and must be
  confirmed against local blood-bank SOPs before production use.
- Demo data (synthetic donors, hospitals, requests) only when `APP_MODE=demo`.
