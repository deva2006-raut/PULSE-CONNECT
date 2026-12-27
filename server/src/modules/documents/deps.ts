import { env } from '../../config/env.ts'
import {
  createClassificationProvider,
  createExtractionProvider,
  createOcrProvider,
  createSummaryProvider,
  type ClassificationProvider,
  type ExtractionProvider,
  type OcrProvider,
  type SummaryProvider,
} from './providers.ts'
import { createDocumentStorage, type DocumentStorage } from './storage.ts'
import type { DocumentServiceDeps } from './service.ts'

/** Builds the default runtime dependencies from environment configuration. */
export function defaultDocumentServiceDeps(
  overrides: Partial<DocumentServiceDeps> = {},
): DocumentServiceDeps {
  const storage: DocumentStorage = overrides.storage ?? createDocumentStorage()
  const ocr: OcrProvider = overrides.ocr ?? createOcrProvider()
  const summaryProvider: SummaryProvider = overrides.summaryProvider ?? createSummaryProvider()
  const classifier: ClassificationProvider = overrides.classifier ?? createClassificationProvider()
  const extractor: ExtractionProvider = overrides.extractor ?? createExtractionProvider()
  return {
    storage,
    ocr,
    summaryProvider,
    classifier,
    extractor,
    maxUploadBytes: overrides.maxUploadBytes ?? env.DOCUMENT_MAX_UPLOAD_BYTES,
    retentionDays: overrides.retentionDays ?? env.DOCUMENT_RETENTION_DAYS,
    shareMaxDays: overrides.shareMaxDays ?? env.DOCUMENT_SHARE_MAX_DAYS,
    now: overrides.now ?? (() => new Date()),
  }
}
