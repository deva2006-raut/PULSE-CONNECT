# PULSE CONNECT — Prediction Data Limitations (Milestone G)

This file states what the Predictive Intelligence Engine **can** and **cannot** say. It is written
so that no forecast is read as a guarantee.

## 1. Validation status

- Every forecast is `UNVALIDATED`. There is no back-test, no accuracy score, no precision, recall
  or calibration figure, and no production outcome comparison.
- The minimum-history rule (14 complete days) is a **data-sufficiency** check, not a validation.
- Model version `pulse-forecast-v1` identifies the rules in `FORECASTING_METHODS.md` so a result
  can be audited and reproduced. A version change does not imply an accuracy improvement.

## 2. Data audit findings

Before choosing the method, the existing database models were reviewed:

| Model | What exists | Limit for forecasting |
| --- | --- | --- |
| `BloodRequest` | Created timestamp, units required/fulfilled, component, blood group, type, priority, status | Sparse in short windows; cancelled and duplicate-suspect rows must be excluded; no long production history. |
| `Reservation` | Created, fulfilled and status timestamps, linked unit | Demand proxy only. Fulfilled reservations are the closest recorded usage signal. |
| `InventoryUnit` | Component, blood group, status, screening status, expiry date | Current state only; no historical stock snapshots. Missing rows mean missing stock data. |
| `DonorResponse` / `DonationRecord` | Response type, timestamp; completed donation units | Aggregate only; small counts in 28 days; no donor-level prediction allowed. |
| `Prediction` | Existing scope, horizon, units, risk, confidence, model version, features JSON | Reused for advisory snapshots; no schema change. |

No historical record is invented, back-filled or simulated to make a series look complete.

## 3. Known gaps in the data

- **Short history.** Most facilities have well under a year of records. 28 days is too short for
  weekly seasonality or holiday effects, so no seasonal or ML model is used.
- **Sparse events.** A small number of requests in 14 days gives low confidence by design.
- **No historical stock levels.** Depletion uses current usable stock plus recent fulfilled usage,
  not historical stock snapshots. Stock changes from transfers or new donations are not predicted.
- **Blood bank demand is reservation-based.** Reservations are the recorded demand signal; they
  may not equal true clinical demand.
- **Expiry buckets** count only usable, screening-cleared, unexpired units. Quarantined and reserved
  units are reported separately and not treated as usable.
- **Donor responses** are aggregate counts. A small network sample can make the acceptance rate
  noisy; the supply-gap rule needs at least 8 responses for a rate signal.
- **Facility creation date** is the only proxy for available history. A facility imported with old
  data but a new record can show `INSUFFICIENT_DATA`.
- **Snapshot age.** A stored forecast older than 24 hours is marked stale and is not current guidance.

## 4. Explicit non-claims

The engine never claims or implies:

- that blood is or will be available;
- that a forecast is accurate, validated or production-calibrated;
- that a specific donor will respond or is eligible;
- a diagnosis, treatment, triage category or emergency classification;
- that a shortage will occur, only that a statistical signal exists.

## 5. Safe handling of missing or invalid data

- Observed days < 14 → `INSUFFICIENT_DATA`, empty forecast, `predictedUnits: null`,
  `confidenceLevel: NONE`.
- No inventory rows → `MISSING_INVENTORY_DATA`. No stock figure is shown as zero.
- No demand events with sufficient history → `zeroDemand: true`, forecast 0, confidence capped at
  0.5, no demand-driven shortage signal.
- Stored snapshot fails validation (wrong model version, bad range, malformed features) →
  `422 VALIDATION_ERROR`; invalid history rows are skipped and counted.
- Stored snapshot outside the caller facility/tenant scope → `404 NOT_FOUND`.

## 6. Privacy and scope limits

- Forecasts only cover facilities the caller may already read: linked facilities for staff, the
  network for Super Admin.
- Hospital users never receive blood bank stock. Donor data is aggregate only with no identifiers,
  contact details, location or clinical eligibility.
- No patient or donor personal data is placed in `signals`, explanations or snapshot features.
- Cross-facility and cross-tenant requests are refused before any data is read.

## 7. Advisory boundary

Every recommendation is advisory. The engine never purchases, reserves, discards, issues, transfers
or adjusts stock, never selects a donor, never changes request priority and never enforces a
penalty. A qualified human approves and performs every consequential action through the existing
audited workflows.

## 8. Environment limits at delivery

The Milestone G work was verified without PostgreSQL, Docker, a browser runtime or an Android
device. The DB-free unit and API suites, server typecheck/build, web build/lint, mobile typecheck,
Expo Doctor and Android export were run. Live database migration status, browser rendering and
on-device checks remain to be run where those services are available.
