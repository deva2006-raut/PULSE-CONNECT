import { createHash } from 'node:crypto'
import { AppError } from '../../lib/errors.ts'
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  DOCUMENT_EXTENSIONS,
  DOCUMENT_TYPES,
  MAX_STRUCTURED_FIELDS,
  type AllowedDocumentMime,
  type DocumentTypeValue,
} from './constants.ts'

// Pure, deterministic upload validation and document analysis helpers.
// No clock, no file system and no network I/O happen in this file.

export function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Removes control characters and path separators from a display title. */
export function sanitizeTitle(input: string | undefined, fallback = 'Untitled document'): string {
  const cleaned = (input ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
  return cleaned.length > 0 ? cleaned : fallback
}

export function sanitizeDescription(input: string | undefined): string | null {
  if (!input) return null
  const cleaned = input
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
  return cleaned.length > 0 ? cleaned : null
}

/**
 * Validates a client-supplied file name for display only. It is never used as a
 * storage path. Rejects traversal, double extensions and control characters.
 */
export function validateFileName(fileName: string | undefined, mime: AllowedDocumentMime): string {
  if (fileName === undefined || fileName.trim() === '') return 'document'
  const trimmed = fileName.trim()
  if (trimmed.length > 160) throw new AppError(400, 'UNSAFE_FILE', 'File name is too long.')
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new AppError(400, 'UNSAFE_FILE', 'File name contains characters that are not allowed.')
  }
  if (/[\\/]/.test(trimmed) || trimmed.includes('..')) {
    throw new AppError(400, 'UNSAFE_FILE', 'File name must not contain path separators or traversal sequences.')
  }
  const lower = trimmed.toLowerCase()
  // A name like report.pdf.exe hides an executable behind an allowed extension.
  if (/\.(pdf|png|jpe?g)\.[a-z0-9]+$/i.test(lower)) {
    throw new AppError(400, 'UNSAFE_FILE', 'Double file extensions are not allowed.')
  }
  const allowed = DOCUMENT_EXTENSIONS[mime]
  if (!allowed.some(extension => lower.endsWith(extension))) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'File extension does not match the allowed document types (PDF, PNG, JPEG).')
  }
  return sanitizeTitle(trimmed)
}

function startsWithBytes(data: Buffer, bytes: readonly number[]): boolean {
  if (data.length < bytes.length) return false
  for (let index = 0; index < bytes.length; index += 1) {
    if (data[index] !== bytes[index]) return false
  }
  return true
}

export function detectFileSignature(data: Buffer): AllowedDocumentMime | null {
  if (startsWithBytes(data, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf' // %PDF-
  if (startsWithBytes(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWithBytes(data, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  return null
}

export interface FileValidationInput {
  mimeType: string | undefined
  fileName?: string
  data: Buffer
  maxBytes: number
}

export interface FileValidationResult {
  mimeType: AllowedDocumentMime
  fileName: string
  sizeBytes: number
  checksumSha256: string
}

const MALICIOUS_SIGNATURES: ReadonlyArray<{ label: string; bytes: readonly number[] }> = [
  { label: 'Windows executable', bytes: [0x4d, 0x5a] }, // MZ
  { label: 'ELF executable', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { label: 'ZIP archive', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { label: 'Shell script', bytes: [0x23, 0x21] }, // #!
]

const PDF_ACTIVE_PATTERNS = ['/javascript', '/js', '/openaction', '/launch', '/embeddedfile', '/richmedia']
const TEXT_ACTIVE_PATTERNS = ['<script', '<html', '<iframe', 'javascript:', 'onerror=']

function asciiHaystack(data: Buffer): string {
  // Latin1 keeps a 1:1 byte mapping, so signatures are found even in binary files.
  return data.length > 2_000_000 ? data.subarray(0, 2_000_000).toString('latin1').toLowerCase() : data.toString('latin1').toLowerCase()
}

/** Heuristic malware/content scan. Not a replacement for a real antivirus provider. */
export function scanForMaliciousContent(data: Buffer, mime: AllowedDocumentMime): string | null {
  for (const signature of MALICIOUS_SIGNATURES) {
    // PDF and image files must not start with an executable/archive header.
    if (startsWithBytes(data, signature.bytes)) return `Executable or archive signature detected (${signature.label}).`
  }
  const haystack = asciiHaystack(data)
  if (mime === 'application/pdf') {
    if (haystack.includes('pk\u0003\u0004') || haystack.includes('\u007felf')) {
      return 'Embedded executable or archive signature detected in the PDF.'
    }
    for (const pattern of PDF_ACTIVE_PATTERNS) {
      if (haystack.includes(pattern)) return 'PDF contains active or embedded content that is not allowed.'
    }
  }
  for (const pattern of TEXT_ACTIVE_PATTERNS) {
    if (haystack.includes(pattern)) return 'File contains script or HTML content that is not allowed.'
  }
  return null
}

export function validateFileUpload(input: FileValidationInput): FileValidationResult {
  const mime = (input.mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(mime as AllowedDocumentMime)) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only PDF, PNG and JPEG documents are accepted.')
  }
  const allowedMime = mime as AllowedDocumentMime
  if (input.data.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'The uploaded file is empty.')
  }
  if (input.data.length > input.maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', `The uploaded file exceeds the ${Math.floor(input.maxBytes / (1024 * 1024))} MB limit.`)
  }
  const fileName = validateFileName(input.fileName, allowedMime)
  const detected = detectFileSignature(input.data)
  if (!detected) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'File content does not match an allowed document format.')
  }
  if (detected !== allowedMime) {
    throw new AppError(400, 'UNSAFE_FILE', 'Declared file type does not match the real file signature.')
  }
  const malicious = scanForMaliciousContent(input.data, allowedMime)
  if (malicious) {
    throw new AppError(400, 'UNSAFE_FILE', malicious)
  }
  return {
    mimeType: allowedMime,
    fileName,
    sizeBytes: input.data.length,
    checksumSha256: sha256Hex(input.data),
  }
}

// ---------------------------------------------------------------------------
// Medical document classification (deterministic, explainable, advisory)
// ---------------------------------------------------------------------------

export interface ClassificationResult {
  type: DocumentTypeValue
  confidence: number
  source: 'FILENAME_AND_TEXT_KEYWORDS' | 'FILENAME_KEYWORDS' | 'UPLOAD_TYPE_HINT' | 'USER_PROVIDED' | 'DEFAULT_OTHER'
  reasons: string[]
}

const TYPE_KEYWORDS: Record<Exclude<DocumentTypeValue, 'OTHER'>, readonly string[]> = {
  BLOOD_REPORT: ['blood group', 'blood report', 'haemoglobin', 'hemoglobin', 'platelet count', 'rbc count', 'wbc count', 'blood test', 'cbc'],
  LAB_REPORT: ['lab report', 'laboratory report', 'reference range', 'test report', 'glucose', 'cholesterol', 'creatinine', 'biopsy', 'pathology', 'urinalysis'],
  PRESCRIPTION: ['prescription', 'rx', 'tablet', 'capsule', 'syrup', 'dosage', 'twice daily', 'once daily', 'medication', 'prescribed by'],
  DISCHARGE_SUMMARY: ['discharge summary', 'date of admission', 'date of discharge', 'hospital course', 'follow up', 'follow-up advice'],
  MEDICAL_CERTIFICATE: ['medical certificate', 'fit to', 'certify', 'certificate of medical', 'sick leave', 'fitness certificate'],
}

function scoreText(haystack: string): Array<{ type: DocumentTypeValue; score: number; hits: string[] }> {
  const results: Array<{ type: DocumentTypeValue; score: number; hits: string[] }> = []
  for (const [type, keywords] of Object.entries(TYPE_KEYWORDS) as Array<[Exclude<DocumentTypeValue, 'OTHER'>, readonly string[]]>) {
    const hits = keywords.filter(keyword => haystack.includes(keyword))
    if (hits.length > 0) results.push({ type, score: hits.length, hits })
  }
  return results.sort((left, right) => right.score - left.score)
}

export function classifyDocument(input: {
  fileName?: string
  title?: string
  typeHint?: DocumentTypeValue
  text?: string
}): ClassificationResult {
  const filename = `${input.fileName ?? ''} ${input.title ?? ''}`.toLowerCase().replace(/[_./-]+/g, ' ')
  const text = (input.text ?? '').toLowerCase().slice(0, 100_000)
  const textScores = text.length > 0 ? scoreText(text) : []
  const nameScores = filename.trim().length > 0 ? scoreText(filename) : []

  if (textScores.length > 0 || nameScores.length > 0) {
    const combined = new Map<DocumentTypeValue, { score: number; hits: string[] }>()
    for (const entry of [...nameScores, ...textScores]) {
      const current = combined.get(entry.type) ?? { score: 0, hits: [] }
      combined.set(entry.type, {
        score: current.score + Math.min(entry.score, 3) * (entry.type === textScores[0]?.type ? 1 : 1),
        hits: [...new Set([...current.hits, ...entry.hits])],
      })
    }
    const ranked = [...combined.entries()].sort((left, right) => right[1].score - left[1].score)
    const [bestType, best] = ranked[0]!
    const total = ranked.reduce((sum, entry) => sum + entry[1].score, 0) || 1
    const confidence = Math.min(0.85, Math.max(0.35, 0.4 + (best.score / total) * 0.45))
    return {
      type: bestType,
      confidence: Number(confidence.toFixed(4)),
      source: text.length > 0 && nameScores.length > 0 ? 'FILENAME_AND_TEXT_KEYWORDS' : textScores.length > 0 ? 'FILENAME_AND_TEXT_KEYWORDS' : 'FILENAME_KEYWORDS',
      reasons: best.hits.slice(0, 5).map(hit => `keyword: ${hit}`),
    }
  }

  if (input.typeHint && DOCUMENT_TYPES.includes(input.typeHint) && input.typeHint !== 'OTHER') {
    return {
      type: input.typeHint,
      confidence: 0.5,
      source: 'UPLOAD_TYPE_HINT',
      reasons: ['Used the type selected at upload; no classification keywords were found.'],
    }
  }

  return { type: 'OTHER', confidence: 0.2, source: 'DEFAULT_OTHER', reasons: ['No medical document keywords matched.'] }
}

// ---------------------------------------------------------------------------
// Pattern-based structured field extraction (suggestions only)
// ---------------------------------------------------------------------------

export interface ExtractedField {
  label: string
  value: string
  unit: string | null
  confidence: number
  source: 'OCR_TEXT_PATTERN'
}

export interface StructuredExtractionResult {
  version: string
  fields: ExtractedField[]
  dates: string[]
  notes: string[]
}

const FIELD_PATTERN = /^([A-Za-z][A-Za-z0-9 ()/.-]{1,48}):\s*([A-Za-z0-9.,%+/()-]{1,60})(?:\s+([A-Za-z%][A-Za-z0-9%/^.-]{0,20}))?\s*$/
const DATE_PATTERN = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/g

export function extractStructuredFields(text: string): StructuredExtractionResult {
  const fields: ExtractedField[] = []
  const dates = new Set<string>()
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (const line of lines.slice(0, 2000)) {
    for (const match of line.matchAll(DATE_PATTERN)) {
      if (match[1]) dates.add(match[1])
    }
    if (fields.length >= MAX_STRUCTURED_FIELDS) continue
    const match = line.match(FIELD_PATTERN)
    if (!match) continue
    const label = match[1]!.trim().slice(0, 60)
    const value = match[2]!.trim().slice(0, 60)
    const unit = match[3]?.trim().slice(0, 20) ?? null
    if (!label || !value) continue
    fields.push({ label, value, unit, confidence: 0.55, source: 'OCR_TEXT_PATTERN' })
  }
  return {
    version: 'pulse-doc-fields-v1',
    fields,
    dates: [...dates].slice(0, 10),
    notes: [
      'Pattern-based extraction suggestions only. Values may be wrong or incomplete.',
      'Verify against the original document. Not for diagnosis or treatment decisions.',
    ],
  }
}

/** Selects a bounded extractive excerpt for summaries. Never adds facts. */
export function extractiveExcerpt(text: string, maxChars = 600): string {
  const clean = text
    .replace(/\r/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`
}

export function retentionDeadline(createdAt: Date, retentionDays: number): Date {
  return new Date(createdAt.getTime() + retentionDays * 24 * 60 * 60 * 1000)
}

export function isRetentionExpired(retentionUntil: Date, now: Date): boolean {
  return now.getTime() >= new Date(retentionUntil).getTime()
}

export function clampText(text: string, max = 200_000): string {
  return text.length > max ? text.slice(0, max) : text
}

export function normalizeConfidence(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Number(Math.min(1, Math.max(0, value)).toFixed(4))
}
