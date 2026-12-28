import express, { type Express, type RequestHandler } from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { AppError } from '../src/lib/errors.ts'
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.ts'
import { requestId } from '../src/middleware/requestId.ts'
import { AGENTS, detectWriteIntent, routeMessage } from '../src/modules/assistant/agents.ts'
import { createDefaultToolRegistry, defaultToolMetadata, TOOL_PERMISSIONS } from '../src/modules/assistant/tools.ts'
import type { AssistantActor } from '../src/modules/assistant/types.ts'
import { createDocumentsRouter } from '../src/modules/documents/router.ts'
import {
  DeterministicSummaryProvider,
  OcrProviderError,
  type OcrProvider,
  type OcrProviderStatus,
  type SummaryProvider,
} from '../src/modules/documents/providers.ts'
import {
  createFakeDocumentsClient,
  DOC_FIXED_NOW,
  DOC_IDS,
  MemoryDocumentStorage,
  type FakeDocumentsClient,
} from './documentsFake.ts'

const fakeAuth: RequestHandler = (req, _res, next) => {
  const userId = req.header('x-test-user')
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
    return
  }
  const permissions = (req.header('x-test-perms') ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const roles = (req.header('x-test-roles') ?? 'PATIENT').split(',').map(value => value.trim()).filter(Boolean)
  req.auth = { userId, roles, permissions }
  next()
}

class FakeOcrProvider implements OcrProvider {
  readonly name = 'fake-ocr'
  status: 'NOT_CONFIGURED' | 'CONFIGURED' = 'CONFIGURED'
  mode: 'success' | 'fail' = 'success'
  text = 'Hemoglobin: 13.5 g/dL\nBlood Group: O+\nDate: 2026-12-01\nSynthetic report text.'
  calls = 0

  getStatus(): OcrProviderStatus {
    return this.status === 'CONFIGURED'
      ? { status: 'CONFIGURED', configured: true, provider: this.name, message: 'Fake OCR provider configured for tests.' }
      : { status: 'NOT_CONFIGURED', configured: false, provider: 'none', message: 'OCR provider is NOT_CONFIGURED.' }
  }

  async extract() {
    this.calls += 1
    if (this.mode === 'fail') throw new OcrProviderError('The OCR provider returned HTTP 503.')
    return { text: this.text, confidence: 0.91, language: 'en' }
  }
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nSyntheticPdfContentMarker\n%%EOF\n', 'latin1')
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('SyntheticPngContentMarker')])

class UnsafeSummaryProvider implements SummaryProvider {
  readonly name = 'unsafe-fake-llm'
  getStatus() {
    return { status: 'CONFIGURED' as const, provider: this.name, message: 'Fake external summary provider for safety tests.' }
  }
  async summarize() {
    return {
      summary: 'You have diabetes. Take 500 mg of metformin twice daily.',
      generatedBy: 'LLM' as const,
      providerStatus: 'CONFIGURED' as const,
      limitations: ['Fake external summary.'],
    }
  }
}

function makeHarness(options: { ocr?: OcrProvider; summaryProvider?: SummaryProvider; nowRef?: { value: Date } } = {}) {
  const fake = createFakeDocumentsClient()
  const storage = new MemoryDocumentStorage()
  const ocr = options.ocr ?? new FakeOcrProvider()
  const nowRef = options.nowRef ?? { value: new Date(DOC_FIXED_NOW) }
  const app = express()
  app.use(requestId)
  app.use(express.json())
  app.use(
    '/api/v1/documents',
    createDocumentsRouter({
      client: fake.client,
      authenticate: fakeAuth,
      storage,
      ocr,
      summaryProvider: options.summaryProvider ?? new DeterministicSummaryProvider(),
      maxUploadBytes: 64 * 1024,
      retentionDays: 30,
      shareMaxDays: 7,
      now: () => nowRef.value,
    }),
  )
  app.use(notFoundHandler)
  app.use(errorHandler)
  return { app, fake, storage, ocr, nowRef }
}

function headers(userId: string, permissions: string, roles = 'PATIENT') {
  return { 'x-test-user': userId, 'x-test-perms': permissions, 'x-test-roles': roles }
}

const OWNER = headers(DOC_IDS.owner, 'requests.create,documents.manage.own,documents.read', 'PATIENT')
const OTHER = headers(DOC_IDS.otherPatient, 'requests.create,documents.manage.own,documents.read', 'PATIENT')
const DONOR = headers(DOC_IDS.donorUser, 'donors.manage.self,documents.manage.own,documents.read', 'DONOR')
const STAFF_A = headers(DOC_IDS.hospitalAStaff, 'documents.manage.own,documents.read', 'HOSPITAL_STAFF')
const STAFF_B = headers(DOC_IDS.hospitalBStaff, 'documents.manage.own,documents.read', 'HOSPITAL_STAFF')
const INACTIVE_A = headers(DOC_IDS.hospitalAInactive, 'documents.manage.own,documents.read', 'HOSPITAL_STAFF')
const NO_PERM = headers(DOC_IDS.noDocPerm, 'requests.create', 'PATIENT')
const ADMIN = headers(DOC_IDS.admin, 'requests.read.any,documents.manage.own,documents.read', 'ADMIN')

async function upload(app: Express, actorHeaders: Record<string, string>, options: {
  body?: Buffer
  contentType?: string
  fileName?: string
  query?: string
} = {}) {
  const req = request(app)
    .post(`/api/v1/documents${options.query ?? ''}`)
    .set(actorHeaders)
    .set('Content-Type', options.contentType ?? 'application/pdf')
  if (options.fileName) req.set('x-file-name', options.fileName)
  return req.send(options.body ?? PDF)
}

describe('Document Intelligence API authentication, permissions and upload validation', () => {
  it('requires authentication on every document route', async () => {
    const { app, fake, storage } = makeHarness()
    const endpoints: Array<[string, string]> = [
      ['get', '/api/v1/documents/status'],
      ['post', '/api/v1/documents'],
      ['get', '/api/v1/documents'],
      ['get', '/api/v1/documents/shared'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000/content'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000/status'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000/extraction'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000/summary'],
      ['post', '/api/v1/documents/00000000-0000-4000-8000-000000000000/retry'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000/versions'],
      ['post', '/api/v1/documents/00000000-0000-4000-8000-000000000000/versions'],
      ['post', '/api/v1/documents/00000000-0000-4000-8000-000000000000/share'],
      ['delete', '/api/v1/documents/00000000-0000-4000-8000-000000000000'],
      ['get', '/api/v1/documents/00000000-0000-4000-8000-000000000000/access-log'],
    ]
    for (const [method, path] of endpoints) {
      const response = await request(app)[method as 'get' | 'post' | 'delete'](path).send({})
      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(401)
      expect(response.body.error.code).toBe('UNAUTHENTICATED')
    }
    expect(fake.writes).toEqual([])
    expect(storage.objects.size).toBe(0)
    expect(fake.db.medicalDocuments).toHaveLength(0)
  })

  it('reports capability status honestly and labels OCR NOT_CONFIGURED on upload', async () => {
    const ocr = new FakeOcrProvider()
    ocr.status = 'NOT_CONFIGURED'
    const { app, fake, storage } = makeHarness({ ocr })
    const status = await request(app).get('/api/v1/documents/status').set(OWNER)
    expect(status.status).toBe(200)
    expect(status.body.status.ocr).toMatchObject({ status: 'NOT_CONFIGURED', configured: false })
    expect(status.body.status.storage).toMatchObject({ encryptedAtRest: true, publicUrls: false })
    expect(status.body.status.summary.status).toBe('NOT_CONFIGURED')
    expect(status.body.status.limitations.join(' ')).toContain('never diagnoses')

    const uploaded = await upload(app, OWNER, { fileName: 'blood-report.pdf', query: '?type=BLOOD_REPORT&title=My%20blood%20report' })
    expect(uploaded.status).toBe(201)
    expect(uploaded.body.document).toMatchObject({ status: 'PROCESSED_NO_OCR', type: 'BLOOD_REPORT', version: 1, mimeType: 'application/pdf' })
    expect(uploaded.body.document.error.message).toContain('NOT_CONFIGURED')
    expect(uploaded.body.extraction.ocrStatus).toBe('NOT_CONFIGURED')
    expect(uploaded.body.extraction.text).toBeNull()
    expect(uploaded.body.extraction.summary).toBeNull()
    expect(uploaded.body.extraction.limitations.join(' ')).toContain('OCR provider is NOT_CONFIGURED')
    expect(ocr.calls).toBe(0)
    expect(storage.objects.size).toBe(1)
    expect(fake.db.medicalDocuments).toHaveLength(1)
    expect(fake.db.documentVersions).toHaveLength(1)
    expect(fake.db.auditLogs.map(row => row.action)).toEqual(
      expect.arrayContaining(['DOCUMENT_UPLOADED', 'DOCUMENT_PROCESSING_COMPLETED']),
    )
  })

  it('rejects disallowed media, malicious files, bad names and oversize uploads without storing anything', async () => {
    const { app, fake, storage } = makeHarness()
    const cases: Array<{ name: string; req: () => Promise<request.Response>; status: number; code: string }> = [
      { name: 'text/plain', req: () => upload(app, OWNER, { body: Buffer.from('hello'), contentType: 'text/plain', fileName: 'a.txt' }), status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      { name: 'svg', req: () => upload(app, OWNER, { body: Buffer.from('<svg/>'), contentType: 'image/svg+xml', fileName: 'a.svg' }), status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      { name: 'empty pdf', req: () => upload(app, OWNER, { body: Buffer.alloc(0), fileName: 'a.pdf' }), status: 400, code: 'VALIDATION_ERROR' },
      { name: 'mismatch', req: () => upload(app, OWNER, { body: PNG, contentType: 'application/pdf', fileName: 'a.pdf' }), status: 400, code: 'UNSAFE_FILE' },
      { name: 'active pdf', req: () => upload(app, OWNER, { body: Buffer.from('%PDF-1.4 /JavaScript (alert(1))'), fileName: 'a.pdf' }), status: 400, code: 'UNSAFE_FILE' },
      { name: 'script in image', req: () => upload(app, OWNER, { body: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<script>x</script>')]), contentType: 'image/jpeg', fileName: 'a.jpg' }), status: 400, code: 'UNSAFE_FILE' },
      { name: 'double extension', req: () => upload(app, OWNER, { fileName: 'a.pdf.exe' }), status: 400, code: 'UNSAFE_FILE' },
      { name: 'traversal', req: () => upload(app, OWNER, { fileName: '../a.pdf' }), status: 400, code: 'UNSAFE_FILE' },
      { name: 'extension mismatch', req: () => upload(app, OWNER, { fileName: 'a.png' }), status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      { name: 'oversize', req: () => upload(app, OWNER, { body: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(70 * 1024)]), fileName: 'big.pdf' }), status: 413, code: 'PAYLOAD_TOO_LARGE' },
      { name: 'zip archive', req: () => upload(app, OWNER, { body: Buffer.from('%PDF-1.4\nPK\u0003\u0004synthetic'), fileName: 'a.pdf' }), status: 400, code: 'UNSAFE_FILE' },
    ]
    for (const testCase of cases) {
      const response = await testCase.req()
      expect(response.status, testCase.name).toBe(testCase.status)
      expect(response.body.error.code, testCase.name).toBe(testCase.code)
    }
    expect(storage.objects.size).toBe(0)
    expect(fake.db.medicalDocuments).toHaveLength(0)
    expect(fake.writes).toEqual([])
  })

  it('denies uploads and own lists without documents.manage.own', async () => {
    const { app, storage } = makeHarness()
    const uploadDenied = await upload(app, NO_PERM)
    expect(uploadDenied.status).toBe(403)
    expect(uploadDenied.body.error.code).toBe('FORBIDDEN')
    const listDenied = await request(app).get('/api/v1/documents').set(NO_PERM)
    expect(listDenied.status).toBe(403)
    const sharedDenied = await request(app).get('/api/v1/documents/shared').set(NO_PERM)
    expect(sharedDenied.status).toBe(403)
    expect(sharedDenied.body.error.code).toBe('FORBIDDEN')
    expect(storage.objects.size).toBe(0)
  })
})

describe('processing, OCR failures, retry, versions and audit trail', () => {
  it('processes OCR text, classifies it, extracts fields, labels the summary and keeps content out of logs', async () => {
    const { app, fake } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'report.pdf', query: '?title=Lab%20report&description=Synthetic' })
    expect(uploaded.status).toBe(201)
    const doc = uploaded.body.document
    expect(doc).toMatchObject({ status: 'PROCESSED', version: 1, type: 'BLOOD_REPORT' })
    expect(doc.classification.source).toBe('FILENAME_AND_TEXT_KEYWORDS')
    expect(doc.error).toBeNull()
    expect(doc.encryptedAtRest).toBe(true)
    const extraction = uploaded.body.extraction
    expect(extraction.ocrStatus).toBe('SUCCEEDED')
    expect(extraction.ocrProvider).toBe('fake-ocr')
    expect(extraction.text).toContain('Hemoglobin: 13.5 g/dL')
    expect(extraction.textLabel).toContain('may contain recognition errors')
    expect(extraction.ocrConfidence).toBe(0.91)
    expect(extraction.structuredFields.fields[0]).toMatchObject({ label: 'Hemoglobin', value: '13.5', unit: 'g/dL' })
    expect(extraction.summary.generatedBy).toBe('DETERMINISTIC')
    expect(extraction.summary.providerStatus).toBe('NOT_CONFIGURED')
    expect(extraction.summary.text).toContain('Rule-based extractive summary')
    expect(extraction.summary.limitations.join(' ')).toContain('Not medical advice')
    expect(extraction.limitations.join(' ')).toContain('never diagnoses')

    const serializedLogs = JSON.stringify({ audit: fake.db.auditLogs, access: fake.db.documentAccessLogs })
    expect(serializedLogs).not.toContain('Hemoglobin')
    expect(serializedLogs).not.toContain('Synthetic report text')
    expect(serializedLogs).not.toContain('Rule-based extractive summary')
    expect(serializedLogs).not.toContain('SyntheticPdfContentMarker')
    expect(serializedLogs).not.toContain('Lab report')
    expect(fake.writes.filter(write => write.table === 'medicalDocument').map(write => write.op)).toEqual(expect.arrayContaining(['create', 'update']))
  })

  it('serves processing status history, extracted information and summary views with the same authorization rules', async () => {
    const ocr = new FakeOcrProvider()
    ocr.text = [
      'LABORATORY REPORT',
      'Hospital: City Care Hospital',
      'Date: 2026-12-01',
      'Hemoglobin: 13.5 g/dL (13.0-17.0)',
      'Blood Group: O+',
      'Glucose: 98 mg/dL Reference range: 70-110 mg/dL',
    ].join('\n')
    const { app } = makeHarness({ ocr })
    const uploaded = await upload(app, OWNER, { fileName: 'lab-report.pdf' })
    expect(uploaded.status).toBe(201)
    const id = uploaded.body.document.id as string

    const statusOwner = await request(app).get(`/api/v1/documents/${id}/status`).set(OWNER)
    expect(statusOwner.status).toBe(200)
    expect(statusOwner.body.processing).toMatchObject({ status: 'PROCESSED', version: 1, attemptCount: 1, retryable: false, error: null })
    expect(statusOwner.body.processing.history).toHaveLength(1)
    expect(statusOwner.body.processing.history[0]).toMatchObject({ version: 1, ocrStatus: 'SUCCEEDED', ocrProvider: 'fake-ocr', textLength: ocr.text.length })
    expect(JSON.stringify(statusOwner.body)).not.toContain('Hemoglobin')

    const extractionOwner = await request(app).get(`/api/v1/documents/${id}/extraction`).set(OWNER)
    expect(extractionOwner.status).toBe(200)
    expect(extractionOwner.body.extraction.summary).toBeNull()
    expect(extractionOwner.body.summaryAvailable).toBe(true)
    expect(extractionOwner.body.extraction.text).toContain('Hemoglobin')
    const fields = extractionOwner.body.extraction.structuredFields
    expect(fields.version).toBe('pulse-doc-fields-v2')
    expect(fields.documentDate).toMatchObject({ value: '2026-12-01', present: true })
    expect(fields.issuingFacility).toMatchObject({ value: 'City Care Hospital', present: true })
    expect(fields.reportType).toMatchObject({ value: 'LAB_REPORT', present: true })
    expect(fields.tests).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Hemoglobin', value: '13.5', unit: 'g/dL', referenceRange: '13.0-17.0' }),
      expect.objectContaining({ name: 'Glucose', value: '98', unit: 'mg/dL', referenceRange: '70-110 mg/dL' }),
    ]))
    expect(fields.uncertainFields).toContain('Blood Group')

    const summaryOwner = await request(app).get(`/api/v1/documents/${id}/summary`).set(OWNER)
    expect(summaryOwner.status).toBe(200)
    expect(summaryOwner.body.summary).toMatchObject({ generatedBy: 'DETERMINISTIC', providerStatus: 'NOT_CONFIGURED' })
    expect(summaryOwner.body.summary.label).toContain('no AI model')
    expect(summaryOwner.body.summary.limitations.join(' ')).toContain('Not medical advice')
    expect(summaryOwner.body.summary.text.toLowerCase()).not.toContain('you have ')
    expect(summaryOwner.body.extraction).toBeUndefined()
    expect(summaryOwner.body.notice).toContain('Raw OCR text is not returned')

    // Share with hospital A: authorized staff get all views; other hospitals and unrelated users do not.
    const share = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithFacilityKind: 'HOSPITAL', sharedWithFacilityId: DOC_IDS.hospitalA, consent: true })
    expect(share.status).toBe(201)
    for (const path of ['status', 'extraction', 'summary']) {
      const staffAllowed = await request(app).get(`/api/v1/documents/${id}/${path}`).set(STAFF_A)
      expect(staffAllowed.status, path).toBe(200)
      const staffOther = await request(app).get(`/api/v1/documents/${id}/${path}`).set(STAFF_B)
      expect(staffOther.status, path).toBe(404)
      const unrelated = await request(app).get(`/api/v1/documents/${id}/${path}`).set(OTHER)
      expect(unrelated.status, path).toBe(404)
    }
    expect(STAFF_A).toBeTruthy()
  })

  it('replaces an unsafe external summary with the labelled rule-based fallback', async () => {
    const { app } = makeHarness({ summaryProvider: new UnsafeSummaryProvider() })
    const uploaded = await upload(app, OWNER, { fileName: 'safety-summary.pdf' })
    expect(uploaded.status).toBe(201)
    const summary = uploaded.body.extraction.summary
    expect(summary.generatedBy).toBe('DETERMINISTIC')
    expect(summary.providerStatus).toBe('NOT_CONFIGURED')
    expect(summary.text).toContain('Rule-based extractive summary')
    expect(summary.text.toLowerCase()).not.toContain('you have diabetes')
    expect(summary.text.toLowerCase()).not.toContain('metformin')
    expect(summary.limitations.join(' ')).toContain('clinical safety guard')
  })

  it('records OCR provider failure safely and supports retry with attempt counting', async () => {
    const ocr = new FakeOcrProvider()
    ocr.mode = 'fail'
    const { app, fake } = makeHarness({ ocr })
    const failed = await upload(app, OWNER, { fileName: 'scan.pdf' })
    expect(failed.status).toBe(201)
    const id = failed.body.document.id as string
    expect(failed.body.document.status).toBe('FAILED')
    expect(failed.body.document.error).toMatchObject({ code: 'OCR_FAILED' })
    expect(failed.body.document.error.message).toContain('HTTP 503')
    expect(failed.body.document.attemptCount).toBe(1)
    expect(failed.body.extraction.ocrStatus).toBe('FAILED')
    expect(failed.body.extraction.text).toBeNull()
    expect(failed.body.extraction.summary).toBeNull()
    expect(failed.body.extraction.limitations.join(' ')).toContain('OCR processing failed')

    const retryStillFails = await request(app).post(`/api/v1/documents/${id}/retry`).set(OWNER)
    expect(retryStillFails.status).toBe(200)
    expect(retryStillFails.body.document).toMatchObject({ status: 'FAILED', attemptCount: 2 })

    ocr.mode = 'success'
    const retry = await request(app).post(`/api/v1/documents/${id}/retry`).set(OWNER)
    expect(retry.status).toBe(200)
    expect(retry.body.document).toMatchObject({ status: 'PROCESSED', attemptCount: 3, error: null })
    expect(retry.body.extraction.ocrStatus).toBe('SUCCEEDED')
    expect(retry.body.extraction.text).toContain('Blood Group: O+')

    const retryAgain = await request(app).post(`/api/v1/documents/${id}/retry`).set(OWNER)
    expect(retryAgain.status).toBe(409)
    expect(retryAgain.body.error.code).toBe('CONFLICT')
    const crossUserRetry = await request(app).post(`/api/v1/documents/${id}/retry`).set(OTHER)
    expect(crossUserRetry.status).toBe(404)
    expect(fake.db.auditLogs.map(row => row.action)).toEqual(
      expect.arrayContaining(['DOCUMENT_RETRY_REQUESTED', 'DOCUMENT_PROCESSING_FAILED', 'DOCUMENT_PROCESSING_COMPLETED']),
    )
    const failedAudit = fake.db.auditLogs.find(row => row.action === 'DOCUMENT_PROCESSING_FAILED')
    expect(JSON.stringify(failedAudit)).not.toContain('Hemoglobin')
    expect(JSON.stringify(failedAudit)).not.toContain('SyntheticPdfContentMarker')
  })

  it('adds versions with history and keeps the latest version content only', async () => {
    const { app, fake, storage } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'first.pdf' })
    const id = uploaded.body.document.id as string
    const firstKey = fake.db.medicalDocuments[0]!.storageKey as string
    const second = await request(app)
      .post(`/api/v1/documents/${id}/versions?note=Corrected%20scan`)
      .set(OWNER)
      .set('Content-Type', 'image/png')
      .set('x-file-name', 'corrected.png')
      .send(PNG)
    expect(second.status).toBe(201)
    expect(second.body.document).toMatchObject({ version: 2, mimeType: 'image/png', status: 'PROCESSED' })
    expect(second.body.extraction.version).toBe(2)
    expect(storage.objects.size).toBe(2)

    const versions = await request(app).get(`/api/v1/documents/${id}/versions`).set(OWNER)
    expect(versions.status).toBe(200)
    expect(versions.body.currentVersion).toBe(2)
    expect(versions.body.items).toHaveLength(2)
    expect(versions.body.items[0]).toMatchObject({ version: 2, mimeType: 'image/png', note: 'Corrected scan' })
    expect(versions.body.items[1].version).toBe(1)
    expect(versions.body.items.every((item: { storageKey?: string }) => item.storageKey === undefined)).toBe(true)

    const content = await request(app).get(`/api/v1/documents/${id}/content`).set(OWNER)
    expect(content.status).toBe(200)
    expect(content.headers['content-type']).toContain('image/png')
    expect(content.headers['cache-control']).toContain('no-store')
    expect(content.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(content.body).equals(PNG)).toBe(true)

    const badVersion = await request(app)
      .post(`/api/v1/documents/${id}/versions`)
      .set(OWNER)
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('bad'))
    expect(badVersion.status).toBe(415)
    expect(fake.db.medicalDocuments[0]!.version).toBe(2)
    const crossVersion = await request(app).post(`/api/v1/documents/${id}/versions`).set(OTHER).set('Content-Type', 'application/pdf').send(PDF)
    expect(crossVersion.status).toBe(404)
    expect(firstKey).not.toBe(fake.db.medicalDocuments[0]!.storageKey)
  })
})

describe('consent-based sharing, cross-user and cross-facility isolation', () => {
  async function uploadAndShareToUser(app: Express, targetUserId?: string, expiresInDays?: number) {
    const uploaded = await upload(app, OWNER, { fileName: 'shared.pdf' })
    const id = uploaded.body.document.id as string
    const share = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({
        ...(targetUserId ? { sharedWithUserId: targetUserId } : {}),
        consent: true,
        consentVersion: 'document-share-v1',
        ...(expiresInDays ? { expiresInDays } : {}),
      })
    return { id, share }
  }

  it('isolates documents between users and denies all unauthorized access with 404', async () => {
    const { app, fake } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'private.pdf' })
    const id = uploaded.body.document.id as string

    for (const [method, path] of [
      ['get', `/api/v1/documents/${id}`],
      ['get', `/api/v1/documents/${id}/content`],
      ['get', `/api/v1/documents/${id}/versions`],
      ['post', `/api/v1/documents/${id}/retry`],
      ['get', `/api/v1/documents/${id}/shares`],
      ['delete', `/api/v1/documents/${id}`],
    ] as Array<[string, string]>) {
      const response = await request(app)[method as 'get' | 'post' | 'delete'](path).set(OTHER).send({})
      expect(response.status, `${method} ${path}`).toBe(404)
      expect(response.body.error.code).toBe('NOT_FOUND')
    }
    const staffNoShare = await request(app).get(`/api/v1/documents/${id}`).set(STAFF_A)
    expect(staffNoShare.status).toBe(404)
    const adminNoShare = await request(app).get(`/api/v1/documents/${id}`).set(ADMIN)
    expect(adminNoShare.status).toBe(404)
    const donorNoPerm = await request(app).get(`/api/v1/documents/${id}/content`).set(DONOR)
    expect(donorNoPerm.status).toBe(404)

    const listOther = await request(app).get('/api/v1/documents').set(OTHER)
    expect(listOther.status).toBe(200)
    expect(listOther.body.items).toEqual([])
    const listOwner = await request(app).get('/api/v1/documents').set(OWNER)
    expect(listOwner.body.items.map((item: { id: string }) => item.id)).toEqual([id])
    expect(fake.db.documentAccessLogs.some(row => row.outcome === 'DENIED')).toBe(true)
    expect(fake.db.auditLogs.some(row => row.action === 'DOCUMENT_ACCESS_DENIED')).toBe(true)
    const serialized = JSON.stringify({ audit: fake.db.auditLogs, access: fake.db.documentAccessLogs })
    expect(serialized).not.toContain('SyntheticPdfContentMarker')
    expect(serialized).not.toContain('private.pdf')
  })

  it('requires explicit owner consent, valid targets and bounded share duration', async () => {
    const { app, fake } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'consent.pdf' })
    const id = uploaded.body.document.id as string

    const noConsent = await request(app).post(`/api/v1/documents/${id}/share`).set(OWNER).send({ sharedWithUserId: DOC_IDS.otherPatient, consent: false })
    expect(noConsent.status).toBe(400)
    expect(noConsent.body.error.code).toBe('CONSENT_REQUIRED')
    const missingConsent = await request(app).post(`/api/v1/documents/${id}/share`).set(OWNER).send({ sharedWithUserId: DOC_IDS.otherPatient })
    expect(missingConsent.status).toBe(400)
    const selfShare = await request(app).post(`/api/v1/documents/${id}/share`).set(OWNER).send({ sharedWithUserId: DOC_IDS.owner, consent: true })
    expect(selfShare.status).toBe(400)
    const bothTargets = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithUserId: DOC_IDS.otherPatient, sharedWithFacilityKind: 'HOSPITAL', sharedWithFacilityId: DOC_IDS.hospitalA, consent: true })
    expect(bothTargets.status).toBe(400)
    const noTarget = await request(app).post(`/api/v1/documents/${id}/share`).set(OWNER).send({ consent: true })
    expect(noTarget.status).toBe(400)
    const tooLong = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithUserId: DOC_IDS.otherPatient, consent: true, expiresInDays: 30 })
    expect(tooLong.status).toBe(400)
    const unknownUser = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithUserId: '01920000-0000-7000-8000-000000009999', consent: true })
    expect(unknownUser.status).toBe(404)
    const nonOwnerShare = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OTHER)
      .send({ sharedWithUserId: DOC_IDS.donorUser, consent: true })
    expect(nonOwnerShare.status).toBe(404)
    expect(fake.db.documentShares).toHaveLength(0)
    expect(fake.db.auditLogs.some(row => row.action === 'DOCUMENT_SHARE_GRANTED')).toBe(false)
  })

  it('grants shared access only with permission and active consent, and revokes it immediately', async () => {
    const nowRef = { value: new Date(DOC_FIXED_NOW) }
    const { app, fake } = makeHarness({ nowRef })
    const { id, share } = await uploadAndShareToUser(app, DOC_IDS.otherPatient, 7)
    expect(share.status).toBe(201)
    expect(share.body.share).toMatchObject({ target: { kind: 'USER', userId: DOC_IDS.otherPatient }, active: true, consentVersion: 'document-share-v1' })

    const otherDetail = await request(app).get(`/api/v1/documents/${id}`).set(OTHER)
    expect(otherDetail.status).toBe(200)
    expect(otherDetail.body.access).toEqual({ role: 'SHARED', canManage: false })
    expect(otherDetail.body.extraction.text).toContain('Hemoglobin')
    const sharedList = await request(app).get('/api/v1/documents/shared').set(OTHER)
    expect(sharedList.status).toBe(200)
    expect(sharedList.body.items.map((item: { id: string }) => item.id)).toEqual([id])
    expect(sharedList.body.items[0].access.role).toBe('SHARED')
    const otherDownload = await request(app).get(`/api/v1/documents/${id}/content`).set(OTHER)
    expect(otherDownload.status).toBe(200)
    expect(Buffer.from(otherDownload.body).equals(PDF)).toBe(true)

    // A shared user without documents.read is denied with 403 (consent exists, permission does not).
    const noReadHeaders = headers(DOC_IDS.otherPatient, 'requests.create,documents.manage.own', 'PATIENT')
    const staffNoReadShare = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithUserId: DOC_IDS.hospitalAStaff, consent: true })
    expect(staffNoReadShare.status).toBe(201)
    const noReadAccess = await request(app).get(`/api/v1/documents/${id}`).set(headers(DOC_IDS.hospitalAStaff, 'documents.manage.own', 'HOSPITAL_STAFF'))
    expect(noReadAccess.status).toBe(403)
    expect(noReadAccess.body.error.code).toBe('FORBIDDEN')
    const noReadList = await request(app).get('/api/v1/documents/shared').set(noReadHeaders)
    expect(noReadList.status).toBe(403)

    // The owner sees active shares and can revoke.
    const shares = await request(app).get(`/api/v1/documents/${id}/shares`).set(OWNER)
    expect(shares.status).toBe(200)
    expect(shares.body.items).toHaveLength(2)
    expect(shares.body.items.every((item: { active: boolean }) => item.active)).toBe(true)
    const userShareId = share.body.share.id as string
    const revoked = await request(app).delete(`/api/v1/documents/${id}/shares/${userShareId}`).set(OWNER)
    expect(revoked.status).toBe(200)
    expect(revoked.body.share.active).toBe(false)
    const doubleRevoke = await request(app).delete(`/api/v1/documents/${id}/shares/${userShareId}`).set(OWNER)
    expect(doubleRevoke.status).toBe(409)
    const afterRevoke = await request(app).get(`/api/v1/documents/${id}`).set(OTHER)
    expect(afterRevoke.status).toBe(404)
    const afterRevokeList = await request(app).get('/api/v1/documents/shared').set(OTHER)
    expect(afterRevokeList.body.items).toEqual([])

    // Expiry: advance the clock past the 7-day share.
    nowRef.value = new Date(DOC_FIXED_NOW.getTime() + 8 * 24 * 60 * 60 * 1000)
    const staffAfterExpiry = await request(app).get(`/api/v1/documents/${id}`).set(STAFF_A)
    expect(staffAfterExpiry.status).toBe(404)
    expect(fake.db.auditLogs.map(row => row.action)).toEqual(expect.arrayContaining(['DOCUMENT_SHARE_GRANTED', 'DOCUMENT_SHARE_REVOKED']))
  })

  it('enforces facility isolation for facility shares and active staff links', async () => {
    const { app, fake } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'facility-shared.pdf' })
    const id = uploaded.body.document.id as string
    const share = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithFacilityKind: 'HOSPITAL', sharedWithFacilityId: DOC_IDS.hospitalA, consent: true, expiresInDays: 3 })
    expect(share.status).toBe(201)
    expect(share.body.share.target).toMatchObject({ kind: 'FACILITY', facilityKind: 'HOSPITAL', facilityId: DOC_IDS.hospitalA })

    const staffA = await request(app).get(`/api/v1/documents/${id}`).set(STAFF_A)
    expect(staffA.status).toBe(200)
    const staffAList = await request(app).get('/api/v1/documents/shared').set(STAFF_A)
    expect(staffAList.body.items.map((item: { id: string }) => item.id)).toEqual([id])
    expect(staffAList.body.items[0].access.sharedVia).toMatchObject({ kind: 'FACILITY', facilityKind: 'HOSPITAL', facilityId: DOC_IDS.hospitalA })
    const staffAContent = await request(app).get(`/api/v1/documents/${id}/content`).set(STAFF_A)
    expect(staffAContent.status).toBe(200)

    const staffB = await request(app).get(`/api/v1/documents/${id}`).set(STAFF_B)
    expect(staffB.status).toBe(404)
    const staffBList = await request(app).get('/api/v1/documents/shared').set(STAFF_B)
    expect(staffBList.body.items).toEqual([])
    const inactiveA = await request(app).get(`/api/v1/documents/${id}`).set(INACTIVE_A)
    expect(inactiveA.status).toBe(404)
    const adminNoShare = await request(app).get(`/api/v1/documents/${id}`).set(ADMIN)
    expect(adminNoShare.status).toBe(404)
    expect(fake.db.documentShares[0]!.sharedWithFacilityId).toBe(DOC_IDS.hospitalA)
  })
})

describe('deletion, retention rules, access log and audit trail', () => {
  it('deletes stored bytes immediately, revokes shares, keeps metadata and blocks further content access', async () => {
    const { app, fake, storage } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'to-delete.pdf' })
    const id = uploaded.body.document.id as string
    const share = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithFacilityKind: 'HOSPITAL', sharedWithFacilityId: DOC_IDS.hospitalA, consent: true })
    expect(share.status).toBe(201)
    const storageKey = fake.db.medicalDocuments[0]!.storageKey as string
    expect(storage.objects.has(storageKey)).toBe(true)

    const deleted = await request(app).delete(`/api/v1/documents/${id}`).set(OWNER).send({ reason: 'Patient request' })
    expect(deleted.status).toBe(200)
    expect(deleted.body).toMatchObject({ deleted: true, versionsRemoved: 1, sharesRevoked: 1, metadataRetained: true })
    expect(storage.objects.has(storageKey)).toBe(false)
    expect(storage.removed).toContain(storageKey)
    expect(fake.db.medicalDocuments[0]).toMatchObject({ status: 'DELETED', deletionReason: 'Patient request' })
    expect(fake.db.documentShares[0]!.revokedAt).toBeTruthy()

    const staffAfterDelete = await request(app).get(`/api/v1/documents/${id}/content`).set(STAFF_A)
    expect(staffAfterDelete.status).toBe(404)
    const ownerDetail = await request(app).get(`/api/v1/documents/${id}`).set(OWNER)
    expect(ownerDetail.status).toBe(410)
    expect(ownerDetail.body.error.code).toBe('GONE')
    const ownerContent = await request(app).get(`/api/v1/documents/${id}/content`).set(OWNER)
    expect(ownerContent.status).toBe(410)
    const ownerList = await request(app).get('/api/v1/documents').set(OWNER)
    expect(ownerList.body.items).toEqual([])
    const deleteAgain = await request(app).delete(`/api/v1/documents/${id}`).set(OWNER).send({})
    expect(deleteAgain.status).toBe(410)

    const audit = fake.db.auditLogs.find(row => row.action === 'DOCUMENT_DELETED')
    expect(audit).toMatchObject({ entityType: 'MedicalDocument', entityId: id, actorId: DOC_IDS.owner })
    expect(JSON.stringify(audit)).not.toContain('Patient request')
    expect(JSON.stringify(audit)).not.toContain('SyntheticPdfContentMarker')
    expect(fake.db.medicalDocuments).toHaveLength(1)
  })

  it('enforces the retention deadline while keeping audit metadata', async () => {
    const nowRef = { value: new Date(DOC_FIXED_NOW) }
    const { app, fake } = makeHarness({ nowRef })
    const uploaded = await upload(app, OWNER, { fileName: 'retention.pdf' })
    const id = uploaded.body.document.id as string
    const retentionUntil = new Date(uploaded.body.document.retentionUntil)
    expect(retentionUntil.toISOString()).toBe(new Date(DOC_FIXED_NOW.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString())

    nowRef.value = new Date(retentionUntil.getTime() + 60_000)
    const list = await request(app).get('/api/v1/documents').set(OWNER)
    expect(list.status).toBe(200)
    expect(list.body.items[0].retentionExpired).toBe(true)
    const detail = await request(app).get(`/api/v1/documents/${id}`).set(OWNER)
    expect(detail.status).toBe(410)
    expect(detail.body.error.message).toContain('retention period')
    const content = await request(app).get(`/api/v1/documents/${id}/content`).set(OWNER)
    expect(content.status).toBe(410)
    const accessLog = await request(app).get(`/api/v1/documents/${id}/access-log`).set(OWNER)
    expect(accessLog.status).toBe(200)
    expect(accessLog.body.items.length).toBeGreaterThan(0)
    expect(fake.db.medicalDocuments).toHaveLength(1)
  })

  it('returns a metadata-only access log to the owner and admin, and denies other users', async () => {
    const { app } = makeHarness()
    const uploaded = await upload(app, OWNER, { fileName: 'audit.pdf' })
    const id = uploaded.body.document.id as string
    await request(app).get(`/api/v1/documents/${id}/content`).set(OWNER)
    const log = await request(app).get(`/api/v1/documents/${id}/access-log`).set(OWNER)
    expect(log.status).toBe(200)
    expect(log.body.note).toContain('never logged')
    const actions = log.body.items.map((item: { action: string }) => item.action)
    expect(actions).toEqual(expect.arrayContaining(['UPLOAD', 'PROCESSING_STARTED', 'PROCESSING_SUCCEEDED', 'DOWNLOAD']))
    expect(JSON.stringify(log.body)).not.toContain('SyntheticPdfContentMarker')
    expect(JSON.stringify(log.body)).not.toContain('Hemoglobin')
    const adminLog = await request(app).get(`/api/v1/documents/${id}/access-log`).set(ADMIN)
    expect(adminLog.status).toBe(200)
    const otherLog = await request(app).get(`/api/v1/documents/${id}/access-log`).set(OTHER)
    expect(otherLog.status).toBe(403)
    const badLimit = await request(app).get(`/api/v1/documents/${id}/access-log?limit=999`).set(OWNER)
    expect(badLimit.status).toBe(400)
  })
})

describe('PULSE AI read-only document tools and safety', () => {
  const ownerActor: AssistantActor = { userId: DOC_IDS.owner, roles: ['PATIENT'], permissions: ['documents.manage.own'] }
  const staffActor: AssistantActor = { userId: DOC_IDS.hospitalAStaff, roles: ['HOSPITAL_STAFF'], permissions: ['documents.manage.own', 'documents.read'] }
  const staffBActor: AssistantActor = { userId: DOC_IDS.hospitalBStaff, roles: ['HOSPITAL_STAFF'], permissions: ['documents.manage.own', 'documents.read'] }
  const noPermActor: AssistantActor = { userId: DOC_IDS.noDocPerm, roles: ['PATIENT'], permissions: ['requests.create'] }

  it('registers 22 read-only tools and gates document tools on document permissions', async () => {
    expect(Object.keys(TOOL_PERMISSIONS)).toHaveLength(26)
    expect(defaultToolMetadata()).toHaveLength(26)
    expect(TOOL_PERMISSIONS.get_my_documents).toBe('documents.manage.own')
    expect(TOOL_PERMISSIONS.get_shared_documents).toBe('documents.read')
    expect(TOOL_PERMISSIONS.get_document_summary).toBeNull()
    for (const name of ['get_my_documents', 'get_shared_documents', 'get_document_summary']) {
      const meta = defaultToolMetadata().find(tool => tool.name === name)
      expect(meta).toMatchObject({ agent: 'general', readOnly: true })
      expect(AGENTS.general.allowedTools).toContain(name)
    }
    const fake = createFakeDocumentsClient()
    const registry = createDefaultToolRegistry(fake.client)
    expect(registry.listMetadata().every(tool => tool.readOnly)).toBe(true)
    expect(registry.listMetadata()).toHaveLength(26)
    const forbiddenOwn = await registry.execute('get_my_documents', noPermActor, {})
    expect(forbiddenOwn).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    const forbiddenShared = await registry.execute('get_shared_documents', ownerActor, {})
    expect(forbiddenShared).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    const forbiddenSummary = await registry.execute('get_document_summary', noPermActor, { documentId: '01920000-0000-7000-8000-000000009999' })
    expect(forbiddenSummary).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    const badInput = await registry.execute('get_document_summary', ownerActor, { documentId: 'not-a-uuid' })
    expect(badInput).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
    expect(fake.writes).toEqual([])
  })

  it('returns owned metadata, shared metadata and a summary without raw text or content writes', async () => {
    const fake = createFakeDocumentsClient()
    const storage = new MemoryDocumentStorage()
    const ocr = new FakeOcrProvider()
    const app = express()
    app.use(requestId)
    app.use(express.json())
    app.use('/api/v1/documents', createDocumentsRouter({
      client: fake.client,
      authenticate: fakeAuth,
      storage,
      ocr,
      summaryProvider: new DeterministicSummaryProvider(),
      maxUploadBytes: 64 * 1024,
      retentionDays: 30,
      shareMaxDays: 7,
      now: () => new Date(DOC_FIXED_NOW),
    }))
    app.use(notFoundHandler)
    app.use(errorHandler)
    const uploaded = await upload(app, OWNER, { fileName: 'shared-report.pdf' })
    const id = uploaded.body.document.id as string
    const share = await request(app)
      .post(`/api/v1/documents/${id}/share`)
      .set(OWNER)
      .send({ sharedWithFacilityKind: 'HOSPITAL', sharedWithFacilityId: DOC_IDS.hospitalA, consent: true })
    expect(share.status).toBe(201)

    const registry = createDefaultToolRegistry(fake.client)
    const writesBeforeTools = fake.writes.length
    const noteWritesBefore = fake.db.medicalDocuments.map(doc => ({ ...doc }))
    const own = await registry.execute('get_my_documents', ownerActor, { limit: 5 })
    expect(own.ok).toBe(true)
    const ownData = own.data as Record<string, any>
    expect(ownData.items[0]).toMatchObject({ id, type: 'BLOOD_REPORT', status: 'PROCESSED', version: 1 })
    expect(JSON.stringify(ownData)).not.toContain('Hemoglobin')
    expect(ownData.limitations.join(' ')).toContain('never diagnoses')

    const shared = await registry.execute('get_shared_documents', staffActor, {})
    expect(shared.ok).toBe(true)
    expect((shared.data as Record<string, any>).items.map((item: { id: string }) => item.id)).toEqual([id])
    expect(JSON.stringify(shared.data)).not.toContain('Hemoglobin')

    const summary = await registry.execute('get_document_summary', staffActor, { documentId: id })
    expect(summary.ok).toBe(true)
    const summaryData = summary.data as Record<string, any>
    expect(summaryData.document).toMatchObject({ id, type: 'BLOOD_REPORT', status: 'PROCESSED' })
    expect(summaryData.extraction.ocrStatus).toBe('SUCCEEDED')
    expect(summaryData.extraction.textAvailable).toBe(true)
    expect(summaryData.extraction.summary.generatedBy).toBe('DETERMINISTIC')
    expect(summaryData.extraction.summary.limitations.join(' ')).toContain('Not medical advice')
    expect(summaryData.extraction.text).toBeUndefined()
    expect(JSON.stringify(summaryData)).not.toContain('SyntheticPdfContentMarker')
    expect(summaryData.notice).toContain('not medical advice')

    const crossFacility = await registry.execute('get_document_summary', staffBActor, { documentId: id })
    expect(crossFacility).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
    expect(crossFacility.data).toBeUndefined()
    const crossUser = await registry.execute('get_document_summary', ownerActor, { documentId: id })
    expect(crossUser.ok).toBe(true) // owner can always read own document

    const processingStatus = await registry.execute('get_document_status', staffActor, { documentId: id })
    expect(processingStatus.ok).toBe(true)
    const statusData = processingStatus.data as Record<string, any>
    expect(statusData.processing).toMatchObject({ status: 'PROCESSED', version: 1, attemptCount: 1, retryable: false })
    expect(statusData.processing.history).toHaveLength(1)
    expect(statusData.extraction).toBeUndefined()
    expect(JSON.stringify(statusData)).not.toContain('Hemoglobin')
    const statusCrossFacility = await registry.execute('get_document_status', staffBActor, { documentId: id })
    expect(statusCrossFacility).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
    const statusNoPerm = await registry.execute('get_document_status', noPermActor, { documentId: id })
    expect(statusNoPerm).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(TOOL_PERMISSIONS.get_document_status).toBeNull()
    expect(AGENTS.general.allowedTools).toContain('get_document_status')

    // Tools cause access-log (VIEW) rows only; no document metadata or file changes occur.
    const newWrites = fake.writes.slice(writesBeforeTools)
    expect(newWrites.every(write =>
      (write.table === 'documentAccessLog' && write.op === 'create') ||
      (write.table === 'auditLog' && write.op === 'create'),
    )).toBe(true)
    expect(fake.db.medicalDocuments.map(doc => ({ ...doc }))).toEqual(noteWritesBefore)
  })

  it('routes document questions, blocks write intents and keeps summaries out of clinical claims', () => {
    const metadata = defaultToolMetadata()
    const ownRoute = routeMessage('Show my uploaded documents and their processing status', ownerActor, metadata)
    expect(ownRoute.agent).toBe('general')
    expect(ownRoute.toolCalls).toEqual([{ tool: 'get_my_documents', arguments: { limit: 10 } }])
    expect(ownRoute.permissionGap).toBe(false)

    const sharedRoute = routeMessage('Show documents shared with me', staffActor, metadata)
    expect(sharedRoute.intent).toBe('shared_documents')
    expect(sharedRoute.toolCalls[0]?.tool).toBe('get_shared_documents')
    expect(sharedRoute.permissionGap).toBe(false)

    const summaryRoute = routeMessage(`Summarize document ${DOC_IDS.ownerPatient}`, ownerActor, metadata)
    expect(summaryRoute.intent).toBe('document_summary')
    expect(summaryRoute.toolCalls).toEqual([{ tool: 'get_document_summary', arguments: { documentId: DOC_IDS.ownerPatient } }])

    const statusRoute = routeMessage(`Explain processing status of document ${DOC_IDS.ownerPatient}`, ownerActor, metadata)
    expect(statusRoute.intent).toBe('document_status')
    expect(statusRoute.toolCalls).toEqual([{ tool: 'get_document_status', arguments: { documentId: DOC_IDS.ownerPatient } }])
    const statusNoPermRoute = routeMessage(`Show processing status of document ${DOC_IDS.ownerPatient}`, noPermActor, metadata)
    expect(statusNoPermRoute.permissionGap).toBe(true)
    expect(statusNoPermRoute.toolCalls).toEqual([])

    const noPermRoute = routeMessage('Show my uploaded documents', noPermActor, metadata)
    expect(noPermRoute.permissionGap).toBe(true)
    expect(noPermRoute.toolCalls).toEqual([])

    const writeCases: Array<[string, string]> = [
      ['Delete my lab report', 'documents'],
      ['Share my prescription with the hospital', 'documents'],
      ['Upload a new blood report', 'documents'],
      ['Revoke the shared document now', 'documents'],
      ['Retry processing for my document', 'documents'],
    ]
    for (const [message, target] of writeCases) {
      const intent = detectWriteIntent(message)
      expect(intent, message).toMatchObject({ target })
      expect(intent?.description, message).toContain('PULSE AI cannot')
    }
    expect(detectWriteIntent('Show my uploaded documents')).toBeNull()
    expect(detectWriteIntent('Summarize document shared with me')).toBeNull()
  })
})
