// Provider-independent native speech adapters for the PULSE CONNECT Expo app.
// The expo-speech and expo-speech-recognition modules are injected through
// small engine interfaces, so unit tests use deterministic mocks only.
// Microphone audio is never written to a file: no recordingOptions are passed
// to the recognizer, and PULSE servers receive only the recognized text.

import {
  mapSpeechError,
  normalizeLanguageChoice,
  normalizeSpeechSpeed,
  resolveVoiceLanguage,
  splitReplyForSpeech,
  toVoiceError,
  validateTranscript,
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
  VoiceLanguage,
  VoicePermissionResult,
  VoiceProviderStatus,
} from './types.ts'

const LANGUAGES: VoiceLanguage[] = ['en', 'hi', 'mr']

export interface NativeSpeechVoice {
  identifier: string
  language: string
  name: string
}

export interface NativeSpeechSpeakOptions {
  language: string
  rate: number
  voice?: string
  onStart?: () => void
  onDone?: () => void
  onStopped?: () => void
  onError?: (error: Error) => void
}

/** Subset of expo-speech used by the provider. */
export interface NativeSpeechEngine {
  speak: (text: string, options: NativeSpeechSpeakOptions) => void
  stop: () => Promise<void>
  pause: () => Promise<void>
  resume: () => Promise<void>
  getAvailableVoicesAsync: () => Promise<NativeSpeechVoice[]>
}

export interface NativeSttResultEvent {
  isFinal: boolean
  results: Array<{ transcript: string }>
}

export interface NativeSttErrorEvent {
  error: string
  message?: string
}

export interface NativeSttSubscription {
  remove: () => void
}

/** Subset of expo-speech-recognition used by the provider. */
export interface NativeSttEngine {
  isRecognitionAvailable: () => boolean
  requestPermissionsAsync: () => Promise<{ granted: boolean; canAskAgain?: boolean }>
  getPermissionsAsync: () => Promise<{ granted: boolean; canAskAgain?: boolean }>
  start: (options: Record<string, unknown>) => void
  stop: () => void
  abort: () => void
  onResult: (listener: (event: NativeSttResultEvent) => void) => NativeSttSubscription
  onError: (listener: (event: NativeSttErrorEvent) => void) => NativeSttSubscription
  onEnd: (listener: () => void) => NativeSttSubscription
  onNoMatch: (listener: () => void) => NativeSttSubscription
}

const STT_UNAVAILABLE_MESSAGE =
  'Speech-to-text is NOT_CONFIGURED on this device or build. The native speech recognition module or speech service is unavailable (for example in Expo Go). Use a development build on an Android device with speech recognition, or type your message.'
const TTS_UNAVAILABLE_MESSAGE =
  'Text-to-speech is NOT_CONFIGURED: the device speech module is unavailable. Replies stay on screen as text.'

export class NativeSpeechToTextProvider implements PlatformSpeechToTextProvider {
  readonly id = 'expo-speech-recognition'
  private readonly getEngine: () => NativeSttEngine | null

  constructor(getEngine: () => NativeSttEngine | null) {
    this.getEngine = getEngine
  }

  private engine(): NativeSttEngine | null {
    try {
      return this.getEngine()
    } catch {
      return null
    }
  }

  getStatus(): VoiceProviderStatus {
    const engine = this.engine()
    let available = false
    if (engine) {
      try {
        available = engine.isRecognitionAvailable()
      } catch {
        available = false
      }
    }
    return {
      type: 'stt',
      status: available ? 'CONFIGURED' : 'NOT_CONFIGURED',
      configured: available,
      provider: available ? 'expo-speech-recognition' : 'none',
      languages: [...LANGUAGES],
      message: available
        ? 'Device speech recognition is available. Your device speech service processes the audio and may use the network or cloud. PULSE receives only text and never stores recordings.'
        : STT_UNAVAILABLE_MESSAGE,
    }
  }

  async getPermissionState(): Promise<MicrophonePermissionState> {
    const engine = this.engine()
    if (!engine) return 'unavailable'
    try {
      const result = await engine.getPermissionsAsync()
      if (result.granted) return 'granted'
      return result.canAskAgain === false ? 'denied' : 'prompt'
    } catch {
      return 'unknown'
    }
  }

  async requestPermission(): Promise<VoicePermissionResult> {
    const engine = this.engine()
    if (!engine || !this.getStatus().configured) {
      return { granted: false, state: 'unavailable', message: this.getStatus().message }
    }
    try {
      const result = await engine.requestPermissionsAsync()
      if (result.granted) return { granted: true, state: 'granted', message: 'Microphone permission granted.' }
      return {
        granted: false,
        state: 'denied',
        message: 'Microphone permission was denied. Allow microphone access in device settings for PULSE CONNECT, then try again.',
      }
    } catch {
      return {
        granted: false,
        state: 'denied',
        message: 'Microphone permission could not be requested. Allow microphone access in device settings and try again.',
      }
    }
  }

  start(options: SpeechToTextStartOptions): SpeechToTextHandle {
    const noop: SpeechToTextHandle = { stop: () => undefined, cancel: () => undefined }
    const engine = this.engine()
    if (!engine || !this.getStatus().configured) {
      options.onError?.({ code: 'NOT_CONFIGURED', message: this.getStatus().message })
      options.onEnd()
      return noop
    }
    let locale: string
    let language: VoiceLanguage
    try {
      const resolution = resolveVoiceLanguage(options.language, undefined, 'en')
      language = resolution.language
      locale = options.locale || resolution.locale || VOICE_LOCALES[language]
    } catch (error) {
      options.onError?.(toVoiceError(error))
      options.onEnd()
      return noop
    }

    let ended = false
    let cancelled = false
    let failed = false
    const finals: string[] = []
    let interimPreview = ''
    let interimText = ''
    const subscriptions: NativeSttSubscription[] = []

    const cleanup = () => {
      for (const subscription of subscriptions.splice(0)) {
        try {
          subscription.remove()
        } catch {
          // Listener cleanup must never throw during teardown.
        }
      }
    }

    const settle = () => {
      if (ended) return
      ended = true
      cleanup()
      options.onEnd()
    }

    subscriptions.push(
      engine.onResult(event => {
        if (ended || cancelled) return
        const text = event.results[0]?.transcript ?? ''
        if (event.isFinal) {
          finals.push(text)
          interimText = ''
        } else {
          interimText = text
        }
        interimPreview = [finals.join(' '), event.isFinal ? '' : interimText].filter(Boolean).join(' ').trim()
        options.onInterim(interimPreview)
      }),
    )
    subscriptions.push(
      engine.onError(event => {
        if (ended || cancelled) return
        const mapped = mapSpeechError(event.error, event.message)
        if (mapped.code === 'CANCELLED') return
        failed = true
        options.onError?.(mapped)
      }),
    )
    subscriptions.push(
      engine.onNoMatch(() => {
        if (ended || cancelled) return
        failed = true
        options.onError?.({ code: 'NO_SPEECH', message: 'No speech was recognized. Tap the microphone and try again.' })
      }),
    )
    subscriptions.push(
      engine.onEnd(() => {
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
          options.onError?.(toVoiceError(error))
        }
        settle()
      }),
    )

    try {
      // No recordingOptions: audio is not saved to a temporary or permanent file.
      engine.start({
        lang: locale,
        interimResults: true,
        continuous: true,
        maxAlternatives: 1,
        addsPunctuation: true,
        requiresOnDeviceRecognition: false,
      })
    } catch {
      options.onError?.({
        code: 'PROVIDER_ERROR',
        message: 'Speech recognition could not start. Tap the microphone to try again, or type your message.',
      })
      settle()
    }

    return {
      stop: () => {
        if (ended || cancelled) return
        try {
          engine.stop()
        } catch {
          settle()
        }
      },
      cancel: () => {
        if (ended || cancelled) return
        cancelled = true
        try {
          engine.abort()
        } catch {
          // Recognizer may already be idle.
        }
        try {
          engine.stop()
        } catch {
          // Recognizer may already be idle.
        }
        settle()
      },
    }
  }
}

export class NativeSpeechSynthesisProvider implements TextToSpeechProvider {
  readonly id = 'expo-speech'
  private readonly getEngine: () => NativeSpeechEngine | null
  private activeStop: (() => void) | null = null

  constructor(getEngine: () => NativeSpeechEngine | null) {
    this.getEngine = getEngine
  }

  private engine(): NativeSpeechEngine | null {
    try {
      return this.getEngine()
    } catch {
      return null
    }
  }

  getStatus(): VoiceProviderStatus {
    const engine = this.engine()
    return {
      type: 'tts',
      status: engine ? 'CONFIGURED' : 'NOT_CONFIGURED',
      configured: Boolean(engine),
      provider: engine ? 'expo-speech' : 'none',
      languages: [...LANGUAGES],
      message: engine
        ? 'Device text-to-speech is available. Hindi and Marathi need an installed device voice; if none is available, the reply stays as text.'
        : TTS_UNAVAILABLE_MESSAGE,
    }
  }

  speak(options: TextToSpeechSpeakOptions): TextToSpeechHandle {
    if (this.activeStop) {
      const previous = this.activeStop
      this.activeStop = null
      previous()
    }
    const noop: TextToSpeechHandle = {
      pause: () => undefined,
      resume: () => undefined,
      stop: () => undefined,
      isPaused: () => false,
    }
    const engine = this.engine()
    if (!engine) {
      options.onError?.({ code: 'NOT_CONFIGURED', message: this.getStatus().message })
      return noop
    }
    let language: VoiceLanguage
    try {
      const normalized = normalizeLanguageChoice(options.language)
      language = normalized === 'auto' ? 'en' : normalized
    } catch (error) {
      options.onError?.(toVoiceError(error))
      return noop
    }
    let speech: ReturnType<typeof splitReplyForSpeech>
    try {
      speech = splitReplyForSpeech(options.text)
    } catch (error) {
      options.onError?.(toVoiceError(error))
      return noop
    }
    if (speech.truncated) options.onTruncated?.(speech.originalChars - speech.spokenChars)
    const rate = normalizeSpeechSpeed(options.speed)

    let index = 0
    let started = false
    let paused = false
    let stopped = false
    let finished = false
    let active = false
    let voiceId: string | undefined

    const finish = (notify: boolean) => {
      if (finished) return
      finished = true
      active = false
      if (this.activeStop === stopSelf) this.activeStop = null
      if (notify) options.onEnd?.()
    }

    const stopSelf = () => {
      if (finished) return
      stopped = true
      active = false
      try {
        void engine.stop().catch(() => undefined)
      } catch {
        // Ignore engine stop failures during teardown.
      }
      finish(true)
    }

    const speakNext = () => {
      if (stopped || finished || paused) return
      if (index >= speech.chunks.length) {
        finish(true)
        return
      }
      const chunk = speech.chunks[index]!
      index += 1
      active = true
      try {
        engine.speak(chunk, {
          language: VOICE_LOCALES[language],
          rate,
          ...(voiceId ? { voice: voiceId } : {}),
          onStart: () => {
            if (stopped || finished) return
            if (!started) {
              started = true
              options.onStart?.()
            }
          },
          onDone: () => {
            if (stopped || finished) return
            active = false
            speakNext()
          },
          onStopped: () => {
            if (finished) return
            active = false
            finish(true)
          },
          onError: () => {
            if (stopped || finished) return
            options.onError?.({
              code: 'PLAYBACK_FAILED',
              message: 'The reply could not be read aloud on this device. The text is shown on screen.',
            })
            finish(true)
          },
        })
      } catch {
        options.onError?.({
          code: 'PLAYBACK_FAILED',
          message: 'The reply could not be read aloud on this device. The text is shown on screen.',
        })
        finish(true)
      }
    }

    const handle: TextToSpeechHandle = {
      pause: () => {
        if (stopped || finished || paused) return
        paused = true
        try {
          void engine.pause().catch(() => undefined)
        } catch {
          // Pause may be unsupported on some devices; keep truthful state.
        }
        options.onPause?.()
      },
      resume: () => {
        if (stopped || finished || !paused) return
        paused = false
        try {
          void engine.resume().catch(() => undefined)
        } catch {
          // Resume may be unsupported on some devices.
        }
        options.onResume?.()
        if (!active) speakNext()
      },
      stop: () => {
        if (stopped || finished) return
        stopped = true
        active = false
        try {
          void engine.stop().catch(() => undefined)
        } catch {
          // Ignore.
        }
        finish(true)
      },
      isPaused: () => paused,
    }

    this.activeStop = stopSelf

    void engine
      .getAvailableVoicesAsync()
      .then(voices => {
        if (stopped || finished) return
        const list = Array.isArray(voices) ? voices : []
        const matching = list.filter(voice => (voice.language ?? '').toLowerCase().split(/[-_]/)[0] === language)
        if (language !== 'en' && list.length > 0 && matching.length === 0) {
          stopped = true
          const name = language === 'hi' ? 'Hindi' : 'Marathi'
          options.onError?.({
            code: 'VOICE_UNAVAILABLE',
            message: `No ${name} voice is installed on this device. The reply stays as text on screen. Install a ${name} voice in device settings or choose English.`,
          })
          finish(true)
          return
        }
        voiceId = matching[0]?.identifier
        speakNext()
      })
      .catch(() => {
        if (!stopped && !finished) {
          voiceId = undefined
          speakNext()
        }
      })

    return handle
  }
}
