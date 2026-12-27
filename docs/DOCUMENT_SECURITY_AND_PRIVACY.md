# PULSE CONNECT — Document Security and Privacy (Milestone H)

Date: 2026-12-26  
Scope: Milestone H — Document Intelligence (`server/src/modules/documents/*`, `server/prisma/migrations/20261226120000_add_documents`).  
Related: [`DOCUMENT_INTELLIGENCE_ARCHITECTURE.md`](DOCUMENT_INTELLIGENCE_ARCHITECTURE.md), [`OCR_PROVIDER_MATRIX.md`](OCR_PROVIDER_MATRIX.md), [`SECURITY.md`](SECURITY.md), [`AI_SECURITY_AND_SAFETY.md`](AI_SECURITY_AND_SAFETY.md)

This document describes the controls that protect medical documents. It is an engineering record. It is not legal or clinical approval. DPDP and healthcare legal review remains **BLOCKED** (not performed).

## 1. Data classification

| Data | Where it lives | Protection |
| --- | --- | --- |
| Original file bytes | Private local storage under `DOCUMENT_STORAGE_DIR` (default `./var/documents`, outside the web root) | AES-256-GCM (`PCD1` envelope) with key derived from the server encryption secret; opaque random storage keys only |
| OCR text | `DocumentExtraction.ocrTextEncrypted` | Existing encrypted-field helper (AES-256-GCM) |
| Generated summary | `DocumentExtraction.summaryEncrypted` | Existing encrypted-field helper |
| Structured fields and classification | `DocumentExtraction.structuredFields`, `MedicalDocument.classification*` | Database row; contains only values extracted from the document and pattern labels |
| Consent shares | `DocumentShare` | Target, consent version, consent time, expiry, revocation time; no document content |
| Access log | `DocumentAccessLog` | Action, outcome, actor role, request metadata (IP hash, user agent hash), time; **no content** |
| Audit log | `AuditLog` (`DOCUMENT_*` actions) | Actor, action, entity id, metadata with status/role/error code; **no content, text or patient details** |

Secrets (`DOCUMENT_STORAGE_KEY`/encryption secret, OCR API key) are server environment values only. They are never returned in status responses, audit rows, logs or error messages.

## 2. Upload protection

Every upload and new version passes `server/src/modules/documents/validation.ts` before any bytes are stored:

1. **Authentication and permission:** route requires a valid session and `documents.manage.own`.
2. **Content type:** only `application/pdf`, `image/png`, `image/jpeg`. Other declared types → `415 UNSUPPORTED_MEDIA_TYPE`.
3. **Size limit:** raw body read with a strict byte cap (`DOCUMENT_MAX_UPLOAD_BYTES`, default 10 MB). Over the cap → `413 PAYLOAD_TOO_LARGE`. No temporary file or multipart parser is used.
4. **File name:** `X-File-Name` header (URL-decoded) must be a safe base name. Path separators, traversal sequences, control characters, double extensions (`report.pdf.exe`) and mismatched extensions are rejected (`UNSAFE_FILE` / `415`).
5. **Magic bytes:** the first bytes must match the declared type (PDF `%PDF-`, PNG signature, JPEG `FF D8 FF`). Text or HTML disguised as a PDF is rejected.
6. **Active and embedded content:** PDFs containing `/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/AA`, `/EmbeddedFile`, `/RichMedia`, `/GoToR`, `/XFA` or active `/ObjStm` are rejected. SVG/HTML/script markers (`<svg`, `<script`, `<html`, `<!doctype`, `javascript:`, `onload=`, `onerror=`) are rejected in any input.
7. **Archives and executables:** `MZ`, ELF and ZIP (`PK\x03\x04`) signatures are rejected.

A rejected upload stores nothing and writes no document row. It may still produce a safe audit event without content. No malware scanner binary is integrated. Rejection relies on these signature and content patterns. Production deployment should add an anti-malware scan step before storage.

## 3. Private storage and access

- No public URL exists. There is no static file route for documents and no signed URL feature.
- File access goes only through `GET /api/v1/documents/:id/content` after authentication and the same ownership/consent checks as detail. The response sets `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. The response uses a sanitized attachment file name and never reveals a storage path.
- Storage keys are opaque random UUIDs validated before path use, so path traversal through database values is not possible.
- Each download is logged (`DOWNLOAD`, role, MIME type, size). File bytes and OCR text are never logged.

## 4. Authorization matrix

| Actor | Read detail/status/extraction/summary/content | Manage (upload version, share, revoke, retry, delete) | Access log |
| --- | --- | --- | --- |
| Owner with `documents.manage.own` | Yes | Yes | Yes |
| Other user with `documents.read` and active consent share | Read-only | No | No |
| Hospital/blood-bank staff with `documents.read`, active facility share **and** active staff link to that facility | Read-only | No | No |
| Administrator | Only with an active consent share (owner or shared user) | Only as owner | Yes, with `requests.read.any` |
| Any other signed-in user | `404 NOT_FOUND`; attempt logged as denied | `404` | `403` |

Rules:

- A share to a user who lacks `documents.read` returns `403 FORBIDDEN`. Every other unauthorized access returns `404` so document existence is not revealed.
- Facility shares only work while the share is active and unexpired **and** the caller has an active staff link to that facility. Hospital staff never get access without the patient's explicit consent.
- Every route re-checks authentication, permission, ownership/share and retention on each request. Nothing is cached on the client as authority.
- Expired retention returns `410 GONE` to the owner and is excluded from shared lists.

## 5. Consent and sharing

- A share requires `consent: true` in the request body. Missing consent → validation error, no row.
- One target only: `sharedWithUserId` **or** `sharedWithFacilityKind` + `sharedWithFacilityId`.
- Expiry is bounded (`DOCUMENT_SHARE_MAX_DAYS`, default 90; default share 7 days). Expired shares do not grant access.
- The consent version (`DOCUMENT_CONSENT_VERSION`) and grant time are stored.
- Revoking a share (`DELETE /documents/:id/shares/:shareId`) takes effect immediately and logs audit/access events. Repeated revoke returns `409`.
- Sharing never exposes a document to all facility staff. Only active staff links of the target facility get access while the share is active.

## 6. Processing, AI and summary safety

- OCR, classification, extraction and summary run only on the server after the file is stored safely.
- OCR and summary providers report `NOT_CONFIGURED` until configured. No paid service is activated.
- Classification and structured extraction are deterministic and wrapped in provider interfaces (`DeterministicClassificationProvider`, `DeterministicExtractionProvider`). Extracted values are suggestions. Missing fields are marked missing. Uncertain values are flagged uncertain.
- Values, units and reference ranges are taken only from the OCR text when explicitly present. The extractor never invents a value, unit or range.
- Summaries are clearly separated from extracted data. Default summaries are labelled `DETERMINISTIC` / `NOT_CONFIGURED`. Any AI or external summary passes `isSummarySafe`, which rejects diagnosis, prescription, medication recommendation or treatment-advice patterns and falls back to the labelled rule-based summary.
- PULSE AI document tools are read-only. They never return raw OCR text or file bytes. They explain extracted fields, summarize authorized documents, explain processing status and identify missing or uncertain fields. They never diagnose, prescribe, recommend treatment, change records, share documents or make clinical decisions. Document write intents are blocked before routing.

## 7. Audit and access logging

Audit actions recorded in `AuditLog`: `DOCUMENT_UPLOADED`, `DOCUMENT_VIEWED`, `DOCUMENT_SHARED`, `DOCUMENT_SHARE_REVOKED`, `DOCUMENT_PROCESSED`, `DOCUMENT_RETRY_REQUESTED`, `DOCUMENT_VERSION_ADDED`, `DOCUMENT_DELETED`, `DOCUMENT_ACCESS_DENIED`. Processing and version operations also add `DocumentAccessLog` rows. Every access-log row is metadata only.

Request metadata stored is limited to an IP hash and a user-agent hash. Forwarded headers are not trusted unless the deployment configures them at the proxy.

## 8. Deletion and retention

- Default retention is 365 days (`DOCUMENT_RETENTION_DAYS`). Retention deadline is stored at upload (`retentionUntil`).
- Delete removes encrypted file bytes for all versions immediately, revokes active shares and marks the document `DELETED` with `deletedAt`. Version rows, extraction rows, share rows and audit/access logs remain for audit.
- Content access after deletion returns `410 GONE` or `404`.
- No background retention worker exists in Milestone H. Expired documents are blocked at access time and hidden from lists, but their bytes are not purged automatically.

## 9. Logging rules

Never logged: document bytes, OCR text, summary text, extracted values, file names, patient names or identifiers, storage paths, tokens, API keys, passwords, or request bodies.

Safe to log: document id, action, outcome, actor role, MIME type, size in bytes, status, error code, duration and counts.

Tests assert that serialized application logs and audit entries contain no document text or extracted value.

## 10. Known gaps

- Live PostgreSQL migration apply and transaction behaviour are untested (no PostgreSQL/Docker).
- No malware scanner binary; validation is pattern-based.
- No background retention purge worker.
- No real OCR or AI provider has been connected or tested. Live provider security review is pending.
- Legal and privacy review for medical document storage is not done.
- Client UI runtime (browser, Android device) is not verified because the API cannot start without PostgreSQL and no Android device/emulator is available.
