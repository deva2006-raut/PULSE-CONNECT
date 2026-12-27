// Shared constants for the PULSE CONNECT Document Intelligence module (Milestone H).
// Documents are stored encrypted at rest. No OCR, AI summary or clinical decision is automatic.

export const DOCUMENT_CLASSIFIER_VERSION = 'pulse-doc-classifier-v1'
export const DOCUMENT_STRUCTURED_VERSION = 'pulse-doc-fields-v2'
export const DOCUMENT_SUMMARY_VERSION = 'pulse-doc-summary-v1'
export const DOCUMENT_CONSENT_VERSION = 'document-share-v1'

export const DOCUMENT_TYPES = [
  'LAB_REPORT',
  'PRESCRIPTION',
  'DISCHARGE_SUMMARY',
  'MEDICAL_CERTIFICATE',
  'BLOOD_REPORT',
  'OTHER',
] as const

export type DocumentTypeValue = (typeof DOCUMENT_TYPES)[number]

export const DOCUMENT_STATUSES = [
  'UPLOADED',
  'PROCESSING',
  'PROCESSED',
  'PROCESSED_NO_OCR',
  'FAILED',
  'QUARANTINED',
  'DELETED',
] as const

export type DocumentStatusValue = (typeof DOCUMENT_STATUSES)[number]

export const DOCUMENT_ACTIONS = [
  'UPLOAD',
  'VIEW',
  'DOWNLOAD',
  'LIST',
  'SHARE_GRANT',
  'SHARE_REVOKE',
  'VERSION_ADD',
  'PROCESSING_STARTED',
  'PROCESSING_SUCCEEDED',
  'PROCESSING_FAILED',
  'DELETE',
  'ACCESS_DENIED',
] as const

export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number]

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
] as const

export type AllowedDocumentMime = (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number]

export const DOCUMENT_EXTENSIONS: Record<AllowedDocumentMime, readonly string[]> = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
}

export const MAX_TEXT_CHARS = 200_000
export const MAX_STRUCTURED_FIELDS = 50
export const MAX_TITLE_LENGTH = 160
export const MAX_DESCRIPTION_LENGTH = 500
export const MAX_DELETION_REASON_LENGTH = 300
export const MAX_SHARE_DAYS_DEFAULT = 7
export const MAX_VERSIONS = 20

export const DOCUMENT_LIMITATIONS: readonly string[] = [
  'Medical document processing is an administrative helper only. It never diagnoses, prescribes, changes medication, approves treatment or makes any clinical decision.',
  'OCR text is extracted by an optional provider. When no provider is configured the status is NOT_CONFIGURED and no text is extracted. Extracted text may contain recognition errors.',
  'Structured fields and document classification are pattern-based suggestions. A qualified professional must verify every value against the original document.',
  'Generated summaries may be incomplete or wrong. They are not medical advice and must not be used as the only basis for a health decision.',
  'Documents are stored encrypted at rest in private storage and are never served through a public URL. Access requires ownership or an explicit, recorded patient consent share.',
  'Access logs and audit entries store metadata only. Document contents, OCR text and summaries are never written to logs.',
]

export const SUMMARY_LIMITATIONS: readonly string[] = [
  'This summary is rule-based and extractive. It does not add facts that are not in the extracted text.',
  'OCR text may contain errors. Verify every value against the original document.',
  'The summary may be incomplete and does not diagnose, prescribe or recommend treatment.',
  'Not medical advice. A qualified professional must review the original document.',
]

export const NO_OCR_LIMITATIONS: readonly string[] = [
  'OCR provider is NOT_CONFIGURED. No text was extracted from this document.',
  'No structured fields and no generated summary exist until an OCR provider is configured and processing succeeds.',
  'The uploaded file is stored encrypted. Open the original document to read it.',
]

export const OCR_STATUS = {
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
} as const

export type OcrStatusValue = (typeof OCR_STATUS)[keyof typeof OCR_STATUS]
