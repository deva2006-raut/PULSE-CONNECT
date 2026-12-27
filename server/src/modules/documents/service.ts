import type {
  DocumentExtraction,
  DocumentShare,
  DocumentStatus,
  DocumentType,
  DocumentVersion,
  MedicalDocument,
  PrismaClient,
} from '../../generated/prisma/client.ts'
import { decryptField, encryptField } from '../../lib/encryption.ts'
import { AppError } from '../../lib/errors.ts'
import type { RequestMeta } from '../../lib/requestMeta.ts'
import { logger } from '../../lib/logger.ts'
import { safeAudit } from '../users/service.ts'
import {
  DOCUMENT_CONSENT_VERSION,
  DOCUMENT_LIMITATIONS,
  MAX_SHARE_DAYS_DEFAULT,
  MAX_TEXT_CHARS,
  MAX_VERSIONS,
  NO_OCR_LIMITATIONS,
  OCR_STATUS,
  SUMMARY_LIMITATIONS,
  type DocumentTypeValue,
  type OcrStatusValue,
} from './constants.ts'
import {
  DeterministicSummaryProvider,
  OcrNotConfiguredError,
  OcrProviderError,
  type ClassificationProvider,
  type ExtractionProvider,
  type OcrProvider,
  type SummaryProvider,
} from './providers.ts'
import { isValidStorageKey, type DocumentStorage } from './storage.ts'
import {
  clampText,
  isRetentionExpired,
  isSummarySafe,
  normalizeConfidence,
  retentionDeadline,
  sanitizeDescription,
  sanitizeTitle,
  validateFileUpload,
} from './validation.ts'

export interface DocumentActor {
  userId: string
  roles: string[]
  permissions: string[]
}

export interface DocumentServiceDeps {
  storage: DocumentStorage
  ocr: OcrProvider
  summaryProvider: SummaryProvider
  classifier: ClassificationProvider
  extractor: ExtractionProvider
  maxUploadBytes: number
  retentionDays: number
  shareMaxDays: number
  now: () => Date
}

export interface UploadMetadata {
  type?: DocumentTypeValue
  title?: string
  description?: string
  patientId?: string
  facilityKind?: 'HOSPITAL' | 'BLOOD_BANK'
  facilityId?: string
}

export interface UploadFileInput {
  data: Buffer
  mimeType: string | undefined
  fileName?: string
}

export interface DocumentListQuery {
  limit?: number
  type?: DocumentTypeValue
  status?: DocumentStatus
}

export interface DocumentShareInput {
  sharedWithUserId?: string
  sharedWithFacilityKind?: 'HOSPITAL' | 'BLOOD_BANK'
  sharedWithFacilityId?: string
  consent: boolean
  consentVersion?: string
  expiresInDays?: number
}

export interface DocumentAccessMeta extends RequestMeta {
  actorRole?: string | null
}

type AccessRole = 'OWNER' | 'SHARED'

const PERM_MANAGE_OWN = 'documents.manage.own'
const PERM_READ = 'documents.read'

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function requirePermission(actor: DocumentActor, permission: string): void {
  if (!actor.permissions.includes(permission)) {
    throw new AppError(403, 'FORBIDDEN', `Permission ${permission} is required.`)
  }
}

function isAdmin(actor: DocumentActor): boolean {
  return actor.permissions.includes('requests.read.any')
}

function actorRole(actor: DocumentActor, meta: DocumentAccessMeta): string | null {
  return meta.actorRole ?? actor.roles[0] ?? null
}

async function recordAudit(
  client: PrismaClient,
  actor: DocumentActor,
  action: string,
  documentId: string | null,
  meta: DocumentAccessMeta,
  metadata: Record<string, unknown>,
): Promise<void> {
  await safeAudit(client, {
    actorId: actor.userId,
    actorRole: actorRole(actor, meta),
    action,
    entityType: 'MedicalDocument',
    entityId: documentId,
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
    traceId: meta.traceId,
    metadata: metadata as never,
  })
}

async function recordAccessLog(
  client: PrismaClient,
  actor: DocumentActor,
  documentId: string,
  action: string,
  meta: DocumentAccessMeta,
  outcome: 'ALLOWED' | 'DENIED' = 'ALLOWED',
  metadata?: Record<string, unknown>,
): Promise<void> {
  try {
    await client.documentAccessLog.create({
      data: {
        documentId,
        actorId: actor.userId,
        actorRole: actorRole(actor, meta),
        action,
        outcome,
        ipHash: meta.ipHash,
        userAgent: meta.userAgent,
        traceId: meta.traceId,
        ...(metadata === undefined ? {} : { metadata: metadata as never }),
      },
    })
  } catch {
    // Access logging must never expose content or break the main result.
    logger.warn({ documentId, action }, 'Document access log write failed')
  }
}

async function recordDenied(client: PrismaClient, actor: DocumentActor, doc: MedicalDocument, action: string, meta: DocumentAccessMeta) {
  await recordAccessLog(client, actor, doc.id, action, meta, 'DENIED')
  await recordAudit(client, actor, 'DOCUMENT_ACCESS_DENIED', doc.id, meta, { documentId: doc.id, action })
}

function documentDto(doc: MedicalDocument, now: Date) {
  return {
    id: doc.id,
    ownerId: doc.ownerId,
    patientId: doc.patientId ?? null,
    facility: doc.facilityId && doc.facilityKind ? { kind: doc.facilityKind, id: doc.facilityId } : null,
    type: doc.type,
    title: doc.title,
    description: doc.description ?? null,
    status: doc.status,
    version: doc.version,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    checksumSha256: doc.checksumSha256,
    encryptedAtRest: doc.encryptedAtRest,
    storageProvider: doc.storageProvider,
    classification: {
      type: doc.type,
      source: doc.classificationSource ?? null,
      confidence: num(doc.classificationConfidence),
    },
    retentionUntil: doc.retentionUntil instanceof Date ? doc.retentionUntil.toISOString() : new Date(doc.retentionUntil).toISOString(),
    retentionExpired: isRetentionExpired(new Date(doc.retentionUntil), now),
    error: doc.errorCode ? { code: doc.errorCode, message: doc.errorMessage ?? 'Processing failed.' } : null,
    attemptCount: doc.attemptCount,
    lastProcessedAt: doc.lastProcessedAt ? new Date(doc.lastProcessedAt).toISOString() : null,
    deletedAt: doc.deletedAt ? new Date(doc.deletedAt).toISOString() : null,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
  }
}

function safeDecrypt(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    return decryptField(value)
  } catch {
    return null
  }
}

function extractionDto(
  extraction: DocumentExtraction | null,
  doc: MedicalDocument,
  options: { includeText: boolean },
) {
  if (!extraction) {
    return {
      available: false,
      version: doc.version,
      ocrStatus: 'NOT_CONFIGURED' as OcrStatusValue,
      ocrProvider: 'none',
      ocrError: null,
      textLength: 0,
      ocrConfidence: null,
      language: null,
      text: null as string | null,
      textLabel: null as string | null,
      structuredFields: null,
      summary: null,
      limitations: [...NO_OCR_LIMITATIONS, ...DOCUMENT_LIMITATIONS.slice(0, 4)],
      createdAt: null as string | null,
      classification: {
        type: doc.type,
        source: doc.classificationSource ?? null,
        confidence: num(doc.classificationConfidence),
      },
    }
  }
  const ocrStatus = extraction.ocrStatus as OcrStatusValue
  const text = options.includeText && ocrStatus === OCR_STATUS.SUCCEEDED ? safeDecrypt(extraction.textEncrypted) : null
  const summaryText = extraction.summaryEncrypted ? safeDecrypt(extraction.summaryEncrypted) : null
  const limitations = Array.isArray(extraction.summaryLimitations)
    ? (extraction.summaryLimitations as unknown[]).filter((item): item is string => typeof item === 'string')
    : ocrStatus === OCR_STATUS.SUCCEEDED
      ? [...SUMMARY_LIMITATIONS]
      : [...NO_OCR_LIMITATIONS]
  const baseLimitations = ocrStatus === OCR_STATUS.NOT_CONFIGURED
    ? [...NO_OCR_LIMITATIONS]
    : ocrStatus === OCR_STATUS.FAILED
      ? ['OCR processing failed. No text was extracted from this version. The stored file is safe; retry processing later.']
      : ['OCR text may contain recognition errors. Verify every value against the original document.']
  return {
    available: true,
    version: extraction.version,
    ocrStatus,
    ocrProvider: extraction.ocrProvider,
    ocrError: extraction.ocrError ?? null,
    textLength: extraction.textLength,
    ocrConfidence: num(extraction.ocrConfidence),
    language: extraction.language ?? null,
    text: text !== null ? clampText(text, MAX_TEXT_CHARS) : null,
    textLabel:
      text !== null
        ? 'OCR text — may contain recognition errors. Verify against the original document.'
        : ocrStatus === OCR_STATUS.SUCCEEDED
          ? 'OCR text is unavailable (it may have been stored with a different encryption key).'
          : null,
    structuredFields: extraction.structuredFields ?? null,
    summary: summaryText && extraction.summaryGeneratedBy
      ? {
          text: summaryText,
          generatedBy: extraction.summaryGeneratedBy,
          providerStatus: extraction.summaryProviderStatus ?? 'NOT_CONFIGURED',
          limitations,
          label:
            extraction.summaryGeneratedBy === 'DETERMINISTIC'
              ? 'Rule-based generated summary (no AI model configured). May be incomplete or wrong. Not medical advice.'
              : 'AI-generated summary. May be incomplete or wrong. Not medical advice.',
        }
      : null,
    limitations: [...new Set([...baseLimitations, ...DOCUMENT_LIMITATIONS.slice(0, 4)])],
    createdAt: new Date(extraction.createdAt).toISOString(),
    classification: {
      type: doc.type,
      source: doc.classificationSource ?? extraction.classificationSource ?? null,
      confidence: num(doc.classificationConfidence) ?? num(extraction.classificationConfidence),
    },
  }
}

function versionDto(version: DocumentVersion) {
  return {
    id: version.id,
    version: version.version,
    mimeType: version.mimeType,
    sizeBytes: version.sizeBytes,
    checksumSha256: version.checksumSha256,
    note: version.note ?? null,
    uploadedById: version.uploadedById,
    createdAt: new Date(version.createdAt).toISOString(),
  }
}

function shareDto(share: DocumentShare, now: Date) {
  const active = !share.revokedAt && new Date(share.expiresAt).getTime() > now.getTime()
  return {
    id: share.id,
    documentId: share.documentId,
    target: share.sharedWithUserId
      ? { kind: 'USER' as const, userId: share.sharedWithUserId }
      : { kind: 'FACILITY' as const, facilityKind: share.sharedWithFacilityKind, facilityId: share.sharedWithFacilityId },
    consentVersion: share.consentVersion,
    consentGrantedAt: new Date(share.consentGrantedAt).toISOString(),
    expiresAt: new Date(share.expiresAt).toISOString(),
    revokedAt: share.revokedAt ? new Date(share.revokedAt).toISOString() : null,
    active,
    createdAt: new Date(share.createdAt).toISOString(),
  }
}

async function loadDocument(client: PrismaClient, id: string): Promise<MedicalDocument | null> {
  return client.medicalDocument.findFirst({ where: { id } })
}

async function shareMatchesActor(client: PrismaClient, doc: MedicalDocument, actor: DocumentActor, now: Date): Promise<boolean> {
  const shares = await client.documentShare.findMany({
    where: {
      documentId: doc.id,
      revokedAt: null,
      expiresAt: { gt: now },
    },
  })
  if (shares.length === 0) return false
  if (shares.some(share => share.sharedWithUserId === actor.userId)) return true
  const facilityShares = shares.filter(share => share.sharedWithFacilityId && share.sharedWithFacilityKind)
  if (facilityShares.length === 0) return false
  const hospitalIds = facilityShares
    .filter(share => share.sharedWithFacilityKind === 'HOSPITAL')
    .map(share => share.sharedWithFacilityId!)
  const bankIds = facilityShares
    .filter(share => share.sharedWithFacilityKind === 'BLOOD_BANK')
    .map(share => share.sharedWithFacilityId!)
  if (hospitalIds.length > 0) {
    const link = await client.hospitalStaff.findFirst({
      where: { userId: actor.userId, isActive: true, hospitalId: { in: hospitalIds } },
    })
    if (link) return true
  }
  if (bankIds.length > 0) {
    const link = await client.bloodBankStaff.findFirst({
      where: { userId: actor.userId, isActive: true, bloodBankId: { in: bankIds } },
    })
    if (link) return true
  }
  return false
}

async function resolveAccess(
  client: PrismaClient,
  actor: DocumentActor,
  doc: MedicalDocument,
  action: string,
  meta: DocumentAccessMeta,
  deps: DocumentServiceDeps,
): Promise<AccessRole> {
  const now = deps.now()
  if (doc.ownerId === actor.userId) return 'OWNER'
  const matched = await shareMatchesActor(client, doc, actor, now)
  if (matched) {
    if (!actor.permissions.includes(PERM_READ)) {
      await recordAudit(client, actor, 'DOCUMENT_ACCESS_DENIED', doc.id, meta, { documentId: doc.id, action, reason: 'PERMISSION' })
      throw new AppError(403, 'FORBIDDEN', `Permission ${PERM_READ} is required to read shared documents.`)
    }
    return 'SHARED'
  }
  await recordDenied(client, actor, doc, action, meta)
  throw new AppError(404, 'NOT_FOUND', 'Document not found.')
}

function assertAvailableForAccess(doc: MedicalDocument, role: AccessRole, now: Date): void {
  if (doc.deletedAt || doc.status === 'DELETED') {
    if (role === 'OWNER') throw new AppError(410, 'GONE', 'This document was deleted.')
    throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  }
  if (isRetentionExpired(new Date(doc.retentionUntil), now)) {
    if (role === 'OWNER') throw new AppError(410, 'GONE', 'The document retention period has ended.')
    throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  }
}

async function validateFacility(
  client: PrismaClient,
  actor: DocumentActor,
  metadata: UploadMetadata,
): Promise<{ facilityKind: string | null; facilityId: string | null }> {
  if (!metadata.facilityKind && !metadata.facilityId) return { facilityKind: null, facilityId: null }
  if (!metadata.facilityKind || !metadata.facilityId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'facilityKind and facilityId must be provided together.')
  }
  if (metadata.facilityKind === 'HOSPITAL') {
    const hospital = await client.hospital.findFirst({ where: { id: metadata.facilityId } })
    if (!hospital) throw new AppError(400, 'VALIDATION_ERROR', 'Facility not found.')
    if (!isAdmin(actor)) {
      const link = await client.hospitalStaff.findFirst({
        where: { userId: actor.userId, hospitalId: metadata.facilityId, isActive: true },
      })
      if (!link) throw new AppError(403, 'FORBIDDEN', 'You are not active staff of this hospital.')
    }
  } else {
    const bank = await client.bloodBank.findFirst({ where: { id: metadata.facilityId } })
    if (!bank) throw new AppError(400, 'VALIDATION_ERROR', 'Facility not found.')
    if (!isAdmin(actor)) {
      const link = await client.bloodBankStaff.findFirst({
        where: { userId: actor.userId, bloodBankId: metadata.facilityId, isActive: true },
      })
      if (!link) throw new AppError(403, 'FORBIDDEN', 'You are not active staff of this blood bank.')
    }
  }
  return { facilityKind: metadata.facilityKind, facilityId: metadata.facilityId }
}

async function validatePatient(client: PrismaClient, actor: DocumentActor, patientId?: string): Promise<string | null> {
  if (!patientId) return null
  const patient = await client.patient.findFirst({ where: { id: patientId } })
  if (!patient) throw new AppError(400, 'VALIDATION_ERROR', 'Patient profile not found.')
  if (patient.userId !== actor.userId && !actor.permissions.includes(PERM_READ)) {
    throw new AppError(403, 'FORBIDDEN', 'You cannot attach a document to another patient profile.')
  }
  return patient.id
}

async function processDocument(
  client: PrismaClient,
  actor: DocumentActor,
  doc: MedicalDocument,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
): Promise<MedicalDocument> {
  let current: MedicalDocument = await client.medicalDocument.update({
    where: { id: doc.id },
    data: {
      status: 'PROCESSING',
      attemptCount: doc.attemptCount + 1,
      errorCode: null,
      errorMessage: null,
    },
  })
  await recordAccessLog(client, actor, doc.id, 'PROCESSING_STARTED', meta, 'ALLOWED', { version: current.version })

  let fileData: Buffer
  try {
    fileData = await deps.storage.get(current.storageKey)
  } catch {
    return failProcessing(client, actor, current, deps, meta, 'STORAGE_READ_FAILED', 'The stored document could not be read for processing.')
  }

  const ocrStatus = deps.ocr.getStatus()
  if (ocrStatus.status !== 'CONFIGURED') {
    const classification = deps.classifier.classify({
      fileName: doc.title,
      title: doc.title,
      typeHint: current.type as DocumentTypeValue,
    })
    const nextType: DocumentType = current.type === 'OTHER' ? classification.type : current.type
    const classificationSource = current.type === 'OTHER' ? classification.source : 'USER_PROVIDED'
    const confidence = current.type === 'OTHER' ? classification.confidence : 1
    const finishedNow = deps.now()
    await client.documentExtraction.create({
      data: {
        documentId: current.id,
        version: current.version,
        ocrProvider: ocrStatus.provider,
        ocrStatus: OCR_STATUS.NOT_CONFIGURED,
        ocrError: null,
        textEncrypted: null,
        textLength: 0,
        ocrConfidence: null,
        language: null,
        summaryEncrypted: null,
        summaryGeneratedBy: null,
        summaryProviderStatus: deps.summaryProvider.getStatus().status,
        summaryLimitations: [...NO_OCR_LIMITATIONS] as never,
        classificationSource,
        classificationConfidence: confidence,
      },
    })
    current = await client.medicalDocument.update({
      where: { id: current.id },
      data: {
        status: 'PROCESSED_NO_OCR',
        type: nextType,
        classificationSource,
        classificationConfidence: confidence,
        errorCode: 'OCR_NOT_CONFIGURED',
        errorMessage: ocrStatus.message.slice(0, 300),
        lastProcessedAt: finishedNow,
      },
    })
    await recordAccessLog(client, actor, current.id, 'PROCESSING_SUCCEEDED', meta, 'ALLOWED', {
      version: current.version,
      ocrStatus: OCR_STATUS.NOT_CONFIGURED,
      documentStatus: current.status,
    })
    await recordAudit(client, actor, 'DOCUMENT_PROCESSING_COMPLETED', current.id, meta, {
      documentId: current.id,
      version: current.version,
      status: current.status,
      ocrStatus: OCR_STATUS.NOT_CONFIGURED,
    })
    return current
  }

  try {
    const ocrResult = await deps.ocr.extract({
      data: fileData,
      mimeType: current.mimeType,
      fileName: `${current.title}.${current.mimeType === 'application/pdf' ? 'pdf' : current.mimeType === 'image/png' ? 'png' : 'jpg'}`,
    })
    const text = clampText(ocrResult.text ?? '', MAX_TEXT_CHARS)
    const ocrConfidence = normalizeConfidence(ocrResult.confidence)
    const classification = deps.classifier.classify({
      fileName: doc.title,
      title: doc.title,
      typeHint: current.type as DocumentTypeValue,
      text,
    })
    const nextType: DocumentType = current.type === 'OTHER' ? classification.type : current.type
    const classificationSource = current.type === 'OTHER' ? classification.source : 'USER_PROVIDED'
    const confidence = current.type === 'OTHER' ? classification.confidence : 1
    const structuredFields = deps.extractor.extract({ text, ocrConfidence })
    let summary = await deps.summaryProvider.summarize({ text, title: doc.title, type: nextType as DocumentTypeValue })
    if (summary.generatedBy !== 'DETERMINISTIC' && !isSummarySafe(summary.summary)) {
      const fallback = await new DeterministicSummaryProvider().summarize({
        text,
        title: doc.title,
        type: nextType as DocumentTypeValue,
      })
      summary = {
        ...fallback,
        limitations: [
          ...fallback.limitations,
          'External summary failed the clinical safety guard; a rule-based extractive summary was used instead.',
        ],
      }
    }
    const finishedNow = deps.now()
    await client.documentExtraction.create({
      data: {
        documentId: current.id,
        version: current.version,
        ocrProvider: deps.ocr.name,
        ocrStatus: OCR_STATUS.SUCCEEDED,
        ocrError: null,
        textEncrypted: encryptField(text),
        textLength: text.length,
        ocrConfidence,
        language: ocrResult.language ?? null,
        structuredFields: structuredFields as never,
        summaryEncrypted: encryptField(summary.summary),
        summaryGeneratedBy: summary.generatedBy,
        summaryProviderStatus: summary.providerStatus,
        summaryLimitations: summary.limitations as never,
        classificationSource,
        classificationConfidence: confidence,
      },
    })
    current = await client.medicalDocument.update({
      where: { id: current.id },
      data: {
        status: 'PROCESSED',
        type: nextType,
        classificationSource,
        classificationConfidence: confidence,
        errorCode: null,
        errorMessage: null,
        lastProcessedAt: finishedNow,
      },
    })
    await recordAccessLog(client, actor, current.id, 'PROCESSING_SUCCEEDED', meta, 'ALLOWED', {
      version: current.version,
      ocrStatus: OCR_STATUS.SUCCEEDED,
      documentStatus: current.status,
      textLength: text.length,
    })
    await recordAudit(client, actor, 'DOCUMENT_PROCESSING_COMPLETED', current.id, meta, {
      documentId: current.id,
      version: current.version,
      status: current.status,
      ocrStatus: OCR_STATUS.SUCCEEDED,
      textLength: text.length,
      summaryGeneratedBy: summary.generatedBy,
    })
    return current
  } catch (error) {
    const message =
      error instanceof OcrProviderError
        ? error.message
        : error instanceof OcrNotConfiguredError
          ? error.message
          : 'OCR processing failed. Check the provider and retry.'
    return failProcessing(client, actor, current, deps, meta, 'OCR_FAILED', message)
  }
}

async function failProcessing(
  client: PrismaClient,
  actor: DocumentActor,
  current: MedicalDocument,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
  errorCode: string,
  message: string,
): Promise<MedicalDocument> {
  const safeMessage = message.slice(0, 300)
  const finishedNow = deps.now()
  await client.documentExtraction.create({
    data: {
      documentId: current.id,
      version: current.version,
      ocrProvider: deps.ocr.name,
      ocrStatus: OCR_STATUS.FAILED,
      ocrError: safeMessage,
      textEncrypted: null,
      textLength: 0,
      ocrConfidence: null,
      language: null,
      summaryEncrypted: null,
      summaryGeneratedBy: null,
      summaryProviderStatus: 'NOT_CONFIGURED',
      summaryLimitations: [
        'Processing failed. No OCR text, structured fields or generated summary exist for this version.',
        'The encrypted file is still stored. Retry processing later.',
      ] as never,
      classificationSource: current.classificationSource,
      classificationConfidence: current.classificationConfidence,
    },
  })
  const failed = await client.medicalDocument.update({
    where: { id: current.id },
    data: {
      status: 'FAILED',
      errorCode,
      errorMessage: safeMessage,
      lastProcessedAt: finishedNow,
    },
  })
  await recordAccessLog(client, actor, failed.id, 'PROCESSING_FAILED', meta, 'ALLOWED', {
    version: failed.version,
    errorCode,
  })
  await recordAudit(client, actor, 'DOCUMENT_PROCESSING_FAILED', failed.id, meta, {
    documentId: failed.id,
    version: failed.version,
    errorCode,
  })
  return failed
}

async function latestExtraction(client: PrismaClient, documentId: string): Promise<DocumentExtraction | null> {
  return client.documentExtraction.findFirst({
    where: { documentId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
}

export async function uploadDocument(
  client: PrismaClient,
  actor: DocumentActor,
  file: UploadFileInput,
  metadata: UploadMetadata,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const validated = validateFileUpload({
    mimeType: file.mimeType,
    ...(file.fileName !== undefined ? { fileName: file.fileName } : {}),
    data: file.data,
    maxBytes: deps.maxUploadBytes,
  })
  const patientId = await validatePatient(client, actor, metadata.patientId)
  const facility = await validateFacility(client, actor, metadata)
  const stored = await deps.storage.put(file.data)
  const now = deps.now()
  const initialType: DocumentType = (metadata.type ?? 'OTHER') as DocumentType
  const doc = await client.medicalDocument.create({
    data: {
      ownerId: actor.userId,
      patientId,
      facilityKind: facility.facilityKind,
      facilityId: facility.facilityId,
      type: initialType,
      title: sanitizeTitle(metadata.title ?? validated.fileName),
      description: sanitizeDescription(metadata.description),
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      checksumSha256: validated.checksumSha256,
      storageKey: stored.storageKey,
      storageProvider: stored.storageProvider,
      encryptedAtRest: stored.encryptedAtRest,
      status: 'UPLOADED',
      version: 1,
      retentionUntil: retentionDeadline(now, deps.retentionDays),
      classificationSource: metadata.type && metadata.type !== 'OTHER' ? 'USER_PROVIDED' : null,
      classificationConfidence: metadata.type && metadata.type !== 'OTHER' ? 1 : null,
    },
  })
  await client.documentVersion.create({
    data: {
      documentId: doc.id,
      version: 1,
      storageKey: stored.storageKey,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      checksumSha256: validated.checksumSha256,
      uploadedById: actor.userId,
    },
  })
  await recordAccessLog(client, actor, doc.id, 'UPLOAD', meta)
  await recordAudit(client, actor, 'DOCUMENT_UPLOADED', doc.id, meta, {
    documentId: doc.id,
    type: doc.type,
    status: doc.status,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    version: doc.version,
    encryptedAtRest: doc.encryptedAtRest,
  })
  const processed = await processDocument(client, actor, doc, deps, meta)
  const extraction = await latestExtraction(client, processed.id)
  return { document: documentDto(processed, deps.now()), extraction: extractionDto(extraction, processed, { includeText: true }) }
}

export async function listOwnDocuments(client: PrismaClient, actor: DocumentActor, query: DocumentListQuery, deps: DocumentServiceDeps) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const limit = query.limit ?? 20
  const rows = await client.medicalDocument.findMany({
    where: {
      ownerId: actor.userId,
      deletedAt: null,
      ...(query.type ? { type: query.type } : {}),
      ...(query.status ? { status: query.status } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
  })
  const now = deps.now()
  return {
    items: rows.filter(doc => doc.status !== 'DELETED').map(doc => documentDto(doc, now)),
    count: rows.length,
    limitations: DOCUMENT_LIMITATIONS,
  }
}

export async function listSharedDocuments(client: PrismaClient, actor: DocumentActor, query: { limit?: number; type?: DocumentTypeValue }, deps: DocumentServiceDeps) {
  requirePermission(actor, PERM_READ)
  const now = deps.now()
  const [hospitalLinks, bankLinks] = await Promise.all([
    client.hospitalStaff.findMany({ where: { userId: actor.userId, isActive: true } }),
    client.bloodBankStaff.findMany({ where: { userId: actor.userId, isActive: true } }),
  ])
  const hospitalIds = hospitalLinks.map(link => link.hospitalId)
  const bankIds = bankLinks.map(link => link.bloodBankId)
  const or: Array<Record<string, unknown>> = [{ sharedWithUserId: actor.userId }]
  if (hospitalIds.length > 0) {
    or.push({ sharedWithFacilityKind: 'HOSPITAL', sharedWithFacilityId: { in: hospitalIds } })
  }
  if (bankIds.length > 0) {
    or.push({ sharedWithFacilityKind: 'BLOOD_BANK', sharedWithFacilityId: { in: bankIds } })
  }
  const shares = await client.documentShare.findMany({
    where: { revokedAt: null, expiresAt: { gt: now }, OR: or },
    orderBy: { createdAt: 'desc' },
  })
  const shareByDoc = new Map<string, DocumentShare>()
  for (const share of shares) if (!shareByDoc.has(share.documentId)) shareByDoc.set(share.documentId, share)
  const ids = [...shareByDoc.keys()]
  if (ids.length === 0) return { items: [], count: 0, limitations: DOCUMENT_LIMITATIONS }
  const rows = await client.medicalDocument.findMany({
    where: {
      id: { in: ids },
      deletedAt: null,
      ...(query.type ? { type: query.type } : {}),
      retentionUntil: { gt: now },
    },
    orderBy: { createdAt: 'desc' },
    take: query.limit ?? 20,
  })
  return {
    items: rows
      .filter(doc => doc.status !== 'DELETED')
      .map(doc => {
        const share = shareByDoc.get(doc.id)
        return {
          ...documentDto(doc, now),
          access: {
            role: 'SHARED' as const,
            canManage: false,
            sharedVia: share?.sharedWithUserId
              ? { kind: 'USER' as const, userId: share.sharedWithUserId }
              : { kind: 'FACILITY' as const, facilityKind: share?.sharedWithFacilityKind, facilityId: share?.sharedWithFacilityId },
            shareExpiresAt: share ? new Date(share.expiresAt).toISOString() : null,
          },
        }
      }),
    count: rows.length,
    limitations: DOCUMENT_LIMITATIONS,
  }
}

export async function getDocumentDetail(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
  options: { includeText?: boolean; action?: string } = {},
) {
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  const role = await resolveAccess(client, actor, doc, options.action ?? 'VIEW', meta, deps)
  assertAvailableForAccess(doc, role, deps.now())
  const extraction = await latestExtraction(client, doc.id)
  await recordAccessLog(client, actor, doc.id, options.action ?? 'VIEW', meta, 'ALLOWED', { role })
  return {
    document: documentDto(doc, deps.now()),
    extraction: extractionDto(extraction, doc, { includeText: options.includeText ?? true }),
    access: { role, canManage: role === 'OWNER' },
    limitations: DOCUMENT_LIMITATIONS,
  }
}

export async function getDocumentContent(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  const role = await resolveAccess(client, actor, doc, 'DOWNLOAD', meta, deps)
  assertAvailableForAccess(doc, role, deps.now())
  let data: Buffer
  try {
    data = await deps.storage.get(doc.storageKey)
  } catch {
    throw new AppError(404, 'NOT_FOUND', 'The stored document file is unavailable.')
  }
  await recordAccessLog(client, actor, doc.id, 'DOWNLOAD', meta, 'ALLOWED', { role, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes })
  return { data, mimeType: doc.mimeType, fileName: sanitizeTitle(doc.title).replace(/[^A-Za-z0-9._ -]/g, '_') }
}

export async function getDocumentStatus(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  const role = await resolveAccess(client, actor, doc, 'VIEW_STATUS', meta, deps)
  assertAvailableForAccess(doc, role, deps.now())
  const history = await client.documentExtraction.findMany({
    where: { documentId: doc.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 20,
  })
  await recordAccessLog(client, actor, doc.id, 'VIEW_STATUS', meta, 'ALLOWED', { role })
  const dto = documentDto(doc, deps.now())
  return {
    document: dto,
    access: { role, canManage: role === 'OWNER' },
    processing: {
      status: doc.status,
      version: doc.version,
      attemptCount: doc.attemptCount,
      error: dto.error,
      retryable: role === 'OWNER' && (doc.status === 'FAILED' || doc.status === 'PROCESSED_NO_OCR'),
      lastProcessedAt: dto.lastProcessedAt,
      history: history.map(row => ({
        version: row.version,
        ocrStatus: row.ocrStatus,
        ocrProvider: row.ocrProvider,
        ocrError: row.ocrError ?? null,
        textLength: row.textLength,
        createdAt: new Date(row.createdAt).toISOString(),
      })),
    },
    limitations: DOCUMENT_LIMITATIONS,
  }
}

export async function getDocumentExtraction(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  const detail = await getDocumentDetail(client, actor, id, deps, meta, { includeText: true, action: 'VIEW_EXTRACTION' })
  return {
    document: detail.document,
    extraction: { ...detail.extraction, summary: null },
    summaryAvailable: detail.extraction.summary !== null,
    access: detail.access,
    limitations: detail.limitations,
    notice: 'Extracted information only. Generated summaries are available from the summary endpoint. Values, units and reference ranges are OCR-based suggestions; verify against the original document.',
  }
}

export async function getDocumentSummary(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  const detail = await getDocumentDetail(client, actor, id, deps, meta, { includeText: false, action: 'VIEW_SUMMARY' })
  return {
    document: detail.document,
    summary: detail.extraction.summary,
    ocrStatus: detail.extraction.ocrStatus,
    extractionVersion: detail.extraction.version,
    limitations: detail.extraction.limitations,
    access: detail.access,
    notice: 'Generated summaries may be incomplete or wrong and are not medical advice. Raw OCR text is not returned here. This is not a diagnosis or prescription.',
  }
}

export async function retryDocumentProcessing(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  assertAvailableForAccess(doc, 'OWNER', deps.now())
  if (doc.status !== 'FAILED' && doc.status !== 'PROCESSED_NO_OCR') {
    throw new AppError(409, 'CONFLICT', 'Processing can be retried only after a failure or when OCR was not configured.')
  }
  await recordAudit(client, actor, 'DOCUMENT_RETRY_REQUESTED', doc.id, meta, {
    documentId: doc.id,
    version: doc.version,
    previousStatus: doc.status,
  })
  const processed = await processDocument(client, actor, doc, deps, meta)
  const extraction = await latestExtraction(client, processed.id)
  return { document: documentDto(processed, deps.now()), extraction: extractionDto(extraction, processed, { includeText: true }) }
}

export async function addDocumentVersion(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  file: UploadFileInput,
  input: { title?: string; note?: string },
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  assertAvailableForAccess(doc, 'OWNER', deps.now())
  if (doc.version >= MAX_VERSIONS) throw new AppError(409, 'CONFLICT', `A document can have at most ${MAX_VERSIONS} versions.`)
  const validated = validateFileUpload({
    mimeType: file.mimeType,
    ...(file.fileName !== undefined ? { fileName: file.fileName } : {}),
    data: file.data,
    maxBytes: deps.maxUploadBytes,
  })
  const stored = await deps.storage.put(file.data)
  const nextVersion = doc.version + 1
  await client.documentVersion.create({
    data: {
      documentId: doc.id,
      version: nextVersion,
      storageKey: stored.storageKey,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      checksumSha256: validated.checksumSha256,
      uploadedById: actor.userId,
      note: sanitizeDescription(input.note),
    },
  })
  const updated = await client.medicalDocument.update({
    where: { id: doc.id },
    data: {
      version: nextVersion,
      storageKey: stored.storageKey,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      checksumSha256: validated.checksumSha256,
      status: 'UPLOADED',
      errorCode: null,
      errorMessage: null,
      ...(input.title ? { title: sanitizeTitle(input.title) } : {}),
    },
  })
  await recordAccessLog(client, actor, doc.id, 'VERSION_ADD', meta, 'ALLOWED', { version: nextVersion })
  await recordAudit(client, actor, 'DOCUMENT_VERSION_ADDED', doc.id, meta, {
    documentId: doc.id,
    version: nextVersion,
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
  })
  const processed = await processDocument(client, actor, updated, deps, meta)
  const extraction = await latestExtraction(client, processed.id)
  return { document: documentDto(processed, deps.now()), extraction: extractionDto(extraction, processed, { includeText: true }) }
}

export async function listDocumentVersions(client: PrismaClient, actor: DocumentActor, id: string, deps: DocumentServiceDeps) {
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  const role = await resolveAccess(client, actor, doc, 'VIEW', { ipHash: null, userAgent: null, traceId: null }, deps)
  assertAvailableForAccess(doc, role, deps.now())
  const versions = await client.documentVersion.findMany({
    where: { documentId: doc.id },
    orderBy: { version: 'desc' },
  })
  return { documentId: doc.id, currentVersion: doc.version, items: versions.map(versionDto) }
}

export async function grantDocumentShare(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  input: DocumentShareInput,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  assertAvailableForAccess(doc, 'OWNER', deps.now())
  if (input.consent !== true) {
    throw new AppError(400, 'CONSENT_REQUIRED', 'Explicit owner consent is required to share a document.')
  }
  const now = deps.now()
  const shareMaxDays = deps.shareMaxDays
  const requestedDays = input.expiresInDays ?? Math.min(MAX_SHARE_DAYS_DEFAULT, shareMaxDays)
  if (requestedDays > shareMaxDays) {
    throw new AppError(400, 'VALIDATION_ERROR', `A share can last at most ${shareMaxDays} days.`)
  }
  const consentVersion = input.consentVersion ?? DOCUMENT_CONSENT_VERSION
  let facilityKind: string | null = null
  let facilityId: string | null = null
  let userId: string | null = null
  if (input.sharedWithUserId) {
    if (input.sharedWithUserId === actor.userId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'You cannot share a document with yourself.')
    }
    const target = await client.user.findFirst({ where: { id: input.sharedWithUserId, deletedAt: null } })
    if (!target) throw new AppError(404, 'NOT_FOUND', 'Share recipient account not found.')
    userId = target.id
  } else if (input.sharedWithFacilityId && input.sharedWithFacilityKind) {
    const exists = input.sharedWithFacilityKind === 'HOSPITAL'
      ? await client.hospital.findFirst({ where: { id: input.sharedWithFacilityId } })
      : await client.bloodBank.findFirst({ where: { id: input.sharedWithFacilityId } })
    if (!exists) throw new AppError(404, 'NOT_FOUND', 'Share recipient facility not found.')
    facilityKind = input.sharedWithFacilityKind
    facilityId = input.sharedWithFacilityId
  } else {
    throw new AppError(400, 'VALIDATION_ERROR', 'Provide exactly one share target.')
  }
  const expiresAt = new Date(now.getTime() + requestedDays * 24 * 60 * 60 * 1000)
  const share = await client.documentShare.create({
    data: {
      documentId: doc.id,
      sharedWithUserId: userId,
      sharedWithFacilityKind: facilityKind,
      sharedWithFacilityId: facilityId,
      consentVersion,
      consentGrantedAt: now,
      expiresAt,
      createdById: actor.userId,
    },
  })
  await recordAccessLog(client, actor, doc.id, 'SHARE_GRANT', meta, 'ALLOWED', {
    shareId: share.id,
    targetKind: userId ? 'USER' : 'FACILITY',
    expiresAt: expiresAt.toISOString(),
  })
  await recordAudit(client, actor, 'DOCUMENT_SHARE_GRANTED', doc.id, meta, {
    documentId: doc.id,
    shareId: share.id,
    targetKind: userId ? 'USER' : 'FACILITY',
    targetUserId: userId,
    targetFacilityKind: facilityKind,
    targetFacilityId: facilityId,
    consentVersion,
    expiresAt: expiresAt.toISOString(),
  })
  return { share: shareDto(share, now) }
}

export async function listDocumentShares(client: PrismaClient, actor: DocumentActor, id: string, deps: DocumentServiceDeps) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  const shares = await client.documentShare.findMany({
    where: { documentId: doc.id },
    orderBy: { createdAt: 'desc' },
  })
  const now = deps.now()
  return { documentId: doc.id, items: shares.map(share => shareDto(share, now)) }
}

export async function revokeDocumentShare(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  shareId: string,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  const share = await client.documentShare.findFirst({ where: { id: shareId, documentId: doc.id } })
  if (!share) throw new AppError(404, 'NOT_FOUND', 'Share not found.')
  if (share.revokedAt) throw new AppError(409, 'CONFLICT', 'This share is already revoked.')
  const now = deps.now()
  const updated = await client.documentShare.update({
    where: { id: share.id },
    data: { revokedAt: now, revokedById: actor.userId },
  })
  await recordAccessLog(client, actor, doc.id, 'SHARE_REVOKE', meta, 'ALLOWED', { shareId: share.id })
  await recordAudit(client, actor, 'DOCUMENT_SHARE_REVOKED', doc.id, meta, {
    documentId: doc.id,
    shareId: share.id,
  })
  return { share: shareDto(updated, now) }
}

export async function deleteDocument(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  reason: string | undefined,
  deps: DocumentServiceDeps,
  meta: DocumentAccessMeta,
) {
  requirePermission(actor, PERM_MANAGE_OWN)
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.deletedAt || doc.status === 'DELETED') throw new AppError(410, 'GONE', 'This document was already deleted.')
  const now = deps.now()
  const versions = await client.documentVersion.findMany({ where: { documentId: doc.id } })
  const keys = new Set<string>([doc.storageKey, ...versions.map(version => version.storageKey)])
  for (const key of keys) {
    if (!isValidStorageKey(key)) continue
    try {
      await deps.storage.remove(key)
    } catch {
      // The metadata delete and audit still proceed; storage errors are not logged with content.
    }
  }
  const activeShares = await client.documentShare.findMany({
    where: { documentId: doc.id, revokedAt: null, expiresAt: { gt: now } },
  })
  if (activeShares.length > 0) {
    await client.documentShare.updateMany({
      where: { documentId: doc.id, revokedAt: null },
      data: { revokedAt: now, revokedById: actor.userId },
    })
  }
  const deleted = await client.medicalDocument.update({
    where: { id: doc.id },
    data: {
      status: 'DELETED',
      deletedAt: now,
      deletionReason: sanitizeDescription(reason),
    },
  })
  await recordAccessLog(client, actor, doc.id, 'DELETE', meta, 'ALLOWED', {
    versionsRemoved: keys.size,
    sharesRevoked: activeShares.length,
  })
  await recordAudit(client, actor, 'DOCUMENT_DELETED', doc.id, meta, {
    documentId: doc.id,
    versionsRemoved: keys.size,
    sharesRevoked: activeShares.length,
  })
  return {
    deleted: true,
    documentId: deleted.id,
    deletedAt: now.toISOString(),
    versionsRemoved: keys.size,
    sharesRevoked: activeShares.length,
    metadataRetained: true,
    retentionRule: 'Encrypted file bytes are removed immediately. Metadata, version rows and audit/access logs are kept for the audit trail.',
  }
}

export async function listDocumentAccessLog(
  client: PrismaClient,
  actor: DocumentActor,
  id: string,
  query: { limit?: number },
  _deps: DocumentServiceDeps,
) {
  const doc = await loadDocument(client, id)
  if (!doc) throw new AppError(404, 'NOT_FOUND', 'Document not found.')
  if (doc.ownerId !== actor.userId && !isAdmin(actor)) {
    throw new AppError(403, 'FORBIDDEN', 'Only the document owner or an administrator can read the access log.')
  }
  const rows = await client.documentAccessLog.findMany({
    where: { documentId: doc.id },
    orderBy: { createdAt: 'desc' },
    take: query.limit ?? 50,
  })
  return {
    documentId: doc.id,
    items: rows.map(row => ({
      id: row.id,
      action: row.action,
      outcome: row.outcome,
      actorId: row.actorId,
      actorRole: row.actorRole ?? null,
      metadata: row.metadata ?? null,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    note: 'Access log entries store metadata only. Document contents are never logged.',
  }
}

export const DEFAULT_SUMMARY_PROVIDER = new DeterministicSummaryProvider()
