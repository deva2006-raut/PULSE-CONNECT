import { detectLanguage, sanitizeUntrustedText } from './safety.ts'
import type { SupportedLanguage } from './types.ts'

// ---------------------------------------------------------------------------
// Milestone E: PULSE Voice AI provider-independent contracts.
//
// PULSE servers never accept, store or forward audio in Milestone E. Speech
// recognition and speech synthesis run on the platform (browser or device)
// when available; only the recognized text goes through the existing PULSE AI
// message API. The server-side STT/TTS providers below are intentionally
// NOT_CONFIGURED. No external speech account, key or paid API is used.
// ---------------------------------------------------------------------------

export const VOICE_LANGUAGES: SupportedLanguage[] = ['en', 'hi', 'mr']

export const VOICE_LOCALES: Record<SupportedLanguage, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
}

export const VOICE_LIMITS = {
  maxRecordingMs: 30_000,
  maxAudioBytes: 1_000_000,
  maxTranscriptChars: 2000,
  maxSpeechChars: 4000,
  minSpeechSpeed: 0.5,
  maxSpeechSpeed: 2,
  providerTimeoutMs: 15_000,
} as const

export type VoiceProviderState = 'CONFIGURED' | 'NOT_CONFIGURED'
export type VoiceLanguageChoice = 'auto' | SupportedLanguage

export interface VoiceProviderStatus {
  type: 'stt' | 'tts'
  status: VoiceProviderState
  configured: boolean
  provider: string
  runsOn: 'server' | 'platform'
  languages: SupportedLanguage[]
  message: string
}

export type VoiceErrorCode =
  | 'NOT_CONFIGURED'
  | 'UNSUPPORTED_LANGUAGE'
  | 'EMPTY_TRANSCRIPTION'
  | 'TRANSCRIPT_TOO_LONG'
  | 'AUDIO_TOO_LARGE'
  | 'RECORDING_TOO_LONG'
  | 'INVALID_INPUT'
  | 'NO_ACTIVE_SESSION'
  | 'SESSION_LIMIT'
  | 'PERMISSION_DENIED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'NO_SPEECH'
  | 'VOICE_UNAVAILABLE'
  | 'PLAYBACK_FAILED'
  | 'PROVIDER_ERROR'

export class VoiceProviderError extends Error {
  readonly code: VoiceErrorCode
  readonly status: number | null

  constructor(code: VoiceErrorCode, message: string, status: number | null = null) {
    super(message)
    this.name = 'VoiceProviderError'
    this.code = code
    this.status = status
  }
}

// ---------------------------------------------------------------------------
// Language resolution (English, Hindi, Marathi; mixed Hindi-English foundation)
// ---------------------------------------------------------------------------

export interface VoiceLanguageResolution {
  language: SupportedLanguage
  locale: string
  detected: boolean
}

const SUPPORTED = new Set<string>(VOICE_LANGUAGES)

function explicitLanguage(value: string): SupportedLanguage | null {
  const base = value.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  return SUPPORTED.has(base) ? (base as SupportedLanguage) : null
}

/**
 * Resolves a requested voice language or locale code to a supported language.
 * `auto` uses local script/keyword detection (foundation only; no speech model).
 * Unsupported languages throw UNSUPPORTED_LANGUAGE instead of silently guessing.
 */
export function resolveVoiceLanguage(
  requested?: string | null,
  transcript?: string | null,
  fallback: SupportedLanguage = 'en',
): VoiceLanguageResolution {
  const raw = (requested ?? '').trim()
  const normalized = raw.toLowerCase()
  if (raw && normalized !== 'auto') {
    const language = explicitLanguage(raw)
    if (!language) {
      throw new VoiceProviderError(
        'UNSUPPORTED_LANGUAGE',
        `Voice language "${raw}" is not supported. Supported languages are English (en), Hindi (hi) and Marathi (mr).`,
      )
    }
    return { language, locale: VOICE_LOCALES[language], detected: false }
  }
  const sample = (transcript ?? '').trim()
  const language = sample ? detectLanguage(sample, fallback) : fallback
  return { language, locale: VOICE_LOCALES[language], detected: Boolean(sample) }
}

export class VoiceLanguageResolver {
  supports(value: string | null | undefined): boolean {
    const raw = (value ?? '').trim().toLowerCase()
    if (!raw || raw === 'auto') return true
    return explicitLanguage(raw) !== null
  }

  localeFor(language: SupportedLanguage): string {
    return VOICE_LOCALES[language]
  }

  resolve(requested?: string | null, transcript?: string | null, fallback: SupportedLanguage = 'en'): VoiceLanguageResolution {
    return resolveVoiceLanguage(requested, transcript, fallback)
  }
}

// ---------------------------------------------------------------------------
// Input validation and limits
// ---------------------------------------------------------------------------

/** Trims, removes control characters and validates a recognized transcript. */
export function validateTranscript(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    throw new VoiceProviderError('EMPTY_TRANSCRIPTION', 'No speech was recognized. Please try again or type your message.')
  }
  const cleaned = sanitizeUntrustedText(raw, VOICE_LIMITS.maxTranscriptChars + 1)
  if (!cleaned) {
    throw new VoiceProviderError('EMPTY_TRANSCRIPTION', 'No speech was recognized. Please try again or type your message.')
  }
  if (cleaned.length > VOICE_LIMITS.maxTranscriptChars) {
    throw new VoiceProviderError(
      'TRANSCRIPT_TOO_LONG',
      `The transcription is too long. Keep it under ${VOICE_LIMITS.maxTranscriptChars} characters.`,
    )
  }
  return cleaned
}

export function validateRecordingLimits(input: { durationMs?: number; sizeBytes?: number }): void {
  if (input.durationMs !== undefined) {
    if (!Number.isFinite(input.durationMs) || input.durationMs < 0) {
      throw new VoiceProviderError('INVALID_INPUT', 'Recording duration is not valid.')
    }
    if (input.durationMs > VOICE_LIMITS.maxRecordingMs) {
      throw new VoiceProviderError(
        'RECORDING_TOO_LONG',
        `Recording is longer than the ${Math.round(VOICE_LIMITS.maxRecordingMs / 1000)} second limit.`,
      )
    }
  }
  if (input.sizeBytes !== undefined) {
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes < 0) {
      throw new VoiceProviderError('INVALID_INPUT', 'Recording size is not valid.')
    }
    if (input.sizeBytes > VOICE_LIMITS.maxAudioBytes) {
      throw new VoiceProviderError('AUDIO_TOO_LARGE', 'The recording is larger than the allowed audio size limit.')
    }
  }
}

export function normalizeSpeechSpeed(speed?: number): number {
  if (speed === undefined || !Number.isFinite(speed)) return 1
  return Math.min(VOICE_LIMITS.maxSpeechSpeed, Math.max(VOICE_LIMITS.minSpeechSpeed, Math.round(speed * 100) / 100))
}

/** Sanitises reply text for speech. Long replies are cut at the safe speech limit. */
export function prepareSpeechText(raw: string): { text: string; truncated: boolean } {
  const cleaned = sanitizeUntrustedText(raw, VOICE_LIMITS.maxSpeechChars + 1)
  if (!cleaned) {
    throw new VoiceProviderError('EMPTY_TRANSCRIPTION', 'There is no reply text to read aloud.')
  }
  if (cleaned.length > VOICE_LIMITS.maxSpeechChars) {
    return { text: cleaned.slice(0, VOICE_LIMITS.maxSpeechChars), truncated: true }
  }
  return { text: cleaned, truncated: false }
}

// ---------------------------------------------------------------------------
// Audio session manager (metadata only; never stores audio bytes)
// ---------------------------------------------------------------------------

export type AudioSessionState = 'RECORDING' | 'PROCESSING'

export interface AudioSession {
  id: string
  ownerId: string
  state: AudioSessionState
  startedAt: string
  durationMs: number
  sizeBytes: number
}

export interface AudioSessionManager {
  begin(input: { ownerId: string; now?: Date }): AudioSession
  update(sessionId: string, patch: { durationMs?: number; sizeBytes?: number }): AudioSession
  complete(sessionId: string): void
  cancel(sessionId: string): void
  getSession(sessionId: string): AudioSession | null
  activeCount(): number
  cleanupAll(): void
}

/**
 * In-memory session tracker for provider-neutral audio limits. It keeps only
 * metadata (owner, counters, state) and removes every entry on cancel, complete
 * or cleanup. It is not attached to the public API in Milestone E because no
 * audio is uploaded to the server.
 */
export class InMemoryAudioSessionManager implements AudioSessionManager {
  private readonly sessions = new Map<string, AudioSession>()
  private counter = 0

  begin(input: { ownerId: string; now?: Date }): AudioSession {
    const ownerId = input.ownerId.trim()
    if (!ownerId) throw new VoiceProviderError('INVALID_INPUT', 'A session owner is required.')
    for (const session of this.sessions.values()) {
      if (session.ownerId === ownerId && session.state !== 'PROCESSING') {
        throw new VoiceProviderError('SESSION_LIMIT', 'An audio session is already active. Stop it before starting another.')
      }
    }
    const id = `audio-${++this.counter}`
    const session: AudioSession = {
      id,
      ownerId,
      state: 'RECORDING',
      startedAt: (input.now ?? new Date()).toISOString(),
      durationMs: 0,
      sizeBytes: 0,
    }
    this.sessions.set(id, session)
    return { ...session }
  }

  update(sessionId: string, patch: { durationMs?: number; sizeBytes?: number }): AudioSession {
    const session = this.sessions.get(sessionId)
    if (!session) throw new VoiceProviderError('NO_ACTIVE_SESSION', 'No active audio session was found.')
    try {
      validateRecordingLimits(patch)
    } catch (error) {
      // A session that exceeds a limit is closed immediately so it cannot continue.
      this.sessions.delete(sessionId)
      throw error
    }
    if (patch.durationMs !== undefined) session.durationMs = patch.durationMs
    if (patch.sizeBytes !== undefined) session.sizeBytes = patch.sizeBytes
    return { ...session }
  }

  complete(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) throw new VoiceProviderError('NO_ACTIVE_SESSION', 'No active audio session was found.')
    if (session.state === 'RECORDING') session.state = 'PROCESSING'
    this.sessions.delete(sessionId)
  }

  cancel(sessionId: string): void {
    this.sessions.delete(sessionId)
  }

  getSession(sessionId: string): AudioSession | null {
    const session = this.sessions.get(sessionId)
    return session ? { ...session } : null
  }

  activeCount(): number {
    return this.sessions.size
  }

  cleanupAll(): void {
    this.sessions.clear()
  }
}

// ---------------------------------------------------------------------------
// Speech-to-text and text-to-speech provider interfaces
// ---------------------------------------------------------------------------

export interface TranscriptionRequest {
  audio: Uint8Array
  mimeType: string
  language?: VoiceLanguageChoice
  durationMs?: number
}

export interface TranscriptionResult {
  text: string
  language: SupportedLanguage
  locale: string
  provider: string
  durationMs: number
}

export interface SpeechToTextProvider {
  readonly id: string
  getStatus(): VoiceProviderStatus
  transcribe(request: TranscriptionRequest, options?: { signal?: AbortSignal }): Promise<TranscriptionResult>
}

export interface SpeechRequest {
  text: string
  language: VoiceLanguageChoice
  speed?: number
}

export interface SpeechResult {
  audio: Uint8Array
  mimeType: string
  provider: string
  durationMs: number
}

export interface TextToSpeechProvider {
  readonly id: string
  getStatus(): VoiceProviderStatus
  synthesize(request: SpeechRequest, options?: { signal?: AbortSignal }): Promise<SpeechResult>
}

/** Bounds a provider call and maps timeout/network failures to safe voice errors. */
export async function withVoiceTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = VOICE_LIMITS.providerTimeoutMs,
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new VoiceProviderError('TIMEOUT', 'The voice provider did not answer in time. Please try again.'))
    }, Math.max(1, timeoutMs))
  })
  try {
    return await Promise.race([task(controller.signal), timeout])
  } catch (error) {
    if (error instanceof VoiceProviderError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new VoiceProviderError('CANCELLED', 'The voice request was cancelled.')
    }
    throw new VoiceProviderError('NETWORK', 'The voice provider could not be reached. Check your connection and try again.')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// Server providers: intentionally NOT_CONFIGURED (platform speech is used)
// ---------------------------------------------------------------------------

export interface VoiceConfigSource {
  STT_PROVIDER?: string
  TTS_PROVIDER?: string
}

const SERVER_STT_MESSAGE =
  'Server speech-to-text is NOT_CONFIGURED. PULSE does not upload, accept or store audio. Voice runs on your browser or device speech service when available; only the recognized text uses the existing PULSE AI API.'
const SERVER_TTS_MESSAGE =
  'Server text-to-speech is NOT_CONFIGURED. PULSE does not generate or send audio. Voice runs on your browser or device speech synthesis when available; replies stay as text on screen.'

function unsupportedProviderNote(value: string | undefined): string {
  const trimmed = (value ?? '').trim()
  return trimmed ? ` The configured value is not supported.` : ''
}

export function sttNotConfiguredStatus(source: VoiceConfigSource = {}): VoiceProviderStatus {
  return {
    type: 'stt',
    status: 'NOT_CONFIGURED',
    configured: false,
    provider: 'none',
    runsOn: 'server',
    languages: [...VOICE_LANGUAGES],
    message: `${SERVER_STT_MESSAGE}${unsupportedProviderNote(source.STT_PROVIDER)}`,
  }
}

export function ttsNotConfiguredStatus(source: VoiceConfigSource = {}): VoiceProviderStatus {
  return {
    type: 'tts',
    status: 'NOT_CONFIGURED',
    configured: false,
    provider: 'none',
    runsOn: 'server',
    languages: [...VOICE_LANGUAGES],
    message: `${SERVER_TTS_MESSAGE}${unsupportedProviderNote(source.TTS_PROVIDER)}`,
  }
}

export class NotConfiguredSpeechToTextProvider implements SpeechToTextProvider {
  readonly id = 'none'
  private readonly status: VoiceProviderStatus

  constructor(source: VoiceConfigSource = {}) {
    this.status = sttNotConfiguredStatus(source)
  }

  getStatus(): VoiceProviderStatus {
    return this.status
  }

  async transcribe(): Promise<TranscriptionResult> {
    throw new VoiceProviderError('NOT_CONFIGURED', this.status.message)
  }
}

export class NotConfiguredTextToSpeechProvider implements TextToSpeechProvider {
  readonly id = 'none'
  private readonly status: VoiceProviderStatus

  constructor(source: VoiceConfigSource = {}) {
    this.status = ttsNotConfiguredStatus(source)
  }

  getStatus(): VoiceProviderStatus {
    return this.status
  }

  async synthesize(): Promise<SpeechResult> {
    throw new VoiceProviderError('NOT_CONFIGURED', this.status.message)
  }
}

/** No server-side STT provider is enabled in Milestone E. */
export function createSpeechToTextProvider(source: VoiceConfigSource = process.env): SpeechToTextProvider {
  return new NotConfiguredSpeechToTextProvider(source)
}

/** No server-side TTS provider is enabled in Milestone E. */
export function createTextToSpeechProvider(source: VoiceConfigSource = process.env): TextToSpeechProvider {
  return new NotConfiguredTextToSpeechProvider(source)
}

// ---------------------------------------------------------------------------
// Status summary exposed to clients (no secrets; no audio claims)
// ---------------------------------------------------------------------------

export interface VoiceSummary {
  mode: 'platform'
  providers: { stt: VoiceProviderStatus; tts: VoiceProviderStatus }
  languages: SupportedLanguage[]
  locales: Record<SupportedLanguage, string>
  limits: { maxRecordingMs: number; maxTranscriptChars: number; maxSpeechChars: number }
  privacyNotice: string
  message: string
}

export function getVoiceSummary(source: VoiceConfigSource = process.env): VoiceSummary {
  return {
    mode: 'platform',
    providers: {
      stt: sttNotConfiguredStatus(source),
      tts: ttsNotConfiguredStatus(source),
    },
    languages: [...VOICE_LANGUAGES],
    locales: { ...VOICE_LOCALES },
    limits: {
      maxRecordingMs: VOICE_LIMITS.maxRecordingMs,
      maxTranscriptChars: VOICE_LIMITS.maxTranscriptChars,
      maxSpeechChars: VOICE_LIMITS.maxSpeechChars,
    },
    privacyNotice:
      'Voice uses your browser or device speech service when available. That platform service may process audio in the cloud. PULSE receives only recognized text, never the audio, and does not store recordings.',
    message:
      'Voice input and spoken replies use platform speech on your browser or device when available. Server STT and TTS are NOT_CONFIGURED; no audio is uploaded to PULSE. Text chat always works.',
  }
}
