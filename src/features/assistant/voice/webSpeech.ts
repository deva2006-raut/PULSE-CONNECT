// Web platform speech providers (Web Speech API) for PULSE Voice AI.
// No audio is sent to PULSE servers. Recognition uses the browser speech
// service selected by the browser itself (which may be cloud-based).
// Everything is injectable through WebSpeechEnvironment so unit tests use
// deterministic mocks and never touch a real microphone or speaker.

import {
  mapSpeechError,
  normalizeSpeechSpeed,
  normalizeLanguageChoice,
  permissionStateLabel,
  resolveVoiceLanguage,
  splitReplyForSpeech,
  validateTranscript,
  VoiceCoreError,
  VOICE_LOCALES,
} from './voiceCore.ts'
import type {
  MicrophonePermissionState,
  PlatformSpeechToTextProvider,
  SpeechToTextHandle,
  SpeechToTextStartOptions,
  TextToSpeechHandle,
  TextToSpeechProvider,
  TextToSpeechSpeakOptions,
  VoiceErrorCode,
  VoiceErrorInfo,
  VoiceLanguage,
  VoicePermissionResult,
  VoiceProviderStatus,
} from './types.ts'

const STT_LANGUAGES: VoiceLanguage[] = ['en', 'hi', 'mr']

export interface MediaStreamTrackLike {
  stop: () => void
}

export interface MediaStreamLike {
  getTracks: () => MediaStreamTrackLike[]
}

export interface WebSpeechRecognitionAlternativeLike {
  transcript: string
}

export interface WebSpeechRecognitionResultLike {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: WebSpeechRecognitionAlternativeLike | undefined
}

export interface WebSpeechRecognitionEventLike {
  resultIndex: number
  results: {
    readonly length: number
    readonly [index: number]: WebSpeechRecognitionResultLike | undefined
  }
}

export interface WebSpeechRecognitionErrorEventLike {
  error: string
  message?: string
}

export interface WebSpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: WebSpeechRecognitionEventLike) => void) | null
  onerror: ((event: WebSpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export type WebSpeechRecognitionCtor = new () => WebSpeechRecognitionLike

export interface WebSpeechVoiceLike {
  lang: string
  name: string
  voiceURI?: string
  default?: boolean
}

export interface WebSpeechUtteranceLike {
  text: string
  lang: string
  rate: number
  voice: WebSpeechVoiceLike | null
  onstart: (() => void) | null
  onend: (() => void) | null
  onerror: ((event?: unknown) => void) | null
}

export type WebSpeechUtteranceCtor = new (text: string) => WebSpeechUtteranceLike

export interface WebSpeechSynthesisLike {
  speaking?: boolean
  paused?: boolean
  getVoices: () => WebSpeechVoiceLike[]
  speak: (utterance: WebSpeechUtteranceLike) => void
  cancel: () => void
  pause: () => void
  resume: () => void
}

export interface PermissionStatusLike {
  state: string
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

export interface PermissionsLike {
  query: (input: { name: string }) => Promise<PermissionStatusLike>
}

export interface WebSpeechEnvironment {
  SpeechRecognitionCtor?: WebSpeechRecognitionCtor | null
  speechSynthesis?: WebSpeechSynthesisLike | null
  UtteranceCtor?: WebSpeechUtteranceCtor | null
  getUserMedia?: ((constraints: { audio: boolean }) => Promise<MediaStreamLike>) | null
  permissions?: PermissionsLike | null
  language?: string
  userAgent?: string
}

/** Reads browser capabilities without assuming they exist (SSR and test safe). */
export function readWebSpeechEnvironment(): WebSpeechEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return {}
  const w = window as unknown as {
    SpeechRecognition?: WebSpeechRecognitionCtor
    webkitSpeechRecognition?: WebSpeechRecognitionCtor
    speechSynthesis?: WebSpeechSynthesisLike
    SpeechSynthesisUtterance?: WebSpeechUtteranceCtor
  }
  const nav = navigator as unknown as {
    mediaDevices?: { getUserMedia?: (constraints: { audio: boolean }) => Promise<MediaStreamLike> }
    permissions?: PermissionsLike
    language?: string
    userAgent?: string
  }
  return {
    SpeechRecognitionCtor: w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null,
    speechSynthesis: w.speechSynthesis ?? null,
    UtteranceCtor: w.SpeechSynthesisUtterance ?? null,
    getUserMedia: nav.mediaDevices?.getUserMedia ? nav.mediaDevices.getUserMedia.bind(nav.mediaDevices) : null,
    permissions: nav.permissions ?? null,
    language: nav.language ?? 'en-IN',
    userAgent: nav.userAgent ?? '',
  }
}

export function mapPermissionState(value: string | null | undefined): MicrophonePermissionState {
  if (value === 'granted' || value === 'denied' || value === 'prompt') return value
  return 'unknown'
}

function makeError(code: VoiceErrorCode, message: string): VoiceErrorInfo {
  return { code, message }
}

// ---------------------------------------------------------------------------
// Speech-to-text: browser Web Speech API
// ---------------------------------------------------------------------------

export class WebSpeechRecognitionProvider implements PlatformSpeechToTextProvider {
  readonly id = 'web-speech-api'
  private readonly env: WebSpeechEnvironment

  constructor(env: WebSpeechEnvironment = readWebSpeechEnvironment()) {
    this.env = env
  }

  getStatus(): VoiceProviderStatus {
    const supported = typeof this.env.SpeechRecognitionCtor === 'function'
    return {
      type: 'stt',
      status: supported ? 'CONFIGURED' : 'NOT_CONFIGURED',
      configured: supported,
      provider: supported ? 'web-speech-api' : 'none',
      languages: [...STT_LANGUAGES],
      message: supported
        ? 'Browser speech recognition is available (Web Speech API). Your browser speech service processes the audio and may use the cloud. PULSE receives only text and never stores recordings.'
        : 'Speech-to-text is NOT_CONFIGURED: this browser does not support speech recognition (Web Speech API). Use a current Chrome or Edge browser, or type your message.',
    }
  }

  async getPermissionState(): Promise<MicrophonePermissionState> {
    if (this.env.permissions?.query) {
      try {
        const status = await this.env.permissions.query({ name: 'microphone' })
        return mapPermissionState(status.state)
      } catch {
        // Some browsers do not expose microphone permission state.
      }
    }
    if (!this.env.getUserMedia) return 'unavailable'
    return 'unknown'
  }

  async requestPermission(): Promise<VoicePermissionResult> {
    if (!this.getStatus().configured) {
      return { granted: false, state: 'unavailable', message: this.getStatus().message }
    }
    if (!this.env.getUserMedia) {
      return {
        granted: false,
        state: 'unavailable',
        message: 'Microphone access needs HTTPS or localhost and a browser with microphone support. You can still type your message.',
      }
    }
    try {
      const stream = await this.env.getUserMedia({ audio: true })
      // Release the microphone immediately. SpeechRecognition uses its own session,
      // and PULSE never keeps a microphone stream open in the background.
      for (const track of stream.getTracks()) track.stop()
      return { granted: true, state: 'granted', message: permissionStateLabel('granted') }
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        return {
          granted: false,
          state: 'denied',
          message: 'Microphone permission was denied. Allow microphone access in your browser settings for this site, then tap the microphone again.',
        }
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return { granted: false, state: 'unavailable', message: 'No microphone was found on this device. Type your message instead.' }
      }
      return {
        granted: false,
        state: 'unavailable',
        message: 'The microphone is busy or unavailable. Close other recording apps and try again, or type your message.',
      }
    }
  }

  start(options: SpeechToTextStartOptions): SpeechToTextHandle {
    const noop: SpeechToTextHandle = { stop: () => undefined, cancel: () => undefined }
    const Ctor = this.env.SpeechRecognitionCtor
    if (typeof Ctor !== 'function') {
      options.onError?.(makeError('NOT_CONFIGURED', this.getStatus().message))
      options.onEnd()
      return noop
    }
    let language: VoiceLanguage
    let locale: string
    try {
      const resolution = resolveVoiceLanguage(options.language, undefined, 'en')
      language = resolution.language
      locale = options.locale || resolution.locale || VOICE_LOCALES[language]
    } catch (error) {
      options.onError?.({
        code: 'UNSUPPORTED_LANGUAGE',
        message: error instanceof Error ? error.message : 'The selected language is not supported.',
      })
      options.onEnd()
      return noop
    }

    const recognition = new Ctor()
    recognition.lang = locale
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1

    const finals: string[] = []
    let interimPreview = ''
    let interimText = ''
    let ended = false
    let cancelled = false
    let failed = false

    const settle = () => {
      if (ended) return
      ended = true
      recognition.onresult = null
      recognition.onerror = null
      recognition.onend = null
      options.onEnd()
    }

    recognition.onresult = event => {
      if (ended || cancelled) return
      const nonFinal: string[] = []
      const length = Math.min(event.results.length, 50)
      for (let index = 0; index < length; index += 1) {
        const result = event.results[index]
        if (!result) continue
        const transcript = result[0]?.transcript ?? ''
        if (result.isFinal) finals[index] = transcript
        else if (index >= event.resultIndex) nonFinal[index] = transcript
      }
      interimText = nonFinal.filter(Boolean).join(' ').trim()
      interimPreview = [finals.filter(Boolean).join(' '), interimText].filter(Boolean).join(' ').trim()
      options.onInterim(interimPreview)
    }

    recognition.onerror = event => {
      if (ended || cancelled) return
      if (event.error === 'aborted') return
      const mapped = mapSpeechError(event.error, event.message)
      if (mapped.code === 'CANCELLED') return
      failed = true
      options.onError?.(mapped)
    }

    recognition.onend = () => {
      if (ended) return
      if (cancelled || failed) {
        settle()
        return
      }
      const finalJoined = finals.filter(Boolean).join(' ').trim()
      const text = (finalJoined || interimText || interimPreview).trim()
      try {
        const valid = validateTranscript(text)
        options.onFinal(valid)
      } catch (error) {
        if (error instanceof VoiceCoreError) options.onError?.({ code: error.code as VoiceErrorCode, message: error.message })
        else options.onError?.(makeError('EMPTY_TRANSCRIPTION', 'No speech was recognized. Tap the microphone and try again.'))
      }
      settle()
    }

    const handle: SpeechToTextHandle = {
      stop: () => {
        if (ended || cancelled) return
        try {
          recognition.stop()
        } catch {
          settle()
        }
      },
      cancel: () => {
        if (ended || cancelled) return
        cancelled = true
        try {
          recognition.abort()
        } catch {
          // The browser may throw if recognition already stopped.
        }
        settle()
      },
    }

    try {
      recognition.start()
    } catch {
      options.onError?.(
        makeError('PROVIDER_ERROR', 'Speech recognition could not start. Tap the microphone to try again, or type your message.'),
      )
      settle()
    }
    return handle
  }
}

// ---------------------------------------------------------------------------
// Text-to-speech: browser speechSynthesis
// ---------------------------------------------------------------------------

export class WebSpeechSynthesisProvider implements TextToSpeechProvider {
  readonly id = 'web-speech-synthesis'
  private readonly env: WebSpeechEnvironment
  private activeStop: (() => void) | null = null

  constructor(env: WebSpeechEnvironment = readWebSpeechEnvironment()) {
    this.env = env
  }

  getStatus(): VoiceProviderStatus {
    const supported = Boolean(this.env.speechSynthesis && typeof this.env.UtteranceCtor === 'function')
    return {
      type: 'tts',
      status: supported ? 'CONFIGURED' : 'NOT_CONFIGURED',
      configured: supported,
      provider: supported ? 'web-speech-synthesis' : 'none',
      languages: [...STT_LANGUAGES],
      message: supported
        ? 'Browser speech synthesis is available. Voices depend on your browser and device. Hindi and Marathi need an installed voice; if none is available, the reply stays as text.'
        : 'Text-to-speech is NOT_CONFIGURED: this browser does not support speech synthesis. Replies stay on screen as text.',
    }
  }

  private voices(): WebSpeechVoiceLike[] {
    try {
      return this.env.speechSynthesis?.getVoices() ?? []
    } catch {
      return []
    }
  }

  private findVoice(language: VoiceLanguage, voices: WebSpeechVoiceLike[]): WebSpeechVoiceLike | null {
    const matches = voices.filter(voice => (voice.lang ?? '').toLowerCase().split(/[-_]/)[0] === language)
    if (matches.length === 0) return null
    return matches.find(voice => voice.default) ?? matches[0] ?? null
  }

  speak(options: TextToSpeechSpeakOptions): TextToSpeechHandle {
    // Never overlap speech sessions: stop the previous reply before starting a new one.
    if (this.activeStop) {
      const previous = this.activeStop
      this.activeStop = null
      previous()
    }
    const noop: TextToSpeechHandle = { pause: () => undefined, resume: () => undefined, stop: () => undefined, isPaused: () => false }
    const synth = this.env.speechSynthesis
    const Utterance = this.env.UtteranceCtor
    if (!synth || typeof Utterance !== 'function') {
      options.onError?.(makeError('NOT_CONFIGURED', this.getStatus().message))
      return noop
    }
    let language: VoiceLanguage
    try {
      const normalized = normalizeLanguageChoice(options.language)
      language = normalized === 'auto' ? 'en' : normalized
    } catch (error) {
      options.onError?.({
        code: 'UNSUPPORTED_LANGUAGE',
        message: error instanceof Error ? error.message : 'The selected language is not supported.',
      })
      return noop
    }
    let speech: ReturnType<typeof splitReplyForSpeech>
    try {
      speech = splitReplyForSpeech(options.text)
    } catch (error) {
      options.onError?.({
        code: 'EMPTY_TRANSCRIPTION',
        message: error instanceof Error ? error.message : 'There is no reply text to read aloud.',
      })
      return noop
    }
    if (speech.truncated) options.onTruncated?.(speech.originalChars - speech.spokenChars)

    const voices = this.voices()
    const voice = this.findVoice(language, voices)
    if (language !== 'en' && voices.length > 0 && !voice) {
      const name = language === 'hi' ? 'Hindi' : 'Marathi'
      options.onError?.(
        makeError(
          'VOICE_UNAVAILABLE',
          `No ${name} voice is available in this browser. The reply stays as text on screen. Install a ${name} voice or choose English.`,
        ),
      )
      return noop
    }

    const rate = normalizeSpeechSpeed(options.speed)
    let index = 0
    let started = false
    let paused = false
    let stopped = false
    let finished = false
    let current: WebSpeechUtteranceLike | null = null

    const finish = (notify: boolean) => {
      if (finished) return
      finished = true
      if (current) {
        current.onstart = null
        current.onend = null
        current.onerror = null
        current = null
      }
      if (this.activeStop === stopSelf) this.activeStop = null
      if (notify) options.onEnd?.()
    }

    const stopSelf = () => {
      if (finished) return
      stopped = true
      try {
        synth.cancel()
      } catch {
        // Ignore synth cancel errors when the engine is already idle.
      }
      finish(true)
    }

    const speakNext = () => {
      if (stopped || finished) return
      if (index >= speech.chunks.length) {
        finish(true)
        return
      }
      const chunk = speech.chunks[index]!
      index += 1
      const utterance = new Utterance(chunk)
      utterance.lang = VOICE_LOCALES[language]
      utterance.rate = rate
      if (voice) utterance.voice = voice
      utterance.onstart = () => {
        if (stopped || finished) return
        if (!started) {
          started = true
          options.onStart?.()
        }
      }
      utterance.onend = () => {
        if (stopped || finished) return
        current = null
        speakNext()
      }
      utterance.onerror = () => {
        if (stopped || finished) return
        options.onError?.(
          makeError('PLAYBACK_FAILED', 'The reply could not be read aloud on this device. The text is shown on screen.'),
        )
        finish(true)
      }
      current = utterance
      try {
        synth.speak(utterance)
      } catch {
        options.onError?.(
          makeError('PLAYBACK_FAILED', 'The reply could not be read aloud on this device. The text is shown on screen.'),
        )
        finish(true)
      }
    }

    const handle: TextToSpeechHandle = {
      pause: () => {
        if (stopped || finished || paused) return
        paused = true
        try {
          synth.pause()
        } catch {
          // Some browsers throw when pausing is not supported.
        }
        options.onPause?.()
      },
      resume: () => {
        if (stopped || finished || !paused) return
        paused = false
        try {
          synth.resume()
        } catch {
          // Some browsers throw when resuming is not supported.
        }
        options.onResume?.()
      },
      stop: () => {
        if (stopped || finished) return
        stopped = true
        try {
          synth.cancel()
        } catch {
          // Ignore.
        }
        finish(true)
      },
      isPaused: () => paused,
    }

    this.activeStop = stopSelf
    speakNext()
    return handle
  }
}

// ---------------------------------------------------------------------------
// Microphone permission helpers
// ---------------------------------------------------------------------------

export async function readMicrophonePermission(env: WebSpeechEnvironment): Promise<MicrophonePermissionState> {
  if (env.permissions?.query) {
    try {
      const status = await env.permissions.query({ name: 'microphone' })
      return mapPermissionState(status.state)
    } catch {
      // Fall through to capability-based state.
    }
  }
  if (!env.getUserMedia) return 'unavailable'
  return 'unknown'
}

/** Watches browser microphone permission changes when supported. Returns an unsubscribe function. */
export function subscribeMicrophonePermission(
  env: WebSpeechEnvironment,
  onState: (state: MicrophonePermissionState) => void,
): () => void {
  if (!env.permissions?.query) return () => undefined
  let active = true
  let detach: (() => void) | null = null
  env.permissions
    .query({ name: 'microphone' })
    .then(status => {
      if (!active) return
      onState(mapPermissionState(status.state))
      const listener = () => onState(mapPermissionState(status.state))
      status.addEventListener?.('change', listener)
      detach = () => status.removeEventListener?.('change', listener)
    })
    .catch(() => {
      if (active) onState('unknown')
    })
  return () => {
    active = false
    detach?.()
  }
}
