import { env } from '../../config/env.ts'
import { logger } from '../../lib/logger.ts'
import {
  SUMMARY_LIMITATIONS,
  type DocumentTypeValue,
  type OcrStatusValue,
} from './constants.ts'
import {
  clampText,
  classifyDocument,
  extractStructuredFields,
  extractiveExcerpt,
  normalizeConfidence,
  type ClassificationResult,
  type StructuredExtractionResult,
} from './validation.ts'

// Provider-independent interfaces for OCR, classification, structured extraction and summarisation.
// No external call happens unless a provider is explicitly configured.
// Reports NOT_CONFIGURED honestly; no paid provider is active by default.

// ---------------------------------------------------------------------------
// OCR provider
// ---------------------------------------------------------------------------

export interface OcrInput {
  data: Buffer
  mimeType: string
  fileName: string
}

export interface OcrResult {
  text: string
  confidence: number | null
  language: string | null
}

export interface OcrProviderStatus {
  status: 'NOT_CONFIGURED' | 'CONFIGURED'
  configured: boolean
  provider: string
  message: string
}

export interface OcrProvider {
  readonly name: string
  getStatus(): OcrProviderStatus
  extract(input: OcrInput): Promise<OcrResult>
}

export class OcrNotConfiguredError extends Error {
  readonly code = 'NOT_CONFIGURED'
  constructor(message: string) {
    super(message)
    this.name = 'OcrNotConfiguredError'
  }
}

export class OcrProviderError extends Error {
  readonly code = 'OCR_PROVIDER_ERROR'
  constructor(message: string) {
    super(message)
    this.name = 'OcrProviderError'
  }
}

export interface OcrConfigSource {
  DOCUMENT_OCR_PROVIDER?: string
  DOCUMENT_OCR_BASE_URL?: string
  DOCUMENT_OCR_API_KEY?: string
  DOCUMENT_OCR_TIMEOUT_MS?: number
}

export interface OcrConfig {
  provider: 'http'
  baseUrl: string
  apiKey: string
  timeoutMs: number
}

const clean = (value: string | undefined): string => (value ?? '').trim()

export function resolveOcrConfig(source: OcrConfigSource): OcrConfig | null {
  const provider = clean(source.DOCUMENT_OCR_PROVIDER).toLowerCase()
  const baseUrl = clean(source.DOCUMENT_OCR_BASE_URL).replace(/\/+$/, '')
  const apiKey = clean(source.DOCUMENT_OCR_API_KEY)
  if (!provider || provider === 'none' || !baseUrl || !apiKey) return null
  if (provider !== 'http') return null
  const timeout = Number(source.DOCUMENT_OCR_TIMEOUT_MS)
  return {
    provider: 'http',
    baseUrl,
    apiKey,
    timeoutMs: Number.isFinite(timeout) && timeout >= 1000 ? Math.min(timeout, 60000) : 15000,
  }
}

function hasPartialOcrConfig(source: OcrConfigSource): boolean {
  return Boolean(
    clean(source.DOCUMENT_OCR_PROVIDER) || clean(source.DOCUMENT_OCR_BASE_URL) || clean(source.DOCUMENT_OCR_API_KEY),
  )
}

export class NotConfiguredOcrProvider implements OcrProvider {
  readonly name = 'none'
  private readonly partial: boolean

  constructor(source: OcrConfigSource = {}) {
    this.partial = hasPartialOcrConfig(source)
  }

  getStatus(): OcrProviderStatus {
    return {
      status: 'NOT_CONFIGURED',
      configured: false,
      provider: this.name,
      message: this.partial
        ? 'OCR provider is NOT_CONFIGURED. Configuration is incomplete. Set DOCUMENT_OCR_PROVIDER=http, DOCUMENT_OCR_BASE_URL and DOCUMENT_OCR_API_KEY. No OCR call is made.'
        : 'OCR provider is NOT_CONFIGURED. No OCR provider is connected. Uploaded files are stored encrypted, but no text is extracted and no summary is generated.',
    }
  }

  async extract(): Promise<OcrResult> {
    throw new OcrNotConfiguredError(this.getStatus().message)
  }
}

/** Optional HTTP OCR adapter. Inactive unless fully configured. Content is never logged. */
export class HttpOcrProvider implements OcrProvider {
  readonly name = 'http'
  private readonly config: OcrConfig
  private readonly fetchImpl: typeof fetch

  constructor(config: OcrConfig, options: { fetchImpl?: typeof fetch } = {}) {
    this.config = config
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  getStatus(): OcrProviderStatus {
    return {
      status: 'CONFIGURED',
      configured: true,
      provider: this.name,
      message: 'An external OCR provider is configured. Extracted text is stored encrypted and may contain recognition errors.',
    }
  }

  async extract(input: OcrInput): Promise<OcrResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs)
    try {
      const response = await this.fetchImpl(`${this.config.baseUrl}/extract`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          mimeType: input.mimeType,
          fileName: input.fileName,
          contentBase64: input.data.toString('base64'),
        }),
        signal: controller.signal,
      })
      if (!response.ok) throw new OcrProviderError(`The OCR provider returned HTTP ${response.status}.`)
      const payload = (await response.json().catch(() => null)) as {
        text?: unknown
        confidence?: unknown
        language?: unknown
      } | null
      if (!payload || typeof payload.text !== 'string') {
        throw new OcrProviderError('The OCR provider returned an unreadable response.')
      }
      return {
        text: clampText(payload.text),
        confidence: normalizeConfidence(payload.confidence),
        language: typeof payload.language === 'string' ? payload.language.slice(0, 12) : null,
      }
    } catch (error) {
      if (error instanceof OcrProviderError) throw error
      if (error instanceof Error && error.name === 'AbortError') {
        throw new OcrProviderError('The OCR provider did not answer in time.')
      }
      throw new OcrProviderError('The OCR provider could not be reached.')
    } finally {
      clearTimeout(timer)
    }
  }
}

export function createOcrProvider(
  source: OcrConfigSource = env,
  options: { fetchImpl?: typeof fetch } = {},
): OcrProvider {
  const config = resolveOcrConfig(source)
  if (!config) return new NotConfiguredOcrProvider(source)
  return new HttpOcrProvider(config, options)
}

// ---------------------------------------------------------------------------
// Classification provider (deterministic local provider by default)
// ---------------------------------------------------------------------------

export interface ClassificationInput {
  fileName?: string
  title?: string
  typeHint?: DocumentTypeValue
  text?: string
}

export interface ClassificationProvider {
  readonly name: string
  getStatus(): { status: 'CONFIGURED'; provider: string; message: string }
  classify(input: ClassificationInput): ClassificationResult
}

export class DeterministicClassificationProvider implements ClassificationProvider {
  readonly name = 'deterministic-keywords'
  getStatus() {
    return {
      status: 'CONFIGURED' as const,
      provider: this.name,
      message: 'Local deterministic keyword classification is active. Results are suggestions only.',
    }
  }
  classify(input: ClassificationInput): ClassificationResult {
    return classifyDocument(input)
  }
}

export function createClassificationProvider(): ClassificationProvider {
  return new DeterministicClassificationProvider()
}

// ---------------------------------------------------------------------------
// Structured extraction provider (deterministic local provider by default)
// ---------------------------------------------------------------------------

export interface ExtractionInput {
  text: string
  ocrConfidence?: number | null
}

export interface ExtractionProvider {
  readonly name: string
  getStatus(): { status: 'CONFIGURED'; provider: string; message: string }
  extract(input: ExtractionInput): StructuredExtractionResult
}

export class DeterministicExtractionProvider implements ExtractionProvider {
  readonly name = 'deterministic-patterns'
  getStatus() {
    return {
      status: 'CONFIGURED' as const,
      provider: this.name,
      message: 'Local pattern-based structured extraction is active. Values, units and reference ranges are suggestions only.',
    }
  }
  extract(input: ExtractionInput): StructuredExtractionResult {
    return extractStructuredFields(input.text)
  }
}

export function createExtractionProvider(): ExtractionProvider {
  return new DeterministicExtractionProvider()
}

// ---------------------------------------------------------------------------
// Document summary provider
// ---------------------------------------------------------------------------

export interface SummaryInput {
  text: string
  title: string
  type: DocumentTypeValue
}

export interface SummaryResult {
  summary: string
  generatedBy: 'DETERMINISTIC' | 'LLM'
  providerStatus: 'NOT_CONFIGURED' | 'CONFIGURED' | 'DEGRADED'
  limitations: string[]
}

export interface SummaryProvider {
  readonly name: string
  getStatus(): { status: 'NOT_CONFIGURED' | 'CONFIGURED'; provider: string; message: string }
  summarize(input: SummaryInput): Promise<SummaryResult>
}

const TYPE_LABEL: Record<DocumentTypeValue, string> = {
  LAB_REPORT: 'lab report',
  PRESCRIPTION: 'prescription',
  DISCHARGE_SUMMARY: 'discharge summary',
  MEDICAL_CERTIFICATE: 'medical certificate',
  BLOOD_REPORT: 'blood report',
  OTHER: 'healthcare document',
}

/**
 * Default provider. It clearly labels the output as rule-based and reports the
 * AI summary provider as NOT_CONFIGURED. It never diagnoses or prescribes.
 */
export class DeterministicSummaryProvider implements SummaryProvider {
  readonly name = 'rule-based-extractive'
  readonly providerKind = 'DETERMINISTIC' as const
  private readonly aiConfigured: boolean

  constructor(options: { aiConfigured?: boolean } = {}) {
    this.aiConfigured = Boolean(options.aiConfigured)
  }

  getStatus() {
    return {
      status: 'NOT_CONFIGURED' as const,
      provider: this.name,
      message: this.aiConfigured
        ? 'No document AI summary adapter is wired. A rule-based extractive summary is used and labelled DETERMINISTIC.'
        : 'Document AI summary provider is NOT_CONFIGURED. A rule-based extractive summary is used and labelled DETERMINISTIC. No AI model generated the summary.',
    }
  }

  async summarize(input: SummaryInput): Promise<SummaryResult> {
    const excerpt = extractiveExcerpt(input.text, 600)
    const lineCount = excerpt.length > 0 ? excerpt.split(/(?<=[.!?])\s+/).length : 0
    const summary = excerpt.length > 0
      ? `Rule-based extractive summary of this ${TYPE_LABEL[input.type]} (no AI model configured). Extracted text: ${excerpt}`
      : `No OCR text is available for this ${TYPE_LABEL[input.type]}. No summary content can be generated.`
    return {
      summary,
      generatedBy: 'DETERMINISTIC',
      providerStatus: 'NOT_CONFIGURED',
      limitations: [
        ...SUMMARY_LIMITATIONS,
        ...(lineCount > 0 ? [`Extracted ${lineCount} text segment(s); long documents are truncated for the summary.`] : []),
      ],
    }
  }
}

export interface DocumentSummaryStatus {
  provider: string
  status: 'NOT_CONFIGURED' | 'CONFIGURED'
  message: string
  generatedByLabel: string
}

export function createSummaryProvider(): SummaryProvider {
  const llmConfigured = Boolean(clean(env.LLM_PROVIDER) && clean(env.LLM_BASE_URL) && clean(env.LLM_MODEL))
  // Even when an LLM provider is configured for PULSE AI chat, document summaries
  // stay deterministic until a dedicated document summary adapter is approved.
  if (llmConfigured && env.NODE_ENV !== 'test') {
    logger.info({}, 'LLM provider is configured for chat, but document summaries stay rule-based (label DETERMINISTIC).')
  }
  return new DeterministicSummaryProvider({ aiConfigured: llmConfigured })
}

export function ocrStatusLabel(status: OcrStatusValue): string {
  if (status === 'SUCCEEDED') return 'OCR text extracted. Text may contain recognition errors.'
  if (status === 'FAILED') return 'OCR processing failed. The stored file is safe; retry processing later.'
  return 'OCR provider is NOT_CONFIGURED. No text was extracted.'
}
