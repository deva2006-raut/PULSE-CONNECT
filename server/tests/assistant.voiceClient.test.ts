import { describe, expect, it, vi } from 'vitest'
// Web client pure voice core and platform adapters (deterministic mocks only).
import {
  canStartListeningFromPermission,
  mapSpeechError,
  normalizeSpeechSpeed,
  permissionStateLabel,
  permissionStateShort,
  resolveVoiceLanguage,
  startMaxDurationTimer,
  toVoiceError,
  validateTranscript,
  VoiceCoreError,
  VoiceLifecycleGuard,
  VoiceSessionManager,
  withVoiceTimeout,
  VOICE_LIMITS,
  splitReplyForSpeech,
} from '../../src/features/assistant/voice/voiceCore.ts'
import {
  readMicrophonePermission,
  subscribeMicrophonePermission,
  WebSpeechRecognitionProvider,
  WebSpeechSynthesisProvider,
  type WebSpeechRecognitionCtor,
  type WebSpeechRecognitionErrorEventLike,
  type WebSpeechRecognitionEventLike,
  type WebSpeechRecognitionLike,
  type WebSpeechSynthesisLike,
  type WebSpeechUtteranceCtor,
  type WebSpeechUtteranceLike,
  type WebSpeechVoiceLike,
} from '../../src/features/assistant/voice/webSpeech.ts'
// Mobile client pure voice core and native speech adapters (deterministic mocks only).
import {
  resolveVoiceLanguage as resolveMobileVoiceLanguage,
  VoiceSessionManager as MobileVoiceSessionManager,
} from '../../mobile/src/features/assistant/voice/voiceCore.ts'
import {
  NativeSpeechSynthesisProvider,
  NativeSpeechToTextProvider,
  type NativeSpeechEngine,
  type NativeSpeechSpeakOptions,
  type NativeSttEngine,
  type NativeSttErrorEvent,
  type NativeSttResultEvent,
} from '../../mobile/src/features/assistant/voice/nativeSpeechCore.ts'

// ---------------------------------------------------------------------------
// Browser speech mocks (deterministic; never touch a real microphone/speaker)
// ---------------------------------------------------------------------------

class FakeRecognition implements WebSpeechRecognitionLike {
  static instances: FakeRecognition[] = []
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 1
  onresult: ((event: WebSpeechRecognitionEventLike) => void) | null = null
  onerror: ((event: WebSpeechRecognitionErrorEventLike) => void) | null = null
  onend: (() => void) | null = null
  startCalls = 0
  stopCalls = 0
  abortCalls = 0

  constructor() {
    FakeRecognition.instances.push(this)
  }

  start(): void {
    this.startCalls += 1
  }

  stop(): void {
    this.stopCalls += 1
    this.onend?.()
  }

  abort(): void {
    this.abortCalls += 1
    this.onerror?.({ error: 'aborted' })
    this.onend?.()
  }

  emitInterim(text: string): void {
    this.onresult?.({
      resultIndex: 0,
      results: { 0: { isFinal: false, length: 1, 0: { transcript: text } }, length: 1 },
    })
  }

  emitFinal(text: string): void {
    this.onresult?.({
      resultIndex: 0,
      results: { 0: { isFinal: true, length: 1, 0: { transcript: text } }, length: 1 },
    })
  }

  emitError(error: string, message?: string): void {
    this.onerror?.({ error, ...(message ? { message } : {}) })
  }

  emitEnd(): void {
    this.onend?.()
  }
}

class FakeUtterance implements WebSpeechUtteranceLike {
  text: string
  lang = ''
  rate = 1
  voice: WebSpeechVoiceLike | null = null
  onstart: (() => void) | null = null
  onend: (() => void) | null = null
  onerror: ((event?: unknown) => void) | null = null

  constructor(text: string) {
    this.text = text
  }
}

interface FakeSynth extends WebSpeechSynthesisLike {
  utterances: FakeUtterance[]
  spoken: string[]
  cancelCalls: number
  pauseCalls: number
  resumeCalls: number
}

function makeFakeSynth(voices: WebSpeechVoiceLike[] = [{ lang: 'en-IN', name: 'English', default: true }]): FakeSynth {
  const synth: FakeSynth = {
    utterances: [],
    spoken: [],
    cancelCalls: 0,
    pauseCalls: 0,
    resumeCalls: 0,
    getVoices: () => voices,
    speak: utterance => {
      synth.utterances.push(utterance as FakeUtterance)
      synth.spoken.push(utterance.text)
    },
    cancel: () => {
      synth.cancelCalls += 1
    },
    pause: () => {
      synth.pauseCalls += 1
    },
    resume: () => {
      synth.resumeCalls += 1
    },
  }
  return synth
}

function makeWebStt(options: {
  granted?: boolean
  permissionErrorName?: string
  permissionState?: string
} = {}) {
  FakeRecognition.instances = []
  const stopTrack = vi.fn()
  const getUserMedia = options.granted === false
    ? vi.fn().mockRejectedValue(Object.assign(new Error('denied'), { name: options.permissionErrorName ?? 'NotAllowedError' }))
    : vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }, { stop: stopTrack }] })
  const addEventListener = vi.fn()
  const removeEventListener = vi.fn()
  const permissions = options.permissionState
    ? {
        query: vi.fn().mockResolvedValue({ state: options.permissionState, addEventListener, removeEventListener }),
      }
    : null
  const provider = new WebSpeechRecognitionProvider({
    SpeechRecognitionCtor: FakeRecognition as unknown as WebSpeechRecognitionCtor,
    getUserMedia,
    permissions,
    language: 'en-IN',
  })
  return { provider, stopTrack, getUserMedia, addEventListener, removeEventListener, permissions }
}

function sttCallbacks() {
  return {
    interim: vi.fn(),
    final: vi.fn(),
    error: vi.fn(),
    end: vi.fn(),
  }
}

// ---------------------------------------------------------------------------
// Mobile speech mocks (deterministic; never touch a real microphone/speaker)
// ---------------------------------------------------------------------------

function makeMockNativeStt(options: { available?: boolean; granted?: boolean; canAskAgain?: boolean } = {}) {
  const listeners = {
    result: new Set<(event: NativeSttResultEvent) => void>(),
    error: new Set<(event: NativeSttErrorEvent) => void>(),
    end: new Set<() => void>(),
    nomatch: new Set<() => void>(),
  }
  const start = vi.fn()
  const stop = vi.fn()
  const abort = vi.fn()
  const requestPermissionsAsync = vi.fn().mockResolvedValue({ granted: options.granted ?? true, canAskAgain: options.canAskAgain ?? true })
  const getPermissionsAsync = vi.fn().mockResolvedValue({ granted: options.granted ?? false, canAskAgain: options.canAskAgain ?? true })
  const engine: NativeSttEngine = {
    isRecognitionAvailable: () => options.available ?? true,
    requestPermissionsAsync,
    getPermissionsAsync,
    start,
    stop,
    abort,
    onResult: listener => {
      listeners.result.add(listener)
      return { remove: () => listeners.result.delete(listener) }
    },
    onError: listener => {
      listeners.error.add(listener)
      return { remove: () => listeners.error.delete(listener) }
    },
    onEnd: listener => {
      listeners.end.add(listener)
      return { remove: () => listeners.end.delete(listener) }
    },
    onNoMatch: listener => {
      listeners.nomatch.add(listener)
      return { remove: () => listeners.nomatch.delete(listener) }
    },
  }
  return {
    engine,
    start,
    stop,
    abort,
    requestPermissionsAsync,
    getPermissionsAsync,
    listeners,
    emitResult: (text: string, isFinal: boolean) => {
      for (const listener of [...listeners.result]) listener({ isFinal, results: [{ transcript: text }] })
    },
    emitError: (error: string, message?: string) => {
      for (const listener of [...listeners.error]) listener({ error, ...(message ? { message } : {}) })
    },
    emitEnd: () => {
      for (const listener of [...listeners.end]) listener()
    },
    emitNoMatch: () => {
      for (const listener of [...listeners.nomatch]) listener()
    },
  }
}

function makeMockNativeTts(voices: Array<{ identifier: string; language: string; name: string }> = [
  { identifier: 'en-1', language: 'en-IN', name: 'English' },
  { identifier: 'hi-1', language: 'hi-IN', name: 'Hindi' },
]) {
  const spoken: Array<{ text: string; options: NativeSpeechSpeakOptions }> = []
  const stop = vi.fn().mockResolvedValue(undefined)
  const pause = vi.fn().mockResolvedValue(undefined)
  const resume = vi.fn().mockResolvedValue(undefined)
  const engine: NativeSpeechEngine = {
    speak: (text, options) => {
      spoken.push({ text, options })
    },
    stop,
    pause,
    resume,
    getAvailableVoicesAsync: vi.fn().mockResolvedValue(voices),
  }
  return { engine, spoken, stop, pause, resume }
}

// ---------------------------------------------------------------------------
// Language and transcript tests (both client cores)
// ---------------------------------------------------------------------------

describe('client voice core: language resolution and validation', () => {
  it('supports English, Hindi and Marathi with locales in both web and mobile cores', () => {
    for (const resolve of [resolveVoiceLanguage, resolveMobileVoiceLanguage]) {
      expect(resolve('en')).toEqual({ language: 'en', locale: 'en-IN', detected: false })
      expect(resolve('hi')).toEqual({ language: 'hi', locale: 'hi-IN', detected: false })
      expect(resolve('mr')).toEqual({ language: 'mr', locale: 'mr-IN', detected: false })
      expect(resolve('hi-IN').locale).toBe('hi-IN')
      expect(resolve('mr-IN').language).toBe('mr')
      expect(resolve('auto', 'मेरा emergency request status बताओ।')).toMatchObject({ language: 'hi', locale: 'hi-IN', detected: true })
      expect(resolve('auto', 'mera emergency request status batao')).toMatchObject({ language: 'hi', detected: true })
      expect(resolve('auto', 'माझी रुग्णालयातील विनंती दाखवा आणि रक्तपेढी सध्या किती आहे')).toMatchObject({ language: 'mr', detected: true })
      expect(resolve('auto', 'Show my pending donation offers.').language).toBe('en')
      expect(resolve('auto', '', 'mr')).toMatchObject({ language: 'mr', detected: false })
    }
  })

  it('rejects unsupported languages and empty/over-long transcripts', () => {
    for (const resolve of [resolveVoiceLanguage, resolveMobileVoiceLanguage]) {
      expect(() => resolve('fr')).toThrowError(/not supported/)
      try {
        resolve('fr')
      } catch (error) {
        expect((error as { code?: string }).code).toBe('UNSUPPORTED_LANGUAGE')
      }
    }
    for (const value of ['', '   ', '\n', null, undefined]) {
      try {
        validateTranscript(value as string | null | undefined)
        throw new Error('expected validation to fail')
      } catch (error) {
        expect((error as VoiceCoreError).code).toBe('EMPTY_TRANSCRIPTION')
      }
    }
    expect(validateTranscript('  मेरा emergency request status बताओ।  ')).toBe('मेरा emergency request status बताओ।')
    expect(() => validateTranscript('a'.repeat(VOICE_LIMITS.maxTranscriptChars + 1))).toThrowError(/too long/i)
  })

  it('maps speech errors and permission states to clear messages', () => {
    expect(mapSpeechError('not-allowed').code).toBe('PERMISSION_DENIED')
    expect(mapSpeechError('service-not-allowed').code).toBe('PERMISSION_DENIED')
    expect(mapSpeechError('network').code).toBe('NETWORK')
    expect(mapSpeechError('timeout').code).toBe('TIMEOUT')
    expect(mapSpeechError('no-speech').code).toBe('NO_SPEECH')
    expect(mapSpeechError('nomatch').code).toBe('NO_SPEECH')
    expect(mapSpeechError('language-not-supported').code).toBe('UNSUPPORTED_LANGUAGE')
    expect(mapSpeechError('aborted').code).toBe('CANCELLED')
    expect(mapSpeechError('audio-capture').code).toBe('PROVIDER_ERROR')
    expect(permissionStateLabel('denied')).toContain('denied')
    expect(permissionStateLabel('granted')).toContain('granted')
    expect(permissionStateLabel('prompt')).toContain('tap the microphone')
    expect(permissionStateLabel('unavailable')).toContain('unavailable')
    expect(permissionStateShort('prompt')).toBe('not requested')
    expect(canStartListeningFromPermission('denied')).toBe(false)
    expect(canStartListeningFromPermission('unavailable')).toBe(false)
    expect(canStartListeningFromPermission('granted')).toBe(true)
    expect(toVoiceError(new Error('broken')).code).toBe('PROVIDER_ERROR')
  })

  it('bounds long replies, clamps speed and splits speech into safe chunks', () => {
    const long = splitReplyForSpeech('A'.repeat(VOICE_LIMITS.speechChunkChars + 10) + '. Second sentence.')
    expect(long.chunks.length).toBeGreaterThan(1)
    expect(long.chunks.every(chunk => chunk.length <= VOICE_LIMITS.speechChunkChars)).toBe(true)
    expect(long.truncated).toBe(false)
    const tooLong = splitReplyForSpeech('Sentence text. '.repeat(400))
    expect(tooLong.truncated).toBe(true)
    expect(tooLong.spokenChars).toBeLessThanOrEqual(VOICE_LIMITS.maxSpeechChars)
    expect(() => splitReplyForSpeech('   ')).toThrowError(/no reply text/i)
    expect(normalizeSpeechSpeed(undefined)).toBe(1)
    expect(normalizeSpeechSpeed(0.1)).toBe(0.5)
    expect(normalizeSpeechSpeed(9)).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// Web STT (mock browser recognition)
// ---------------------------------------------------------------------------

describe('web speech recognition provider with deterministic mocks', () => {
  it('reports STT NOT_CONFIGURED when the browser has no speech recognition', () => {
    const provider = new WebSpeechRecognitionProvider({})
    expect(provider.getStatus()).toMatchObject({ type: 'stt', status: 'NOT_CONFIGURED', configured: false, provider: 'none' })
    const callbacks = sttCallbacks()
    const handle = provider.start({
      language: 'en',
      locale: 'en-IN',
      onInterim: callbacks.interim,
      onFinal: callbacks.final,
      onError: callbacks.error,
      onEnd: callbacks.end,
    })
    expect(callbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_CONFIGURED' }))
    expect(callbacks.end).toHaveBeenCalledTimes(1)
    expect(() => handle.stop()).not.toThrow()
    expect(() => handle.cancel()).not.toThrow()
  })

  it('handles microphone permission denied, granted and stream cleanup', async () => {
    const denied = makeWebStt({ granted: false, permissionState: 'denied' })
    expect(denied.provider.getStatus()).toMatchObject({ status: 'CONFIGURED', configured: true })
    const deniedResult = await denied.provider.requestPermission()
    expect(deniedResult).toMatchObject({ granted: false, state: 'denied' })
    expect(deniedResult.message).toContain('denied')
    expect(FakeRecognition.instances).toHaveLength(0)

    const granted = makeWebStt({ permissionState: 'granted' })
    const grantedResult = await granted.provider.requestPermission()
    expect(grantedResult).toMatchObject({ granted: true, state: 'granted' })
    expect(granted.stopTrack).toHaveBeenCalledTimes(2)
    expect(FakeRecognition.instances).toHaveLength(0) // permission does not start recognition automatically
    expect(await granted.provider.getPermissionState()).toBe('granted')

    const noMedia = new WebSpeechRecognitionProvider({ SpeechRecognitionCtor: FakeRecognition as unknown as WebSpeechRecognitionCtor })
    expect(await noMedia.getPermissionState()).toBe('unavailable')
    const noMediaResult = await noMedia.requestPermission()
    expect(noMediaResult).toMatchObject({ granted: false, state: 'unavailable' })
    expect(noMediaResult.message).toContain('HTTPS')
  })

  it('transcribes English, Hindi, Marathi and mixed Hindi-English text and validates empty results', () => {
    const cases: Array<{ language: 'en' | 'hi' | 'mr' | 'auto'; locale: string; transcript: string }> = [
      { language: 'en', locale: 'en-IN', transcript: 'Show my pending donation offers.' },
      { language: 'hi', locale: 'hi-IN', transcript: 'मेरा emergency request status बताओ।' },
      { language: 'mr', locale: 'mr-IN', transcript: 'माझ्या रुग्णालयातील विनंत्या दाखवा' },
      { language: 'auto', locale: 'en-IN', transcript: 'Show my SOS requests' },
    ]
    for (const item of cases) {
      const { provider } = makeWebStt()
      const callbacks = sttCallbacks()
      const handle = provider.start({
        language: item.language,
        locale: item.locale,
        onInterim: callbacks.interim,
        onFinal: callbacks.final,
        onError: callbacks.error,
        onEnd: callbacks.end,
      })
      const recognition = FakeRecognition.instances[0]!
      expect(recognition.startCalls).toBe(1)
      expect(recognition.lang).toBe(item.locale)
      expect(recognition.continuous).toBe(true)
      expect(recognition.interimResults).toBe(true)
      recognition.emitInterim(item.transcript.slice(0, 8))
      expect(callbacks.interim).toHaveBeenCalled()
      recognition.emitFinal(item.transcript)
      handle.stop()
      expect(recognition.stopCalls).toBe(1)
      expect(callbacks.final).toHaveBeenCalledWith(item.transcript)
      expect(callbacks.final).toHaveBeenCalledTimes(1) // no duplicated final text
      expect(callbacks.error).not.toHaveBeenCalled()
      expect(callbacks.end).toHaveBeenCalledTimes(1)
    }

    const empty = makeWebStt()
    const emptyCallbacks = sttCallbacks()
    empty.provider.start({
      language: 'en',
      locale: 'en-IN',
      onInterim: emptyCallbacks.interim,
      onFinal: emptyCallbacks.final,
      onError: emptyCallbacks.error,
      onEnd: emptyCallbacks.end,
    })
    FakeRecognition.instances[0]!.emitEnd()
    expect(emptyCallbacks.final).not.toHaveBeenCalled()
    expect(emptyCallbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'EMPTY_TRANSCRIPTION' }))
    expect(emptyCallbacks.end).toHaveBeenCalledTimes(1)
  })

  it('handles network errors, unsupported languages and recording cancellation', () => {
    const network = makeWebStt()
    const networkCallbacks = sttCallbacks()
    network.provider.start({
      language: 'en',
      locale: 'en-IN',
      onInterim: networkCallbacks.interim,
      onFinal: networkCallbacks.final,
      onError: networkCallbacks.error,
      onEnd: networkCallbacks.end,
    })
    const recognition = FakeRecognition.instances[0]!
    recognition.emitError('network')
    recognition.emitEnd()
    expect(networkCallbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'NETWORK' }))
    expect(networkCallbacks.final).not.toHaveBeenCalled()
    expect(networkCallbacks.end).toHaveBeenCalledTimes(1)

    const unsupported = makeWebStt()
    const unsupportedCallbacks = sttCallbacks()
    unsupported.provider.start({
      language: 'fr' as never,
      locale: 'fr-FR',
      onInterim: unsupportedCallbacks.interim,
      onFinal: unsupportedCallbacks.final,
      onError: unsupportedCallbacks.error,
      onEnd: unsupportedCallbacks.end,
    })
    expect(unsupportedCallbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'UNSUPPORTED_LANGUAGE' }))
    expect(unsupportedCallbacks.end).toHaveBeenCalledTimes(1)
    expect(FakeRecognition.instances).toHaveLength(0)

    const cancelled = makeWebStt()
    const cancelCallbacks = sttCallbacks()
    const handle = cancelled.provider.start({
      language: 'en',
      locale: 'en-IN',
      onInterim: cancelCallbacks.interim,
      onFinal: cancelCallbacks.final,
      onError: cancelCallbacks.error,
      onEnd: cancelCallbacks.end,
    })
    FakeRecognition.instances[0]!.emitInterim('partial words')
    handle.cancel()
    expect(FakeRecognition.instances[0]!.abortCalls).toBe(1)
    expect(cancelCallbacks.final).not.toHaveBeenCalled()
    expect(cancelCallbacks.error).not.toHaveBeenCalled()
    expect(cancelCallbacks.end).toHaveBeenCalledTimes(1)
    // Late browser events after cancel are ignored.
    FakeRecognition.instances[0]!.emitFinal('late text')
    FakeRecognition.instances[0]!.emitEnd()
    expect(cancelCallbacks.final).not.toHaveBeenCalled()
    expect(cancelCallbacks.end).toHaveBeenCalledTimes(1)
  })

  it('tracks browser permission changes when supported', async () => {
    const listener: { current: (() => void) | null } = { current: null }
    const status = {
      state: 'prompt',
      addEventListener: vi.fn((_type: string, handler: () => void) => {
        listener.current = handler
      }),
      removeEventListener: vi.fn(),
    }
    const env = { permissions: { query: vi.fn().mockResolvedValue(status) }, getUserMedia: vi.fn() }
    expect(await readMicrophonePermission(env as never)).toBe('prompt')
    const seen: string[] = []
    const unsubscribe = subscribeMicrophonePermission(env as never, state => seen.push(state))
    await Promise.resolve()
    await Promise.resolve()
    expect(seen).toEqual(['prompt'])
    status.state = 'granted'
    listener.current?.()
    expect(seen).toEqual(['prompt', 'granted'])
    unsubscribe()
    expect(status.removeEventListener).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Web TTS (mock browser speech synthesis)
// ---------------------------------------------------------------------------

describe('web speech synthesis provider with deterministic mocks', () => {
  it('reports TTS NOT_CONFIGURED and never fabricates audio', () => {
    const provider = new WebSpeechSynthesisProvider({})
    expect(provider.getStatus()).toMatchObject({ type: 'tts', status: 'NOT_CONFIGURED', configured: false, provider: 'none' })
    const onError = vi.fn()
    const handle = provider.speak({ text: 'Reply', language: 'en', onError })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_CONFIGURED' }))
    expect(() => handle.pause()).not.toThrow()
    expect(() => handle.stop()).not.toThrow()
  })

  it('speaks replies with play, pause, resume, stop and no overlapping sessions', () => {
    const synth = makeFakeSynth([{ lang: 'en-IN', name: 'English', default: true }])
    const provider = new WebSpeechSynthesisProvider({ speechSynthesis: synth, UtteranceCtor: FakeUtterance as unknown as WebSpeechUtteranceCtor })
    expect(provider.getStatus()).toMatchObject({ status: 'CONFIGURED', configured: true })
    const onStart = vi.fn()
    const onPause = vi.fn()
    const onResume = vi.fn()
    const onEnd = vi.fn()
    const onError = vi.fn()
    const handle = provider.speak({ text: 'Hello from PULSE AI.', language: 'en', speed: 1.5, onStart, onPause, onResume, onEnd, onError })
    expect(synth.spoken).toEqual(['Hello from PULSE AI.'])
    const utterance = synth.utterances[0]!
    expect(utterance).toMatchObject({ lang: 'en-IN', rate: 1.5 })
    utterance.onstart?.()
    expect(onStart).toHaveBeenCalledTimes(1)
    handle.pause()
    expect(synth.pauseCalls).toBe(1)
    expect(handle.isPaused()).toBe(true)
    expect(onPause).toHaveBeenCalledTimes(1)
    handle.resume()
    expect(synth.resumeCalls).toBe(1)
    expect(handle.isPaused()).toBe(false)
    expect(onResume).toHaveBeenCalledTimes(1)
    handle.pause()
    handle.stop()
    expect(synth.cancelCalls).toBe(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
    utterance.onend?.()
    utterance.onerror?.()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()

    // Starting a new reply cancels the previous session (no overlap).
    const secondEnd = vi.fn()
    provider.speak({ text: 'First reply.', language: 'en', onEnd: secondEnd })
    const secondUtterance = synth.utterances.at(-1)!
    provider.speak({ text: 'Second reply.', language: 'en' })
    expect(secondEnd).toHaveBeenCalledTimes(1)
    expect(synth.cancelCalls).toBe(2)
    secondUtterance.onstart?.()
    expect(synth.spoken.slice(-2)).toEqual(['First reply.', 'Second reply.'])
  })

  it('reports playback failure, truncates long replies and uses Hindi/Marathi voices or an honest fallback', () => {
    const failureSynth = makeFakeSynth()
    const failureProvider = new WebSpeechSynthesisProvider({
      speechSynthesis: failureSynth,
      UtteranceCtor: FakeUtterance as unknown as WebSpeechUtteranceCtor,
    })
    const onError = vi.fn()
    const onEnd = vi.fn()
    failureProvider.speak({ text: 'Reply.', language: 'en', onError, onEnd })
    failureSynth.utterances[0]!.onerror?.()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'PLAYBACK_FAILED' }))
    expect(onEnd).toHaveBeenCalledTimes(1)

    const voicesSynth = makeFakeSynth([{ lang: 'en-IN', name: 'English' }])
    const voicesProvider = new WebSpeechSynthesisProvider({
      speechSynthesis: voicesSynth,
      UtteranceCtor: FakeUtterance as unknown as WebSpeechUtteranceCtor,
    })
    const unavailable = vi.fn()
    voicesProvider.speak({ text: 'हिन्दी उत्तर', language: 'hi', onError: unavailable })
    expect(unavailable).toHaveBeenCalledWith(expect.objectContaining({ code: 'VOICE_UNAVAILABLE' }))
    expect(voicesSynth.spoken).toEqual([])

    const multilangSynth = makeFakeSynth([
      { lang: 'en-IN', name: 'English' },
      { lang: 'hi-IN', name: 'Hindi' },
      { lang: 'mr-IN', name: 'Marathi' },
    ])
    const multilangProvider = new WebSpeechSynthesisProvider({
      speechSynthesis: multilangSynth,
      UtteranceCtor: FakeUtterance as unknown as WebSpeechUtteranceCtor,
    })
    multilangProvider.speak({ text: 'मराठी उत्तर.', language: 'mr', speed: 9 })
    expect(multilangSynth.utterances[0]).toMatchObject({ lang: 'mr-IN', rate: 2, voice: expect.objectContaining({ lang: 'mr-IN' }) })

    const longText = 'Sentence for speech. '.repeat(400)
    const onTruncated = vi.fn()
    multilangProvider.speak({ text: longText, language: 'en', onTruncated })
    expect(onTruncated).toHaveBeenCalled()
    expect(multilangSynth.spoken.length).toBeGreaterThan(0)
    const spokenChunks = [...multilangSynth.spoken]
    expect(spokenChunks.every(chunk => chunk.length <= VOICE_LIMITS.speechChunkChars)).toBe(true)

    // Unsupported language and empty reply are refused safely.
    const errors = vi.fn()
    const countBefore = multilangSynth.spoken.length
    multilangProvider.speak({ text: 'Reply', language: 'fr' as never, onError: errors })
    multilangProvider.speak({ text: '   ', language: 'en', onError: errors })
    expect(errors).toHaveBeenCalledWith(expect.objectContaining({ code: 'UNSUPPORTED_LANGUAGE' }))
    expect(errors).toHaveBeenCalledWith(expect.objectContaining({ code: 'EMPTY_TRANSCRIPTION' }))
    expect(multilangSynth.spoken.length).toBe(countBefore)
  })
})

// ---------------------------------------------------------------------------
// Mobile adapters (mock expo-speech / expo-speech-recognition engines)
// ---------------------------------------------------------------------------

describe('native speech adapters with deterministic mocks', () => {
  it('reports mobile STT/TTS NOT_CONFIGURED when the native modules are unavailable', async () => {
    const stt = new NativeSpeechToTextProvider(() => null)
    expect(stt.getStatus()).toMatchObject({ type: 'stt', status: 'NOT_CONFIGURED', configured: false, provider: 'none' })
    expect(await stt.getPermissionState()).toBe('unavailable')
    expect(await stt.requestPermission()).toMatchObject({ granted: false, state: 'unavailable' })
    const callbacks = sttCallbacks()
    stt.start({ language: 'en', locale: 'en-IN', onInterim: callbacks.interim, onFinal: callbacks.final, onError: callbacks.error, onEnd: callbacks.end })
    expect(callbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_CONFIGURED' }))
    expect(callbacks.end).toHaveBeenCalledTimes(1)

    const tts = new NativeSpeechSynthesisProvider(() => null)
    expect(tts.getStatus()).toMatchObject({ type: 'tts', status: 'NOT_CONFIGURED', configured: false, provider: 'none' })
    const onError = vi.fn()
    tts.speak({ text: 'Reply', language: 'en', onError })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_CONFIGURED' }))
  })

  it('requests microphone permission and never starts recognition automatically', async () => {
    const mock = makeMockNativeStt({ granted: false, canAskAgain: false })
    const provider = new NativeSpeechToTextProvider(() => mock.engine)
    expect(provider.getStatus()).toMatchObject({ status: 'CONFIGURED', configured: true, provider: 'expo-speech-recognition' })
    expect(await provider.getPermissionState()).toBe('denied')
    const result = await provider.requestPermission()
    expect(result).toMatchObject({ granted: false, state: 'denied' })
    expect(result.message).toContain('device settings')
    expect(mock.start).not.toHaveBeenCalled()

    const allowed = makeMockNativeStt({ granted: true })
    const allowedProvider = new NativeSpeechToTextProvider(() => allowed.engine)
    expect(await allowedProvider.requestPermission()).toMatchObject({ granted: true, state: 'granted' })
    expect(allowed.start).not.toHaveBeenCalled()
  })

  it('transcribes Hindi, Marathi, English and mixed input without persisting audio', () => {
    const cases: Array<{ language: 'en' | 'hi' | 'mr' | 'auto'; locale: string; transcript: string }> = [
      { language: 'en', locale: 'en-IN', transcript: 'Show my pending donation offers.' },
      { language: 'hi', locale: 'hi-IN', transcript: 'मेरा emergency request status बताओ।' },
      { language: 'mr', locale: 'mr-IN', transcript: 'माझ्या रुग्णालयातील विनंत्या दाखवा' },
      { language: 'auto', locale: 'hi-IN', transcript: 'mera emergency request status batao' },
    ]
    for (const item of cases) {
      const mock = makeMockNativeStt()
      const provider = new NativeSpeechToTextProvider(() => mock.engine)
      const callbacks = sttCallbacks()
      provider.start({
        language: item.language,
        locale: item.locale,
        onInterim: callbacks.interim,
        onFinal: callbacks.final,
        onError: callbacks.error,
        onEnd: callbacks.end,
      })
      expect(mock.start).toHaveBeenCalledTimes(1)
      const options = mock.start.mock.calls[0]![0] as Record<string, unknown>
      expect(options).toMatchObject({ lang: item.locale, interimResults: true, continuous: true, maxAlternatives: 1 })
      expect('recordingOptions' in options).toBe(false) // no temporary audio file is requested
      mock.emitResult(item.transcript.slice(0, 6), false)
      expect(callbacks.interim).toHaveBeenCalled()
      mock.emitResult(item.transcript, true)
      mock.stop()
      expect(mock.stop).toHaveBeenCalledTimes(1)
      mock.emitEnd()
      expect(callbacks.final).toHaveBeenCalledWith(item.transcript)
      expect(callbacks.final).toHaveBeenCalledTimes(1)
      expect(callbacks.error).not.toHaveBeenCalled()
      expect(callbacks.end).toHaveBeenCalledTimes(1)
      expect(mock.listeners.result.size + mock.listeners.error.size + mock.listeners.end.size + mock.listeners.nomatch.size).toBe(0)
    }
  })

  it('handles empty, network, unsupported-language and cancellation paths on mobile', () => {
    const empty = makeMockNativeStt()
    const emptyProvider = new NativeSpeechToTextProvider(() => empty.engine)
    const emptyCallbacks = sttCallbacks()
    emptyProvider.start({ language: 'en', locale: 'en-IN', onInterim: emptyCallbacks.interim, onFinal: emptyCallbacks.final, onError: emptyCallbacks.error, onEnd: emptyCallbacks.end })
    empty.emitEnd()
    expect(emptyCallbacks.final).not.toHaveBeenCalled()
    expect(emptyCallbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'EMPTY_TRANSCRIPTION' }))
    expect(emptyCallbacks.end).toHaveBeenCalledTimes(1)

    const network = makeMockNativeStt()
    const networkProvider = new NativeSpeechToTextProvider(() => network.engine)
    const networkCallbacks = sttCallbacks()
    networkProvider.start({ language: 'en', locale: 'en-IN', onInterim: networkCallbacks.interim, onFinal: networkCallbacks.final, onError: networkCallbacks.error, onEnd: networkCallbacks.end })
    network.emitError('network')
    network.emitEnd()
    expect(networkCallbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'NETWORK' }))
    expect(networkCallbacks.final).not.toHaveBeenCalled()

    const unsupported = makeMockNativeStt()
    const unsupportedProvider = new NativeSpeechToTextProvider(() => unsupported.engine)
    const unsupportedCallbacks = sttCallbacks()
    unsupportedProvider.start({ language: 'fr' as never, locale: 'fr-FR', onInterim: unsupportedCallbacks.interim, onFinal: unsupportedCallbacks.final, onError: unsupportedCallbacks.error, onEnd: unsupportedCallbacks.end })
    expect(unsupportedCallbacks.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'UNSUPPORTED_LANGUAGE' }))
    expect(unsupported.start).not.toHaveBeenCalled()

    const cancelled = makeMockNativeStt()
    const cancelledProvider = new NativeSpeechToTextProvider(() => cancelled.engine)
    const cancelCallbacks = sttCallbacks()
    const handle = cancelledProvider.start({ language: 'en', locale: 'en-IN', onInterim: cancelCallbacks.interim, onFinal: cancelCallbacks.final, onError: cancelCallbacks.error, onEnd: cancelCallbacks.end })
    cancelled.emitResult('partial words', false)
    handle.cancel()
    expect(cancelled.abort).toHaveBeenCalledTimes(1)
    expect(cancelled.stop).toHaveBeenCalledTimes(1)
    expect(cancelCallbacks.final).not.toHaveBeenCalled()
    expect(cancelCallbacks.error).not.toHaveBeenCalled()
    expect(cancelCallbacks.end).toHaveBeenCalledTimes(1)
    cancelled.emitResult('late text', true)
    cancelled.emitEnd()
    expect(cancelCallbacks.final).not.toHaveBeenCalled()
    expect(cancelCallbacks.end).toHaveBeenCalledTimes(1)
    expect(cancelled.listeners.result.size + cancelled.listeners.error.size + cancelled.listeners.end.size + cancelled.listeners.nomatch.size).toBe(0)
  })

  it('speaks on mobile with pause, resume, stop, honest voice fallback and cancellation', async () => {
    const mock = makeMockNativeTts()
    const provider = new NativeSpeechSynthesisProvider(() => mock.engine)
    expect(provider.getStatus()).toMatchObject({ status: 'CONFIGURED', configured: true, provider: 'expo-speech' })
    const onStart = vi.fn()
    const onPause = vi.fn()
    const onResume = vi.fn()
    const onEnd = vi.fn()
    const onError = vi.fn()
    const handle = provider.speak({ text: 'Hello from PULSE AI.', language: 'en', speed: 1.25, onStart, onPause, onResume, onEnd, onError })
    await Promise.resolve()
    await Promise.resolve()
    expect(mock.spoken).toHaveLength(1)
    const first = mock.spoken[0]!
    expect(first.text).toBe('Hello from PULSE AI.')
    expect(first.options).toMatchObject({ language: 'en-IN', rate: 1.25, voice: 'en-1' })
    first.options.onStart?.()
    expect(onStart).toHaveBeenCalledTimes(1)
    handle.pause()
    expect(mock.pause).toHaveBeenCalledTimes(1)
    expect(handle.isPaused()).toBe(true)
    expect(onPause).toHaveBeenCalledTimes(1)
    handle.resume()
    expect(mock.resume).toHaveBeenCalledTimes(1)
    expect(handle.isPaused()).toBe(false)
    expect(onResume).toHaveBeenCalledTimes(1)
    handle.stop()
    expect(mock.stop).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
    first.options.onDone?.()
    first.options.onError?.(new Error('late error'))
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()

    // Starting a new reply stops the old one (no overlapping speech).
    const secondEnd = vi.fn()
    provider.speak({ text: 'First.', language: 'en', onEnd: secondEnd })
    await Promise.resolve()
    await Promise.resolve()
    provider.speak({ text: 'Second.', language: 'hi' })
    await Promise.resolve()
    await Promise.resolve()
    expect(secondEnd).toHaveBeenCalledTimes(1)
    expect(mock.stop).toHaveBeenCalledTimes(2)
    expect(mock.spoken.at(-1)).toMatchObject({ text: 'Second.', options: expect.objectContaining({ language: 'hi-IN', voice: 'hi-1' }) })

    // Honest fallback when the selected language has no installed voice.
    const englishOnly = makeMockNativeTts([{ identifier: 'en-1', language: 'en-IN', name: 'English' }])
    const englishProvider = new NativeSpeechSynthesisProvider(() => englishOnly.engine)
    const unavailable = vi.fn()
    englishProvider.speak({ text: 'मराठी उत्तर.', language: 'mr', onError: unavailable })
    await Promise.resolve()
    await Promise.resolve()
    expect(unavailable).toHaveBeenCalledWith(expect.objectContaining({ code: 'VOICE_UNAVAILABLE' }))
    expect(englishOnly.spoken).toHaveLength(0)

    // Playback failure from the device engine.
    const failing = makeMockNativeTts()
    failing.engine.speak = (_text, options) => {
      options.onError?.(new Error('tts failed'))
    }
    const failingProvider = new NativeSpeechSynthesisProvider(() => failing.engine)
    const failError = vi.fn()
    const failEnd = vi.fn()
    failingProvider.speak({ text: 'Reply.', language: 'en', onError: failError, onEnd: failEnd })
    await Promise.resolve()
    await Promise.resolve()
    expect(failError).toHaveBeenCalledWith(expect.objectContaining({ code: 'PLAYBACK_FAILED' }))
    expect(failEnd).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Session state machine, timers, lifecycle (no background recording)
// ---------------------------------------------------------------------------

describe('voice session, timing and lifecycle controls', () => {
  it('prevents overlapping recording and playback and clears state on cancel', () => {
    for (const Manager of [VoiceSessionManager, MobileVoiceSessionManager]) {
      const manager = new Manager(VOICE_LIMITS.maxRecordingMs)
      const snapshots: string[] = []
      const unsubscribe = manager.subscribe(snapshot => snapshots.push(snapshot.phase))
      expect(manager.getSnapshot()).toEqual({ phase: 'idle', elapsedMs: 0, maxMs: VOICE_LIMITS.maxRecordingMs })
      manager.beginListening()
      expect(manager.getSnapshot().phase).toBe('listening')
      expect(() => manager.beginListening()).toThrowError(/already active/)
      expect(() => manager.beginSpeaking()).toThrowError(/cancel the current recording/i)
      expect(manager.tick(1500)).toEqual({ elapsedMs: 1500, expired: false })
      expect(manager.tick(VOICE_LIMITS.maxRecordingMs)).toEqual({ elapsedMs: VOICE_LIMITS.maxRecordingMs, expired: true })
      manager.endListening(true)
      expect(manager.getSnapshot().phase).toBe('review')
      expect(() => manager.beginListening()).toThrowError(/current transcription/)
      manager.completeReview()
      expect(manager.getSnapshot().phase).toBe('idle')
      manager.beginSpeaking()
      expect(manager.getSnapshot().phase).toBe('speaking')
      expect(() => manager.beginSpeaking()).toThrowError(/already being read aloud/)
      expect(() => manager.beginListening()).toThrowError(/Stop the spoken reply/)
      manager.pauseSpeaking()
      expect(manager.getSnapshot().phase).toBe('paused')
      manager.resumeSpeaking()
      expect(manager.getSnapshot().phase).toBe('speaking')
      manager.endSpeaking()
      expect(manager.getSnapshot().phase).toBe('idle')
      manager.beginListening()
      expect(manager.cancel()).toBe(true)
      expect(manager.getSnapshot()).toEqual({ phase: 'idle', elapsedMs: 0, maxMs: VOICE_LIMITS.maxRecordingMs })
      expect(manager.cancel()).toBe(false)
      expect(snapshots).toContain('listening')
      expect(snapshots).toContain('review')
      expect(snapshots).toContain('speaking')
      unsubscribe()
    }
  })

  it('stops recording and playback on hidden tabs/background without starting anything', () => {
    const guard = new VoiceLifecycleGuard()
    const cancelRecording = vi.fn()
    const stopPlayback = vi.fn()
    const unregisterRecording = guard.register(cancelRecording)
    guard.register(stopPlayback)
    expect(guard.size).toBe(2)
    expect(guard.interrupt()).toBe(2)
    expect(cancelRecording).toHaveBeenCalledTimes(1)
    expect(stopPlayback).toHaveBeenCalledTimes(1)
    unregisterRecording()
    expect(guard.interrupt()).toBe(1)
    expect(cancelRecording).toHaveBeenCalledTimes(1)
    guard.dispose()
    expect(guard.size).toBe(0)
    expect(guard.interrupt()).toBe(0)

    // A lifecycle interrupt never starts a microphone session by itself.
    const manager = new VoiceSessionManager()
    const started = vi.fn()
    guard.register(() => {
      const active = manager.cancel()
      if (active) started()
    })
    manager.beginListening()
    guard.interrupt()
    expect(manager.getSnapshot().phase).toBe('idle')
    expect(started).toHaveBeenCalledTimes(1)
  })

  it('auto-stops at the recording limit, clears timers and maps timeouts', async () => {
    vi.useFakeTimers()
    try {
      const onExpire = vi.fn()
      const clear = startMaxDurationTimer(onExpire, 30_000)
      vi.advanceTimersByTime(29_999)
      expect(onExpire).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(onExpire).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(10_000)
      expect(onExpire).toHaveBeenCalledTimes(1)
      clear()

      const cancelledExpire = vi.fn()
      const clearEarly = startMaxDurationTimer(cancelledExpire, 1000)
      clearEarly()
      vi.advanceTimersByTime(5000)
      expect(cancelledExpire).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }

    await expect(
      withVoiceTimeout(
        () =>
          new Promise(() => {
            // Never settles; the timeout must reject.
          }),
        15,
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' })
    await expect(
      withVoiceTimeout(async () => {
        throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      }, 50),
    ).rejects.toMatchObject({ code: 'CANCELLED' })
    await expect(
      withVoiceTimeout(async () => {
        throw new Error('offline')
      }, 50),
    ).rejects.toMatchObject({ code: 'NETWORK' })
  })
})
