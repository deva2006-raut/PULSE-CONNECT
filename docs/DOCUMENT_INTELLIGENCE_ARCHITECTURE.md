# PULSE CONNECT — Document Intelligence Architecture (Milestone H)

Date: 2026-12-26  
Scope: Milestone H — Document Intelligence. Milestone I was not started.  
Related: [`DOCUMENT_SECURITY_AND_PRIVACY.md`](DOCUMENT_SECURITY_AND_PRIVACY.md), [`OCR_PROVIDER_MATRIX.md`](OCR_PROVIDER_MATRIX.md), [`FEATURE_STATUS_MATRIX.md`](FEATURE_STATUS_MATRIX.md), [`IMPLEMENTATION_ROADMAP.md`](IMPLEMENTATION_ROADMAP.md), [`AI_AGENT_TOOL_MATRIX.md`](AI_AGENT_TOOL_MATRIX.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md), [`SECURITY.md`](SECURITY.md), [`API.md`](API.md)

## 1. Summary

Milestone H adds secure, private medical document handling to the existing Node/Express API:

- Encrypted private storage outside the web root. No public URL exists.
- Upload validation for type, size, extension mismatch, double extensions, embedded active content and archive/executable signatures.
- Modular services and provider interfaces for OCR, classification, structured extraction and summaries. OCR and AI summary providers report `NOT_CONFIGURED` by default; no paid provider is active.
- Deterministic classification (lab report, prescription, discharge summary, medical certificate, blood report, other) and deterministic structured extraction v2: document date, issuing facility, report type, test names with reported values, units, explicit reference ranges, generic labelled fields, missing fields and uncertain fields. Values are never invented.
- Labelled summaries, kept separate from extracted data: rule-based extractive summary when no AI model is configured. Any AI/external summary passes a safety guard that rejects diagnosis, prescription, medication recommendation and treatment advice.
- Explicit owner-consent sharing with bounded expiry and immediate revocation. Staff access needs `documents.read`, an active consent share and an active staff link.
- Version history, processing status and history, access log, audit entries, retry handling and deletion/retention rules.
- Web workspace (`DocumentsLive.tsx`) with filters, upload, version upload, detail, structured fields, processing history, sharing and consent controls.
- Android screen (`mobile/src/features/documents/DocumentsScreen.tsx` at `/app/documents`) with system document picker upload, offline banner, category filter, detail, processing history, structured fields, sharing and consent controls.
- Read-only PULSE AI document tools (four tools; 21 total at Milestone H, 22 after Milestone I added `get_operational_status`): list own, list shared, explain/summarize an authorized document, and explain processing status. No raw OCR text goes to the AI engine.

No document diagnoses, prescribes or makes clinical decisions. No real patient documents were created for tests; fixtures are synthetic.

## 2. Data model (additive migration)

`server/prisma/migrations/20261226120000_add_documents/migration.sql` adds:

| Table / enum | Purpose |
| --- | --- |
| `DocumentType` enum | `LAB_REPORT`, `PRESCRIPTION`, `DISCHARGE_SUMMARY`, `MEDICAL_CERTIFICATE`, `BLOOD_REPORT`, `OTHER` |
| `DocumentStatus` enum | `UPLOADED`, `PROCESSING`, `PROCESSED`, `PROCESSED_NO_OCR`, `FAILED`, `QUARANTINED`, `DELETED` |
| `MedicalDocument` | Owner, optional patient/facility link, type, title/description, current status/version, MIME, size, SHA-256 checksum, opaque storage key/provider, encrypted-at-rest flag, classification source/confidence, error code/message, attempt count, retention deadline, deletion metadata |
| `DocumentVersion` | One row per stored file version: version number, MIME, size, checksum, opaque storage key, note, uploader, timestamp |
| `DocumentExtraction` | Per-version OCR status/provider/error, encrypted text, encrypted summary, summary generator and limitations, structured fields JSON, classification snapshot |
| `DocumentShare` | Explicit consent share: user target or facility target, consent version/grant time, expiry, revocation metadata |
| `DocumentAccessLog` | Metadata-only access events (`ALLOWED`/`DENIED`), actor, role, request metadata, no contents |

Existing tables are unchanged except Prisma relations on `User`. Seed adds `documents.manage.own` (all signed-in roles) and `documents.read` (donor/patient for shared documents, hospital/blood-bank staff/admins, admin).

## 3. Storage and encryption

- `LocalEncryptedDocumentStorage` writes files under `DOCUMENT_STORAGE_DIR` (default `./var/documents`, outside the web root). Storage keys are opaque random UUIDs, validated before path use. No file path, original name or public URL is exposed.
- Each file buffer is encrypted with AES-256-GCM using a key derived from the existing server encryption secret (`server/src/lib/encryption.ts`, `encryptBuffer`/`decryptBuffer`, magic `PCD1`). OCR text and summaries use the existing encrypted-field helper.
- Downloads go only through `GET /api/v1/documents/:id/content` after authentication, permission and consent checks, with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff` and a sandbox CSP. Every download is logged.
- The database stores checksums, sizes and metadata; file contents are never logged or included in audit entries.

Full control detail is in [`DOCUMENT_SECURITY_AND_PRIVACY.md`](DOCUMENT_SECURITY_AND_PRIVACY.md).

## 4. Upload validation and malicious file rejection

`server/src/modules/documents/validation.ts` validates:

- Allowed MIME types only: `application/pdf`, `image/png`, `image/jpeg`. No multipart library or temporary file is used; raw body is read with a strict byte cap (`DOCUMENT_MAX_UPLOAD_BYTES`, default 10 MB → `413 PAYLOAD_TOO_LARGE`).
- `X-File-Name` header (URL-decoded) must be a safe base name with a matching extension. Double extensions such as `report.pdf.exe` are rejected (`UNSAFE_FILE`), mismatched extensions get `415 UNSUPPORTED_MEDIA_TYPE`.
- Magic bytes must match the declared type; text disguised as PDF/PNG/JPEG is rejected.
- PDFs: active/embedded content patterns (`/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/AA`, `/EmbeddedFile`, `/RichMedia`, `/GoToR`, `/XFA`, `/ObjStm` with active actions) and embedded ZIP (`PK\x03\x04`) or ELF signatures are rejected.
- Images and any other input containing SVG/HTML/script markers (`<svg`, `<script`, `<html`, `<!doctype`, `javascript:`, `onload=`, `onerror=`) are rejected.
- Executable and archive signatures (`MZ`, ELF, ZIP) are rejected.

## 5. Processing pipeline

1. Upload creates a `MedicalDocument` (`PROCESSING`) and a `DocumentVersion` row.
2. OCR provider status is checked via the `OcrProvider` interface:
   - Default `NotConfiguredOcrProvider` → no text extracted, status `PROCESSED_NO_OCR`, error code `OCR_NOT_CONFIGURED`, HTTP 201 (upload succeeds, labels honest).
   - Optional HTTP provider only when `DOCUMENT_OCR_PROVIDER=http` plus `DOCUMENT_OCR_BASE_URL` and `DOCUMENT_OCR_API_KEY` are configured. Timeout is bounded (`DOCUMENT_OCR_TIMEOUT_MS`). It stays `NOT_CONFIGURED` until genuinely connected and tested.
   - Provider failure → status `FAILED`, error code `OCR_FAILED`, safe error message, no extracted text; upload still returns 201 with the stored file safe.
3. `ClassificationProvider` (default `DeterministicClassificationProvider`) scores filename/title/text keywords deterministically and returns type, source (`USER_PROVIDED`, `UPLOAD_TYPE_HINT`, `FILENAME_AND_TEXT_KEYWORDS`, `FILENAME_KEYWORDS`) and bounded confidence. Classification is a suggestion, never a clinical decision.
4. `ExtractionProvider` (default `DeterministicExtractionProvider`, `pulse-doc-fields-v2`) runs on OCR-success text and produces:
   - `documentDate`, `issuingFacility`, `reportType` with `{ value, present, uncertain }`.
   - `tests[]` for numeric/lab test lines: `name`, `value`, `unit`, `referenceRange`, `uncertain`. Units and reference ranges are captured only when explicitly present in the text.
   - `fields[]` for other labelled values with `label`, `value`, `unit`, `referenceRange`, `uncertain`.
   - `missingFields[]` and `uncertainFields[]`, plus a `disclaimer`.
   - The extractor never invents a missing value, unit or reference range.
5. `SummaryProvider` produces a summary separate from the extracted fields. Default `DeterministicSummaryProvider` is extractive/rule-based, labelled `DETERMINISTIC` with provider status `NOT_CONFIGURED` and limitations. If an AI/external provider is added, its output must pass `isSummarySafe` (no diagnosis, prescription, medication recommendation or treatment advice) or the deterministic summary is returned instead.
6. Retry: `POST /documents/:id/retry` is allowed only for `FAILED` and `PROCESSED_NO_OCR`; it increments `attemptCount`, reruns processing for the current version and records audit/access entries. Other states return 409.

Limitations text is returned on every detail/upload, including: OCR text may contain recognition errors; structured fields and classification are pattern-based suggestions; summaries may be incomplete or wrong; the system never diagnoses, prescribes or makes clinical decisions.

Provider options and activation checklist: [`OCR_PROVIDER_MATRIX.md`](OCR_PROVIDER_MATRIX.md).

## 6. Authorization, consent and audit

| Actor | Requirement |
| --- | --- |
| Owner | Signed in, `documents.manage.own`, owns the document. Owner has full control (read, status, extraction, summary, upload version, share, revoke, retry, delete, access log). |
| Shared user | `documents.read` **and** active non-expired share to their user ID. A share without the permission returns 403. |
| Shared facility staff | `documents.read` **and** active non-expired share to the facility **and** an active staff link to that facility. |
| Admin | Also needs an active consent share (privacy-first); `requests.read.any` only adds access-log reading. |
| Everyone else | 404 (existence is not revealed) and the attempt is logged as denied (`DocumentAccessLog` + `DOCUMENT_ACCESS_DENIED` audit). |

- Sharing requires `consent: true` in the request body, exactly one target (user or facility kind+id) and bounded `expiresInDays` (`DOCUMENT_SHARE_MAX_DAYS`, default 90; default share 7 days). Consent version is stored.
- Revoking a share is immediate. Deletion removes encrypted file bytes for all versions and revokes active shares; metadata, version rows and logs remain for audit.
- Retention: default 365 days (`DOCUMENT_RETENTION_DAYS`); expired documents return `410 GONE` to the owner and are excluded from shared listings. A background retention worker is not part of this milestone.
- Audit events: upload, view, share, revoke, process, retry, version add, delete and denied access. Only action, outcome, role and request metadata are logged; document content, OCR text and summary text are never written to logs or audit rows.

## 7. API endpoints

All routes require authentication and are mounted at `/api/v1/documents`:

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/status` | Honest capability report (OCR, summary, storage, classifier, structured extraction, limits, limitations) |
| POST | `/` | Raw upload (PDF/PNG/JPEG), metadata via strict query and `X-File-Name` |
| GET | `/` | Own document metadata (`documents.manage.own`), filters `type` and `status` |
| GET | `/shared` | Shared document metadata (`documents.read` + active consent), filter `type` |
| GET | `/:id` | Detail with extraction, labelled summary, structured fields, limitations |
| GET | `/:id/status` | Processing status, attempt count, retryable flag and per-version processing history |
| GET | `/:id/extraction` | Extracted information only (OCR text when available, structured fields v2, summary explicitly null) |
| GET | `/:id/summary` | Labelled summary only (no raw OCR text) |
| GET | `/:id/content` | Authenticated download of stored bytes |
| POST | `/:id/retry` | Retry failed / NOT_CONFIGURED processing |
| GET / POST | `/:id/versions` | Version history / upload new version |
| GET / POST | `/:id/shares` (POST uses `/share`) | List shares / grant consent share |
| DELETE | `/:id/shares/:shareId` | Revoke share immediately |
| DELETE | `/:id` | Delete file bytes, revoke shares, keep audit metadata |
| GET | `/:id/access-log` | Owner or admin (`requests.read.any`); metadata-only |

`GET /documents/:id`, `/status`, `/extraction` and `/summary` use the same access rule (owner or authorized shared reader) and log access with different actions (`VIEW`, `VIEW_STATUS`, `VIEW_EXTRACTION`, `VIEW_SUMMARY`).

`docs/openapi.json` is regenerated at version `0.9.0` with all document paths and schemas.

## 8. Clients

- Web: `src/features/documents/DocumentsLive.tsx`, navigation entry `Documents` for `documents.manage.own` or `documents.read`, routes at `App.tsx` / `AppShell.tsx`. Supports upload, own/shared lists with category and status filters, detail (labelled summary, OCR text label, structured fields as readable tables with uncertainty labels, missing/uncertain fields), processing status and history, authenticated download, version upload and version history, consent share create/revoke, retry, delete and access log.
- Android: `mobile/src/features/documents/DocumentsScreen.tsx` at `/app/documents`, entry cards on patient, donor, hospital, blood-bank and admin home screens. Supports capability status, secure upload with `expo-document-picker` (local type and size check, raw encrypted upload), category filter, own/shared lists, detail (labelled summary, OCR text, structured fields, missing/uncertain fields), processing status and history, offline banner, retry, delete and consent share create/revoke. The screen respects `documents.manage.own` / `documents.read` and disables network actions while offline. Download and version upload are not part of the Android screen.

## 9. PULSE AI integration (read-only)

Four read-only tools were added (21 total at Milestone H; 22 after Milestone I):

| Tool | Required permission | Output |
| --- | --- | --- |
| `get_my_documents` | `documents.manage.own` | Own document metadata, labels, error codes and limitations; no OCR text |
| `get_shared_documents` | `documents.read` | Shared metadata and access labels; still enforces active consent in the service |
| `get_document_summary` | either document permission (handler enforces ownership/share) | Document metadata, OCR status, structured fields (tests, values, units, explicit ranges, missing and uncertain fields), labelled summary and limitations; **no raw OCR text** |
| `get_document_status` | either document permission (handler enforces ownership/share) | Document metadata, processing status, attempt count, retryable flag, last processed time and per-version processing history; no raw text |

Document intents route to the general agent. Status/processing/history/retry wording for a document UUID routes to `get_document_status`; summary/explanation wording routes to `get_document_summary`. Missing document permission returns a permission-gap reply without tool execution. Write-style intents (upload, share, revoke, delete, retry, edit) are blocked before routing with navigation guidance only. Summaries are never treated as clinical advice.

## 10. Tests and verification

DB-free tests (`cd server && npm run test:unit`, no PostgreSQL needed):

- `tests/documents.validation.test.ts` (12 tests): file name, MIME/extension mismatch, double extensions, magic bytes, malicious content/archives, oversized input, classification, structured extraction v2 (tests, units, explicit ranges, missing and uncertain fields, never invents values), provider interface wiring, summary safety guard, encrypted storage round-trip and opaque key validation, OCR provider NOT_CONFIGURED and HTTP failure mapping.
- `tests/documents.api.test.ts` (19 tests): auth on every route, capability status honesty, OCR NOT_CONFIGURED labelling, disallowed/malicious/oversize upload rejection with nothing stored, permission denial, OCR success classification/extraction/summary + logs free of content, status/extraction/summary views with authorization, unsafe summary fallback, OCR failure and retry attempt counting, versioning, cross-user and cross-facility isolation, explicit consent enforcement and share expiry bounds, revocation, facility share + staff link, deletion + retention 410, access-log authorization, PULSE AI 21-tool catalogue, read-only/safety behaviour, status-tool routing and write-intent blocking.
- Existing assistant/TrustGuard/analytics/voice tests continue to pass; total **214 tests across 14 files**.

Not verified (environment blockers):

- No PostgreSQL/Docker → migration apply, live Prisma queries and the PostgreSQL integration suite could not run. Document API and service behaviour were verified with an in-memory fake Prisma client, fake auth and `MemoryDocumentStorage` only.
- No real OCR or AI summary provider is configured (`NOT_CONFIGURED`); OCR success and unsafe-summary fallback were tested only with fake providers. The optional HTTP OCR provider has not been exercised against a live service.
- No browser runtime check (API cannot start without PostgreSQL); no Android device/emulator (no SDK/adb), so screens are build/typecheck-verified only.
- No malware scanner binary is integrated; rejection relies on type/size/signature/content-pattern validation. Production deployment should add an anti-malware scan in the storage pipeline.
