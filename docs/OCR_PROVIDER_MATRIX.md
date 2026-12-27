# PULSE CONNECT — OCR, Classification, Extraction and Summary Provider Matrix (Milestone H)

Date: 2026-12-26  
Scope: provider-independent interfaces in `server/src/modules/documents/providers.ts`, defaults in `constants.ts`/`deps.ts`.  
Related: [`DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`](DOCUMENT_INTELLIGENCE_ARCHITECTURE.md), [`DOCUMENT_SECURITY_AND_PRIVACY.md`](DOCUMENT_SECURITY_AND_PRIVACY.md)

## 1. Default state

No paid service is active. No provider credentials are configured. The server reports honest capability status at `GET /api/v1/documents/status`:

| Capability | Interface | Default implementation | Default status | Version label |
| --- | --- | --- | --- | --- |
| OCR text extraction | `OcrProvider` | `NotConfiguredOcrProvider` (optional HTTP provider exists but is not configured) | `NOT_CONFIGURED` | `pulse-doc-ocr-v1` |
| Classification | `ClassificationProvider` | `DeterministicClassificationProvider` (keyword/type hint scoring) | Rule-based, always available | `pulse-doc-classify-v1` |
| Structured extraction | `ExtractionProvider` | `DeterministicExtractionProvider` (pattern-based from OCR text) | Rule-based when OCR succeeds | `pulse-doc-fields-v2` |
| Summary | `SummaryProvider` | `DeterministicSummaryProvider` (extractive, rule-based) | `NOT_CONFIGURED` for AI; deterministic summary still produced | `pulse-doc-summary-v1` |

## 2. Provider comparison

| Capability | Option | Status in this repo | Activation | Cost | Notes |
| --- | --- | --- | --- | --- | --- |
| OCR | None (`NotConfiguredOcrProvider`) | **Active default** | None | Free | Upload succeeds with `PROCESSED_NO_OCR` and error `OCR_NOT_CONFIGURED`. No text is extracted. |
| OCR | Generic HTTP OCR adapter (`HttpOcrProvider` style, behind `OcrProvider`) | Implemented, **NOT_CONFIGURED** | `DOCUMENT_OCR_PROVIDER=http` + `DOCUMENT_OCR_BASE_URL` + `DOCUMENT_OCR_API_KEY` (+ optional `DOCUMENT_OCR_TIMEOUT_MS`) | Depends on chosen vendor | Requires a compatible endpoint and contract test. Not tested against a live service. No vendor is selected or paid. |
| OCR | Tesseract or other self-hosted OCR | Not implemented | Would need a new `OcrProvider` adapter and a worker/runtime | Self-hosted compute | No binary is bundled. No local runtime check is possible without an OCR stack. |
| OCR | Cloud OCR vendors (paid) | Not implemented | **Not approved** | Paid | Do not activate without explicit user approval, a signed provider, encryption-in-transit review and a data-processing agreement. |
| Classification | Deterministic keyword/type-hint classifier | **Active** | Always on | Free | Six types: lab report, prescription, discharge summary, medical certificate, blood report, other. Records source and confidence. Suggestion only. |
| Extraction | Deterministic pattern extractor v2 | **Active when OCR text exists** | Always on | Free | Extracts document date, issuing facility, report type, test names/values/units, explicit reference ranges, generic labelled fields, missing fields and uncertain fields. Never invents values. |
| Extraction | AI/structured extraction provider | Interface only (`ExtractionProvider`) | Not configured | — | Must keep extracted data separate from summaries. Any future provider must return the same field contract and mark uncertainty. |
| Summary | Deterministic rule-based summary | **Active default** | Always on | Free | Labelled `DETERMINISTIC`, provider status `NOT_CONFIGURED`, with limitations. Falls back here if an AI summary fails the safety guard. |
| Summary | PULSE AI / external LLM summary | Interface only (`SummaryProvider`) | Not configured | Not approved | Must be labelled AI-generated with limitations and pass `isSummarySafe` (no diagnosis, prescription, medication recommendation or treatment advice). |

## 3. Activation checklist for a real provider

Before any OCR, extraction or summary provider is marked `CONFIGURED`:

1. Add or configure the adapter behind the existing provider interface. Do not call vendor APIs from routes or services directly.
2. Store credentials only in server environment or secret storage. Never commit keys. Never log keys or provider response bodies.
3. Set a bounded timeout (`DOCUMENT_OCR_TIMEOUT_MS`). Map provider failures to safe codes (`OCR_FAILED`, `OCR_TIMEOUT`), keep the uploaded file safe and leave the status `FAILED` with retry available.
4. Keep original OCR text encrypted at rest. Keep extracted data separate from generated summaries. Mark missing and uncertain fields.
5. Verify the provider returns only from the document. Never fill missing values, units or reference ranges by inference.
6. Run summary safety tests with hostile provider outputs (diagnosis, prescription, treatment advice, medication recommendation). The safety guard must fall back to the deterministic summary.
7. Add contract tests with recorded or synthetic provider responses. Live calls stay disabled in the DB-free test suite.
8. Update `/documents/status`, this matrix, `DOCUMENT_INTELLIGENCE_ARCHITECTURE.md` and `FEATURE_STATUS_MATRIX.md`.
9. Get explicit approval for any paid service and complete privacy/DPDP review for medical data leaving the server.

## 4. Failure and fallback behaviour

| Event | Result |
| --- | --- |
| OCR not configured | Upload returns 201, document status `PROCESSED_NO_OCR`, error `OCR_NOT_CONFIGURED`, no OCR text. Deterministic summary is limited to metadata and clearly says no text was extracted. Retry is allowed. |
| OCR provider error or timeout | Upload returns 201, document status `FAILED`, error `OCR_FAILED` with a safe message. File stays encrypted. Retry is allowed and increments `attemptCount`. |
| OCR success, extraction finds nothing | Status `PROCESSED`. Structured fields list missing document date/facility/report type where applicable. No values are invented. |
| AI summary contains unsafe clinical content | Summary guard rejects it and returns the labelled deterministic summary instead. |
| AI summary provider fails or is `NOT_CONFIGURED` | Deterministic rule-based summary is returned with `providerStatus: NOT_CONFIGURED`. |

## 5. Current verification

- OCR `NOT_CONFIGURED` path and provider failure path are covered by DB-free tests with fake providers.
- Classification, extraction v2, provider interfaces and summary safety are covered by unit and API tests with synthetic text.
- Live OCR provider, live AI summary provider, live PostgreSQL and device/browser runtime were not exercised. See `DOCUMENT_INTELLIGENCE_ARCHITECTURE.md` section 10.
