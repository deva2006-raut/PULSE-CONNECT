// Pure voice logic shared by the web voice UI. No DOM or React access, so the
// same rules can be tested without a browser. Mirrors the server voice rules.

import type {
  AudioSessionManager,
  VoiceErrorCode,
  VoiceErrorInfo,
  VoiceLanguage,
  VoiceLanguageChoice,
  VoiceLanguageResolution,
  VoiceLanguageResolver,
  VoicePhase,
  VoiceSessionListener,
  VoiceSessionSnapshot,
} from './types.ts'

export const VOICE_LOCALES: Record<VoiceLanguage, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
}

export const VOICE_LIMITS = {
  maxRecordingMs: 30_000,
  maxTranscriptChars: 2000,
  maxSpeechChars: 4000,
  speechChunkChars: 180,
  minSpeechSpeed: 0.5,
  maxSpeechSpeed: 2,
} as const

export const VOICE_LANGUAGE_OPTIONS: Array<{ value: VoiceLanguageChoice; label: string }> = [
  { value: 'auto', label: 'Auto detect' },
  { value: 'en', label: 'English (India)' },
  { value: 'hi', label: 'हिन्दी (Hindi)' },
  { value: 'mr', label: 'मराठी (Marathi)' },
]

export class VoiceCoreError extends Error {
  readonly code: VoiceErrorCode

  constructor(code: VoiceErrorCode, message: string) {
    super(message)
    this.name = 'VoiceCoreError'
    this.code = code
  }
}

export function toVoiceError(error: unknown): VoiceErrorInfo {
  if (error instanceof VoiceCoreError) return { code: error.code, message: error.message }
  if (error instanceof Error && error.message) return { code: 'PROVIDER_ERROR', message: error.message }
  return { code: 'PROVIDER_ERROR', message: 'Voice input is not available right now. Try again or type your message.' }
}

// ---------------------------------------------------------------------------
// Language resolution (English, Hindi, Marathi; mixed Hindi-English foundation)
// ---------------------------------------------------------------------------

const HINDI_LATIN = /\b(kitni|kitne|kitna|kya|kyaa|mujhe|mujhko|mera|meri|mere|chaahiye|chahiye|madad|batao|dikhao|kahan|kahaan|kaunse|kaun|nahi|nahin|aaj|kripya|hai|hain)\b/i
const MARATHI_LATIN = /\b(kiti|kay|kaay|mala|madat|dakhva|dakhav|ahe|aahe|aani|rugnalay|rugnaalay|blood bank madhe|sadhya)\b/i
const MARATHI_DEVANAGARI = /(आहे|काय|किती|मला|पाहिजे|रुग्णालय|मदत|दाखवा|आणि|रक्तपेढी|सध्या|कोणते|कुठे)/u
const HINDI_DEVANAGARI = /(है|हैं|क्या|कितनी|कितने|मुझे|मेरा|मेरी|मदद|बताओ|दिखाओ|कहाँ|कौन|रक्त|अस्पताल|कृपया)/u
const DEVANAGARI = /[\u0900-\u097F]/u
const SUPPORTED = new Set<string>(['en', 'hi', 'mr'])

function languageFromLocale(value: string | null | undefined): VoiceLanguage | null {
  const base = (value ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? ''
  return SUPPORTED.has(base) ? (base as VoiceLanguage) : null
}

export function normalizeLanguageChoice(value: string | null | undefined): VoiceLanguageChoice {
  const raw = (value ?? '').trim().toLowerCase()
  if (!raw || raw === 'auto') return 'auto'
  const language = languageFromLocale(raw)
  if (!language) {
    throw new VoiceCoreError(
      'UNSUPPORTED_LANGUAGE',
      `Voice language "${value}" is not supported. Supported languages are English (en), Hindi (hi) and Marathi (mr).`,
    )
  }
  return language
}

export function detectVoiceLanguage(text: string, fallback: VoiceLanguage = 'en'): VoiceLanguage {
  const value = text.trim()
  if (DEVANAGARI.test(value)) {
    if (MARATHI_DEVANAGARI.test(value)) return 'mr'
    if (HINDI_DEVANAGARI.test(value)) return 'hi'
    return fallback === 'mr' ? 'mr' : 'hi'
  }
  if (MARATHI_LATIN.test(value)) return 'mr'
  if (HINDI_LATIN.test(value)) return 'hi'
  return fallback
}

/**
 * Resolves a requested voice language or locale code. `auto` uses local
 * script/keyword detection only (no speech model). Mixed Hindi-English text
 * uses the Hindi foundation when Devanagari or Hindi Latin keywords appear.
 */
export function resolveVoiceLanguage(
  choice: string | null | undefined,
  transcript?: string | null,
  fallback: VoiceLanguage = 'en',
): VoiceLanguageResolution {
  const normalized = normalizeLanguageChoice(choice)
  if (normalized !== 'auto') {
    return { language: normalized, locale: VOICE_LOCALES[normalized], detected: false }
  }
  const sample = (transcript ?? '').trim()
  const language = sample ? detectVoiceLanguage(sample, fallback) : fallback
  return { language, locale: VOICE_LOCALES[language], detected: Boolean(sample) }
}

export class DefaultVoiceLanguageResolver implements VoiceLanguageResolver {
  resolve(choice: string, transcript?: string, fallback: VoiceLanguage = 'en'): VoiceLanguageResolution {
    return resolveVoiceLanguage(choice, transcript, fallback)
  }

  localeFor(language: VoiceLanguage): string {
    return VOICE_LOCALES[language]
  }
}

// ---------------------------------------------------------------------------
// Transcript validation, errors and permissions
// ---------------------------------------------------------------------------

export function validateTranscript(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    throw new VoiceCoreError('EMPTY_TRANSCRIPTION', 'No speech was recognized. Please try again or type your message.')
  }
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n/g, '\n').trim()
  if (!cleaned) {
    throw new VoiceCoreError('EMPTY_TRANSCRIPTION', 'No speech was recognized. Please try again or type your message.')
  }
  if (cleaned.length > VOICE_LIMITS.maxTranscriptChars) {
    throw new VoiceCoreError(
      'MESSAGE_TOO_LONG',
      `The transcription is too long. Keep it under ${VOICE_LIMITS.maxTranscriptChars} characters.`,
    )
  }
  return cleaned
}

export function mapSpeechError(raw: string | null | undefined, detail?: string): VoiceErrorInfo {
  const value = (raw ?? '').trim().toLowerCase()
  if (value.includes('not-allowed') || value.includes('permission') || value.includes('denied')) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Microphone permission was denied. Allow microphone access in your browser or device settings, then try again.',
    }
  }
  if (value.includes('network') || value.includes('offline')) {
    return {
      code: 'NETWORK',
      message: 'Speech recognition needs a network connection for this speech service. Check your connection and try again, or type your message.',
    }
  }
  if (value.includes('timeout') || value.includes('timed out')) {
    return { code: 'TIMEOUT', message: 'Speech recognition took too long. Tap the microphone to try again.' }
  }
  if (value.includes('no-speech') || value.includes('no speech') || value.includes('nomatch') || value.includes('no-match')) {
    return { code: 'NO_SPEECH', message: 'No speech was recognized. Tap the microphone and try again.' }
  }
  if (value.includes('language') || value.includes('unsupported')) {
    return {
      code: 'UNSUPPORTED_LANGUAGE',
      message: 'The selected language is not supported by this speech service. Choose English, Hindi or Marathi, or type your message.',
    }
  }
  if (value.includes('aborted') || value.includes('cancelled')) {
    return { code: 'CANCELLED', message: 'Recording was cancelled.' }
  }
  return {
    code: 'PROVIDER_ERROR',
    message: detail?.trim() || 'Speech recognition is not available right now. Try again or type your message.',
  }
}

export function permissionStateLabel(state: 'granted' | 'denied' | 'prompt' | 'unknown' | 'unavailable'): string {
  switch (state) {
    case 'granted':
      return 'Microphone permission: granted.'
    case 'denied':
      return 'Microphone permission: denied. Allow microphone access in browser or device settings and try again.'
    case 'prompt':
      return 'Microphone permission: not requested yet. It is requested only when you tap the microphone.'
    case 'unavailable':
      return 'Microphone: unavailable. Use HTTPS or localhost and a browser or device with microphone support.'
    default:
      return 'Microphone permission: unknown. It is requested only when you tap the microphone.'
  }
}

export function permissionStateShort(state: 'granted' | 'denied' | 'prompt' | 'unknown' | 'unavailable'): string {
  switch (state) {
    case 'granted':
      return 'granted'
    case 'denied':
      return 'denied'
    case 'prompt':
      return 'not requested'
    case 'unavailable':
      return 'unavailable'
    default:
      return 'unknown'
  }
}

export function canStartListeningFromPermission(state: 'granted' | 'denied' | 'prompt' | 'unknown' | 'unavailable'): boolean {
  return state !== 'denied' && state !== 'unavailable'
}

// ---------------------------------------------------------------------------
// Speech text preparation and speed
// ---------------------------------------------------------------------------

export function normalizeSpeechSpeed(speed?: number): number {
  if (speed === undefined || !Number.isFinite(speed)) return 1
  const clamped = Math.min(VOICE_LIMITS.maxSpeechSpeed, Math.max(VOICE_LIMITS.minSpeechSpeed, speed))
  return Math.round(clamped * 100) / 100
}

export interface SpeechChunks {
  chunks: string[]
  truncated: boolean
  spokenChars: number
  originalChars: number
}

/** Bounds long replies and splits them into short utterances safe for mobile TTS engines. */
export function splitReplyForSpeech(text: string): SpeechChunks {
  // eslint-disable-next-line no-control-regex
  const cleaned = text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
  if (!cleaned) {
    throw new VoiceCoreError('EMPTY_TRANSCRIPTION', 'There is no reply text to read aloud.')
  }
  const originalChars = cleaned.length
  const truncated = originalChars > VOICE_LIMITS.maxSpeechChars
  const bounded = truncated ? cleaned.slice(0, VOICE_LIMITS.maxSpeechChars).trimEnd() : cleaned
  const maxChunk = VOICE_LIMITS.speechChunkChars
  const sentences = bounded
    .split(/(?<=[.!?।])\s+|\n+/u)
    .map(part => part.trim())
    .filter(Boolean)
  const chunks: string[] = []
  let current = ''
  const push = () => {
    if (current.trim()) chunks.push(current.trim())
    current = ''
  }
  for (const sentence of sentences) {
    if (sentence.length > maxChunk) {
      push()
      const words = sentence.split(/\s+/)
      let line = ''
      for (const word of words) {
        if (word.length > maxChunk) {
          if (line) push()
          for (let start = 0; start < word.length; start += maxChunk) chunks.push(word.slice(start, start + maxChunk))
          continue
        }
        if ((line + ' ' + word).trim().length > maxChunk) {
          line = line.trim()
          push()
          current = word
        } else {
          line = `${line} ${word}`.trim()
          current = line
        }
      }
      push()
      continue
    }
    if ((current + ' ' + sentence).trim().length > maxChunk) {
      push()
      current = sentence
    } else {
      current = `${current} ${sentence}`.trim()
    }
  }
  push()
  return { chunks, truncated, spokenChars: bounded.length, originalChars }
}

export function elapsedLabel(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Calls onExpire once after maxMs. Returns a clear function. */
export function startMaxDurationTimer(onExpire: () => void, maxMs: number = VOICE_LIMITS.maxRecordingMs): () => void {
  let fired = false
  const id = setTimeout(() => {
    if (fired) return
    fired = true
    onExpire()
  }, Math.max(1, maxMs))
  return () => {
    fired = true
    clearTimeout(id)
  }
}

/** Bounds any async voice provider call and maps timeout/network failures. */
export async function withVoiceTimeout<T>(task: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new VoiceCoreError('TIMEOUT', 'The voice service did not answer in time. Please try again.'))
    }, Math.max(1, timeoutMs))
  })
  try {
    return await Promise.race([task(controller.signal), timeout])
  } catch (error) {
    if (error instanceof VoiceCoreError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new VoiceCoreError('CANCELLED', 'The voice request was cancelled.')
    }
    throw new VoiceCoreError('NETWORK', 'The voice service could not be reached. Check your connection and try again.')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// Audio session state machine (prevents overlapping listening / playback)
// ---------------------------------------------------------------------------

export class VoiceSessionManager implements AudioSessionManager {
  private phase: VoicePhase = 'idle'
  private elapsedMs = 0
  private readonly maxMs: number
  private readonly listeners = new Set<VoiceSessionListener>()

  constructor(maxMs: number = VOICE_LIMITS.maxRecordingMs) {
    this.maxMs = Math.max(1000, maxMs)
  }

  getSnapshot(): VoiceSessionSnapshot {
    return { phase: this.phase, elapsedMs: this.elapsedMs, maxMs: this.maxMs }
  }

  subscribe(listener: VoiceSessionListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    const snapshot = this.getSnapshot()
    for (const listener of [...this.listeners]) listener(snapshot)
  }

  beginListening(): void {
    if (this.phase === 'listening') {
      throw new VoiceCoreError('BUSY', 'Recording is already active. Stop it before starting again.')
    }
    if (this.phase === 'speaking' || this.phase === 'paused') {
      throw new VoiceCoreError('BUSY', 'Stop the spoken reply before starting the microphone.')
    }
    if (this.phase === 'review') {
      throw new VoiceCoreError('BUSY', 'Send or cancel the current transcription before recording again.')
    }
    this.phase = 'listening'
    this.elapsedMs = 0
    this.emit()
  }

  tick(deltaMs: number): { elapsedMs: number; expired: boolean } {
    if (this.phase !== 'listening') return { elapsedMs: this.elapsedMs, expired: false }
    const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0
    this.elapsedMs = Math.min(this.maxMs, this.elapsedMs + delta)
    this.emit()
    return { elapsedMs: this.elapsedMs, expired: this.elapsedMs >= this.maxMs }
  }

  endListening(review = false): void {
    if (this.phase !== 'listening') return
    this.phase = review ? 'review' : 'idle'
    if (!review) {
      this.elapsedMs = 0
      this.emit()
    } else {
      this.emit()
    }
  }

  completeReview(): void {
    if (this.phase !== 'review') return
    this.phase = 'idle'
    this.elapsedMs = 0
    this.emit()
  }

  beginSpeaking(): void {
    if (this.phase === 'speaking' || this.phase === 'paused') {
      throw new VoiceCoreError('BUSY', 'A reply is already being read aloud. Stop it first.')
    }
    if (this.phase === 'listening' || this.phase === 'review') {
      throw new VoiceCoreError('BUSY', 'Finish or cancel the current recording before playing a reply.')
    }
    this.phase = 'speaking'
    this.emit()
  }

  pauseSpeaking(): void {
    if (this.phase !== 'speaking') return
    this.phase = 'paused'
    this.emit()
  }

  resumeSpeaking(): void {
    if (this.phase !== 'paused') return
    this.phase = 'speaking'
    this.emit()
  }

  endSpeaking(): void {
    if (this.phase !== 'speaking' && this.phase !== 'paused') return
    this.phase = 'idle'
    this.emit()
  }

  cancel(): boolean {
    const active = this.phase === 'listening' || this.phase === 'speaking' || this.phase === 'paused'
    this.phase = 'idle'
    this.elapsedMs = 0
    this.emit()
    return active
  }
}

// ---------------------------------------------------------------------------
// Lifecycle guard: stops microphones / playback on hidden tabs or background
// ---------------------------------------------------------------------------

export class VoiceLifecycleGuard {
  private readonly handlers = new Set<() => void>()

  register(handler: () => void): () => void {
    this.handlers.add(handler)
    return () => {
      this.handlers.delete(handler)
    }
  }

  get size(): number {
    return this.handlers.size
  }

  /** Calls every registered interrupt handler. It never starts any voice session. */
  interrupt(): number {
    let count = 0
    for (const handler of [...this.handlers]) {
      try {
        handler()
        count += 1
      } catch {
        // One failing cleanup must not skip the rest.
      }
    }
    return count
  }

  dispose(): void {
    this.handlers.clear()
  }
}
