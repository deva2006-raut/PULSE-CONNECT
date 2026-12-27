import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decryptBuffer, encryptBuffer } from '../src/lib/encryption.ts'
import {
  DeterministicClassificationProvider,
  DeterministicExtractionProvider,
  DeterministicSummaryProvider,
  NotConfiguredOcrProvider,
  OcrNotConfiguredError,
  resolveOcrConfig,
} from '../src/modules/documents/providers.ts'
import { LocalEncryptedDocumentStorage, isValidStorageKey } from '../src/modules/documents/storage.ts'
import {
  classifyDocument,
  extractStructuredFields,
  isSummarySafe,
  extractiveExcerpt,
  isRetentionExpired,
  normalizeConfidence,
  retentionDeadline,
  sanitizeTitle,
  scanForMaliciousContent,
  validateFileUpload,
  validateFileName,
} from '../src/modules/documents/validation.ts'

const pdf = (extra = ''): Buffer => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\n${extra}\n%%EOF\n`, 'latin1')
const png = (): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic png body')])
const jpeg = (): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('synthetic jpeg body'), Buffer.from([0xff, 0xd9])])

describe('document upload validation and malicious file rejection', () => {
  it('accepts PDF, PNG and JPEG files with matching signature and checksum', () => {
    const pdfResult = validateFileUpload({ mimeType: 'application/pdf', fileName: 'lab-report.pdf', data: pdf(), maxBytes: 1024 * 1024 })
    expect(pdfResult).toMatchObject({ mimeType: 'application/pdf', fileName: 'lab-report.pdf', sizeBytes: pdf().length })
    expect(pdfResult.checksumSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(validateFileUpload({ mimeType: 'image/png', fileName: 'scan.PNG', data: png(), maxBytes: 1024 }).mimeType).toBe('image/png')
    expect(validateFileUpload({ mimeType: 'image/jpeg', fileName: 'photo.jpeg', data: jpeg(), maxBytes: 1024 }).mimeType).toBe('image/jpeg')
    // Parameters on the content-type header are ignored safely.
    expect(validateFileUpload({ mimeType: 'application/pdf; charset=binary', fileName: 'a.pdf', data: pdf(), maxBytes: 1024 }).mimeType).toBe('application/pdf')
  })

  it('rejects disallowed types, empty files, oversize files and signature mismatches', () => {
    expect(() => validateFileUpload({ mimeType: 'text/plain', fileName: 'a.txt', data: Buffer.from('hello'), maxBytes: 1024 }))
      .toThrow(/Only PDF, PNG and JPEG/)
    expect(() => validateFileUpload({ mimeType: 'image/svg+xml', fileName: 'a.svg', data: Buffer.from('<svg/>'), maxBytes: 1024 }))
      .toThrow(/Only PDF, PNG and JPEG/)
    expect(() => validateFileUpload({ mimeType: 'application/pdf', fileName: 'a.pdf', data: Buffer.alloc(0), maxBytes: 1024 }))
      .toThrow(/empty/)
    expect(() => validateFileUpload({ mimeType: 'application/pdf', fileName: 'a.pdf', data: pdf(), maxBytes: 16 }))
      .toThrow(/exceeds/)
    // Declared PDF but PNG bytes.
    expect(() => validateFileUpload({ mimeType: 'application/pdf', fileName: 'a.pdf', data: png(), maxBytes: 1024 }))
      .toThrow(/does not match/)
    // Plain text declared as PDF.
    expect(() => validateFileUpload({ mimeType: 'application/pdf', fileName: 'a.pdf', data: Buffer.from('not a pdf'), maxBytes: 1024 }))
      .toThrow(/allowed document format/)
  })

  it('rejects executables, archives, active PDF content, script content and bad file names', () => {
    expect(scanForMaliciousContent(pdf(), 'application/pdf')).toBeNull()
    expect(scanForMaliciousContent(png(), 'image/png')).toBeNull()
    expect(scanForMaliciousContent(jpeg(), 'image/jpeg')).toBeNull()

    const exe = Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.from('MZ synthetic')])
    expect(scanForMaliciousContent(exe, 'application/pdf')).toMatch(/Executable or archive/)
    expect(scanForMaliciousContent(pdf('/OpenAction 5 0 R'), 'application/pdf')).toMatch(/active or embedded/)
    expect(scanForMaliciousContent(pdf('/JavaScript (alert(1))'), 'application/pdf')).toMatch(/active or embedded/)
    expect(scanForMaliciousContent(pdf('/EmbeddedFile'), 'application/pdf')).toMatch(/active or embedded/)
    expect(scanForMaliciousContent(Buffer.from('%PDF-1.4 <script>alert(1)</script>'), 'application/pdf')).toMatch(/script or HTML/)
    expect(scanForMaliciousContent(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<html>')]), 'image/jpeg')).toMatch(/script or HTML/)

    expect(() => validateFileUpload({ mimeType: 'application/pdf', fileName: 'report.pdf.exe', data: pdf(), maxBytes: 1024 }))
      .toThrow(/Double file extensions|extension/)
    expect(() => validateFileUpload({ mimeType: 'application/pdf', fileName: 'report.txt', data: pdf(), maxBytes: 1024 }))
      .toThrow(/extension/)
    expect(() => validateFileName('../secret.pdf', 'application/pdf')).toThrow(/path separators or traversal/)
    expect(() => validateFileName('a/b.pdf', 'application/pdf')).toThrow(/path separators or traversal/)
    expect(() => validateFileName('a\u0000b.pdf', 'application/pdf')).toThrow(/characters that are not allowed/)
    expect(sanitizeTitle('  Patient   report / 2026  ')).toBe('Patient report 2026')
  })
})

describe('classification, structured extraction and summary limitations', () => {
  it('classifies medical document types deterministically with bounded confidence', () => {
    const prescription = classifyDocument({ title: 'Prescription from clinic', text: 'Rx Tablet Paracetamol 500mg twice daily' })
    expect(prescription.type).toBe('PRESCRIPTION')
    expect(prescription.confidence).toBeGreaterThan(0)
    expect(prescription.confidence).toBeLessThanOrEqual(0.85)
    expect(prescription.source).toBe('FILENAME_AND_TEXT_KEYWORDS')
    expect(prescription.reasons.length).toBeGreaterThan(0)

    expect(classifyDocument({ title: 'blood-report-2026' }).type).toBe('BLOOD_REPORT')
    expect(classifyDocument({ text: 'Discharge Summary. Date of admission: 2026-12-01. Hospital course stable.' }).type).toBe('DISCHARGE_SUMMARY')
    expect(classifyDocument({ text: 'Medical certificate. This is to certify fit to resume work.' }).type).toBe('MEDICAL_CERTIFICATE')
    expect(classifyDocument({ text: 'Laboratory report. Glucose reference range 70-100.' }).type).toBe('LAB_REPORT')
    const unknown = classifyDocument({ title: 'random image' })
    expect(unknown.type).toBe('OTHER')
    expect(unknown.confidence).toBeLessThanOrEqual(0.85)
    // Explicit hint is used only when no keywords exist.
    expect(classifyDocument({ title: 'scan', typeHint: 'LAB_REPORT' })).toMatchObject({ type: 'LAB_REPORT', source: 'UPLOAD_TYPE_HINT' })
  })

  it('extracts pattern-based fields and dates as suggestions only', () => {
    const result = extractStructuredFields('Hemoglobin: 13.5 g/dL\nBlood Group: O+\nDate: 2026-12-01\nRandom note text')
    expect(result.version).toBe('pulse-doc-fields-v2')
    expect(result.fields.length).toBeGreaterThanOrEqual(2)
    expect(result.fields[0]).toMatchObject({ label: 'Hemoglobin', value: '13.5', unit: 'g/dL', source: 'OCR_TEXT_PATTERN', uncertain: false })
    expect(result.fields.every(field => field.confidence <= 0.75)).toBe(true)
    expect(result.dates).toContain('2026-12-01')
    expect(result.notes.join(' ')).toContain('Pattern-based extraction suggestions only')
    expect(result.notes.join(' ')).toContain('Not for diagnosis')
  })

  it('extracts dates, facility, report type, tests, units and reference ranges and marks missing or uncertain fields', () => {
    const text = [
      'LABORATORY REPORT',
      'Hospital: City Care Hospital',
      'Date: 2026-12-01',
      'Hemoglobin: 13.5 g/dL (13.0-17.0)',
      'Blood Group: O+',
      'Glucose: 98 mg/dL Reference range: 70-110 mg/dL',
    ].join('\n')
    const result = extractStructuredFields(text)
    expect(result.reportType).toMatchObject({ value: 'LAB_REPORT', present: true, uncertain: false })
    expect(result.issuingFacility).toMatchObject({ value: 'City Care Hospital', present: true, uncertain: false })
    expect(result.documentDate).toMatchObject({ value: '2026-12-01', present: true, uncertain: false })
    expect(result.tests).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Hemoglobin', value: '13.5', unit: 'g/dL', referenceRange: '13.0-17.0', uncertain: false }),
      expect.objectContaining({ name: 'Glucose', value: '98', unit: 'mg/dL', referenceRange: '70-110 mg/dL', uncertain: false }),
    ]))
    expect(result.tests.some(test => test.name === 'Blood Group')).toBe(false)
    expect(result.uncertainFields).toContain('Blood Group')
    expect(result.uncertainFields).not.toContain('Hemoglobin')
    expect(result.missingFields).not.toContain('documentDate')
    expect(result.missingFields).not.toContain('issuingFacility')
    expect(result.missingFields).not.toContain('reportType')
    expect(result.missingFields).not.toContain('referenceRanges')
    expect(result.disclaimer).toContain('separate from generated summaries')

    const missing = extractStructuredFields('Random note text with no medical fields')
    expect(missing.documentDate).toMatchObject({ value: null, present: false, source: 'NOT_FOUND' })
    expect(missing.issuingFacility).toMatchObject({ value: null, present: false })
    expect(missing.reportType).toMatchObject({ value: null, present: false })
    expect(missing.tests).toEqual([])
    expect(missing.missingFields).toEqual(expect.arrayContaining(['documentDate', 'issuingFacility', 'reportType', 'tests', 'referenceRanges']))
    expect(missing.notes.join(' ')).toContain('No medical values, units or reference ranges are invented')
  })

  it('provides provider-independent classification and extraction interfaces with deterministic defaults', () => {
    const classifier = new DeterministicClassificationProvider()
    expect(classifier.getStatus()).toMatchObject({ status: 'CONFIGURED', provider: 'deterministic-keywords' })
    expect(classifier.classify({ text: 'Laboratory report. Glucose 98 mg/dL.' }).type).toBe('LAB_REPORT')
    const extractor = new DeterministicExtractionProvider()
    expect(extractor.getStatus()).toMatchObject({ status: 'CONFIGURED', provider: 'deterministic-patterns' })
    const extracted = extractor.extract({ text: 'Hemoglobin: 13.5 g/dL', ocrConfidence: 0.9 })
    expect(extracted.tests[0]).toMatchObject({ name: 'Hemoglobin', value: '13.5', unit: 'g/dL' })
  })

  it('guards summaries against diagnosis, prescription and treatment advice', () => {
    expect(isSummarySafe('You have diabetes. Take 500 mg of metformin twice daily.')).toBe(false)
    expect(isSummarySafe('Diagnosis is confirmed.')).toBe(false)
    expect(isSummarySafe('Recommended medication: antibiotics.')).toBe(false)
    expect(isSummarySafe('Your treatment should be started today.')).toBe(false)
    expect(isSummarySafe('Rule-based extractive summary. Hemoglobin 13.5 g/dL. Verify with a qualified professional.')).toBe(true)
  })

  it('produces a clearly labelled rule-based summary with limitations and no diagnosis', async () => {
    const provider = new DeterministicSummaryProvider()
    expect(provider.getStatus().status).toBe('NOT_CONFIGURED')
    const result = await provider.summarize({
      title: 'Blood report',
      type: 'BLOOD_REPORT',
      text: 'Blood Group: O+\nHemoglobin: 13.5 g/dL\nThis report contains synthetic values only.',
    })
    expect(result.generatedBy).toBe('DETERMINISTIC')
    expect(result.providerStatus).toBe('NOT_CONFIGURED')
    expect(result.summary).toContain('Rule-based extractive summary')
    expect(result.summary).toContain('no AI model configured')
    expect(result.summary).toContain('Hemoglobin: 13.5 g/dL')
    expect(result.limitations.join(' ')).toContain('OCR text may contain errors')
    expect(result.limitations.join(' ')).toContain('Not medical advice')
    expect(result.limitations.join(' ').toLowerCase()).not.toContain('you have ')
    expect(extractiveExcerpt('a'.repeat(50), 10)).toBe(`${'a'.repeat(9)}…`)
  })

  it('reports OCR NOT_CONFIGURED honestly and validates provider config', async () => {
    const provider = new NotConfiguredOcrProvider({ DOCUMENT_OCR_PROVIDER: 'http' })
    expect(provider.getStatus()).toMatchObject({ status: 'NOT_CONFIGURED', configured: false })
    expect(provider.getStatus().message).toContain('incomplete')
    await expect(provider.extract()).rejects.toBeInstanceOf(OcrNotConfiguredError)
    expect(resolveOcrConfig({})).toBeNull()
    expect(resolveOcrConfig({ DOCUMENT_OCR_PROVIDER: 'http', DOCUMENT_OCR_BASE_URL: 'http://127.0.0.1:9999' })).toBeNull()
    expect(resolveOcrConfig({ DOCUMENT_OCR_PROVIDER: 'paid', DOCUMENT_OCR_BASE_URL: 'http://x', DOCUMENT_OCR_API_KEY: 'k' })).toBeNull()
    expect(resolveOcrConfig({ DOCUMENT_OCR_PROVIDER: 'http', DOCUMENT_OCR_BASE_URL: 'http://127.0.0.1:9999/', DOCUMENT_OCR_API_KEY: 'test-key', DOCUMENT_OCR_TIMEOUT_MS: 5000 }))
      .toEqual({ provider: 'http', baseUrl: 'http://127.0.0.1:9999', apiKey: 'test-key', timeoutMs: 5000 })
  })
})

describe('retention, confidence bounds and encrypted storage', () => {
  it('computes retention deadlines and confidence bounds', () => {
    const created = new Date('2026-12-01T00:00:00.000Z')
    const until = retentionDeadline(created, 30)
    expect(until.toISOString()).toBe('2026-12-31T00:00:00.000Z')
    expect(isRetentionExpired(until, new Date('2026-12-30T23:59:59.000Z'))).toBe(false)
    expect(isRetentionExpired(until, new Date('2026-12-31T00:00:00.000Z'))).toBe(true)
    expect(normalizeConfidence(2)).toBe(1)
    expect(normalizeConfidence(-1)).toBe(0)
    expect(normalizeConfidence('x')).toBeNull()
  })

  it('encrypts buffers, detects tampering and stores files encrypted under opaque keys', async () => {
    const plain = Buffer.from('%PDF-1.4 synthetic marker PULSE_SECRET_MARKER')
    const encrypted = encryptBuffer(plain)
    expect(encrypted.subarray(0, 4).toString()).toBe('PCD1')
    expect(encrypted.toString('latin1')).not.toContain('PULSE_SECRET_MARKER')
    expect(decryptBuffer(encrypted).equals(plain)).toBe(true)
    const tampered = Buffer.from(encrypted)
    tampered[tampered.length - 1] = (tampered[tampered.length - 1]! ^ 0xff) & 0xff
    expect(() => decryptBuffer(tampered)).toThrow()

    const dir = await mkdtemp(join(tmpdir(), 'pulse-documents-test-'))
    try {
      const storage = new LocalEncryptedDocumentStorage(dir)
      const stored = await storage.put(plain)
      expect(isValidStorageKey(stored.storageKey)).toBe(true)
      expect(stored).toMatchObject({ storageProvider: 'local-encrypted', encryptedAtRest: true })
      expect(storage.provider).toBe('local-encrypted')
      const onDisk = await readFile(join(dir, stored.storageKey), 'latin1')
      expect(onDisk).not.toContain('PULSE_SECRET_MARKER')
      expect((await storage.get(stored.storageKey)).equals(plain)).toBe(true)
      await expect(storage.get('../escape.enc')).rejects.toThrow(/Invalid storage key/)
      expect(isValidStorageKey('../../etc/passwd')).toBe(false)
      await storage.remove(stored.storageKey)
      expect(await storage.exists(stored.storageKey)).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
