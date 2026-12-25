# PULSE CONNECT — Forecasting Methods (Milestone G)

Model version: `pulse-forecast-v1`
Algorithm id: `damped-recent-moving-average-v1`
Status: deterministic, statistical, **unvalidated**.

## 1. Why this method

The data audit found, in the existing schema:

- Daily demand rows exist but are sparse and short (demo/seed history, no production years).
- Many facilities have fewer than 14 complete days of history.
- Some blood banks have no inventory rows at all.
- No approved external AI provider, and no training pipeline.

So the engine uses a transparent, reproducible statistical baseline. It needs no training, no
network call and no paid service. Time-series and ML methods are **not** used because the
available history is too short to fit or validate them. Nothing is tuned on fabricated data.

## 2. Shared preparation

1. Take the 28 complete UTC days before today (`historyWindow`).
2. Build a dense daily series; days with no rows are explicit zeroes (`buildDailySeries`).
3. Count observed facility days from `Hospital.createdAt` / `BloodBank.createdAt`, capped at 28.
4. If observed days `< 14`: return `INSUFFICIENT_DATA`. Forecast array is empty and
   `predictedUnits` is `null`. No zero and no average is substituted.

Forecast dates start at today (UTC) and cover `horizonDays` (1–30, default 7). They never overlap
history dates, so history and forecast stay separate in every response and chart.

## 3. Daily demand forecast

For a daily series `x` with recent window `R` = last 7 days and prior window `P` = days 8–14 back:

```
recentAvg   = mean(R)
previousAvg = mean(P)
rawTrend    = 0.5 * (recentAvg - previousAvg)
boundedTrend= clamp(rawTrend, -0.5 * recentAvg, 0.5 * recentAvg)
dailyForecast = zeroDemand ? 0 : clamp(recentAvg + boundedTrend, 0, +inf)
predictedUnits = round(dailyForecast * horizonDays, 2)
```

Each forecast point repeats `dailyForecast` for its date, because the baseline has no day-of-week
term. The damping factor (0.5) and the ±50% bound stop a single busy day from creating an extreme
forecast.

**Trend direction** (only with sufficient history):

- `INCREASING` if `percentChange >= 0.15` and `recentAvg - previousAvg >= 0.1`.
- `DECREASING` if `percentChange <= -0.15` and `previousAvg - recentAvg >= 0.1`.
- Otherwise `STABLE`. Insufficient history is `INSUFFICIENT_DATA`.

`percentChange = (recentAvg - previousAvg) / previousAvg` when `previousAvg > 0`, else `1` if
`recentAvg > 0`, else `0`.

## 4. Confidence

Confidence is a **heuristic 0–0.9 value**, not a statistical interval and not a probability:

```
coverage  = clamp(observedDays / 14, 0, 1)
volume    = clamp(totalEvents / 12, 0, 1)
stability = mean <= 0 ? 1 : clamp(1 - stddev(values) / mean, 0, 1)

raw        = 0.35 * coverage + 0.35 * volume + 0.30 * stability
confidence = zeroDemand ? min(raw, 0.5) : raw
confidence = round(clamp(confidence, 0, 0.9), 2)
```

Levels: `NONE` when data is insufficient, `HIGH` ≥ 0.65, `MODERATE` ≥ 0.35, else `LOW`.
The zero-demand ceiling (0.5) exists because demand can return. The 0.9 cap exists because the
model is not validated and must never look certain.

## 5. Blood bank shortage signal

Inputs: forecast units over the horizon, usable stock (recorded rows only), horizon days.

```
projectedShortfall = max(0, predicted - usable)
daysOfSupply       = predicted > 0 ? usable / (predicted / horizon) : null
```

Risk (heuristic 0–0.95, not a probability):

- `usable = 0` → 0.95.
- `usable < predicted` → `0.55 + 0.4 * (shortfall / predicted)`.
- `usable >= predicted` → `0.1 * (1 - usable / predicted)`.

`SHORTAGE_POSSIBLE` when risk ≥ 0.35 and shortfall > 0. Prediction ≤ 0 → no signal.
No stock rows → `NO_STOCK_DATA` with `risk: null`.

## 6. Hospital shortage signal

Hospital staff cannot see blood bank stock. The signal uses only the hospital's own records:

```
unmetRatio = historicalUnmetUnits / historicalDemandUnits   (0 when demand is 0)
risk       = clamp(0.15 + 0.6 * unmetRatio + (trendIncreasing ? 0.1 : 0), 0, 0.95)
```

The response states that availability is not confirmed and is not guaranteed.

## 7. Inventory depletion plan

Usage series = fulfilled reservations per component/group per day.

```
dailyBurn         = dailyForecast of fulfilled usage
projectedRemaining= max(0, usable - dailyBurn * horizon)
daysUntilDepletion= dailyBurn > 0 ? usable / dailyBurn : null
recommendedReview = max(0, ceil(dailyBurn * horizon * 1.2 - usable))
```

Statuses: `MISSING_INVENTORY_DATA` (no rows), `INSUFFICIENT_DATA`, `ZERO_USAGE_HISTORY`,
`NO_DEPLETION_SIGNAL`, `DEPLETION_POSSIBLE`, `STOCKOUT_RISK`.

Usefulness rules:

- Depletion risk uses `0.5 * (1 - projectedRemaining / usable)` when stock covers the horizon,
  otherwise `clamp(0.65 + 0.3 * excess/usable, 0.65, 0.95)`.
- Days to depletion: ≤ 2 → `URGENT`, ≤ 5 → `HIGH`, ≤ 10 → `MEDIUM`, else `LOW`.
- Expiry: any usable unit expiring within 3 days → `HIGH`; within 7 days → `MEDIUM`.
- Overall urgency is the worse of depletion and expiry urgency.

The review figure is a **review suggestion**, not an order. Nothing is purchased, reserved,
discarded, issued or transferred.

## 8. Emergency demand intelligence

Compares request counts in the last 7 days (`recent`) with days 8–14 (`previous`):

- `UNUSUAL_INCREASE`: `recent > 0` and `recent >= previous + max(3, ceil(previous * 0.5))`.
- `ELEVATED`: `recent >= previous * 1.3` and `recent - previous >= 2`.
- `DECREASING`: `previous >= 3` and `recent <= previous * 0.7`.
- `STABLE`: otherwise. Insufficient history → `INSUFFICIENT_DATA`.

An early warning is advisory only. It never classifies a medical emergency and never changes
request priority or status.

## 9. Donor availability intelligence

Aggregate only:

```
acceptanceRate            = acceptedResponses / totalResponses   (null when 0 responses)
expectedAcceptedResponses = predictedResponses * (acceptanceRate ?? 0)
expectedDonationUnits     = predicted units of completed donations (when sufficient)
```

Possible supply gap when:

- no responses in 28 days (labelled `NO_ACTIVITY`), or
- `previous7 >= 5` and `recent7 <= previous7 * 0.6`, or
- `total >= 8` and acceptance rate < 0.25.

No donor-level prediction, no identity, no clinical eligibility.

## 10. Reproducibility

- `forecast.ts` is pure: no `new Date()` for calculations, no random values, no I/O.
- `now` is injected by the router (`now()` dependency) so tests pin the clock.
- All rounding uses `round(value, digits)` with explicit digits per field.
- Model version and algorithm id are returned with every forecast and stored with snapshots.
- Snapshots store the exact `historyPoints`, `forecastPoints`, `signals`, `confidence` and
  `generatedAt`, so a stored forecast can be reproduced and inspected later.

## 11. Methods deliberately not used

| Method | Why not |
| --- | --- |
| Seasonal naive / SARIMA | Needs several full cycles; 28 days is too short. |
| Regression or gradient boosting | Too little data; would overfit and we cannot validate. |
| Neural or LLM forecasting | No paid provider allowed; unvalidated and not reproducible. |
| Interpolation of missing inventory | Would invent stock figures. Missing data is labelled instead. |
