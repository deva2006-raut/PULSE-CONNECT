// Provider-independent voice contracts for the PULSE AI web client.
// Milestone E: speech runs on the platform (Web Speech API) when available.
// PULSE servers receive only the recognized text, never audio.

export type VoiceLanguage = 'en' | 'hi' | 'mr'
export type VoiceLanguageChoice = 'auto' | VoiceLanguage

export type MicrophonePermissionState = 'granted' | 'denied' | 'prompt' | 'unknown' | 'unavailable'

export type VoicePhase = 'idle' | 'listening' | 'review' | 'speaking' | 'paused'

export type VoiceErrorCode =
  | 'NOT_CONFIGURED'
  | 'PERMISSION_DENIED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'NO_SPEECH'
  | 'EMPTY_TRANSCRIPTION'
  | 'MESSAGE_TOO_LONG'
  | 'UNSUPPORTED_LANGUAGE'
  | 'CANCELLED'
  | 'VOICE_UNAVAILABLE'
  | 'PLAYBACK_FAILED'
  | 'PROVIDER_ERROR'
  | 'BUSY'

export interface VoiceErrorInfo {
  code: VoiceErrorCode
  message: string
}

export type VoiceProviderState = 'CONFIGURED' | 'NOT_CONFIGURED'

export interface VoiceProviderStatus {
  type: 'stt' | 'tts'
  status: VoiceProviderState
  configured: boolean
  provider: string
  message: string
  languages: VoiceLanguage[]
}

export interface SpeechToTextStartOptions {
  language: VoiceLanguageChoice
  locale: string
  onInterim: (text: string) => void
  onFinal: (text: string) => void
  onError: (error: VoiceErrorInfo) => void
  onEnd: () => void
}

export interface SpeechToTextHandle {
  stop: () => void
  cancel: () => void
}

export interface SpeechToTextProvider {
  readonly id: string
  getStatus: () => VoiceProviderStatus
  start: (options: SpeechToTextStartOptions) => SpeechToTextHandle
}

export interface TextToSpeechSpeakOptions {
  text: string
  language: VoiceLanguage
  speed?: number
  onStart?: () => void
  onPause?: () => void
  onResume?: () => void
  onEnd?: () => void
  onError?: (error: VoiceErrorInfo) => void
  onTruncated?: (droppedChars: number) => void
}

export interface TextToSpeechHandle {
  pause: () => void
  resume: () => void
  stop: () => void
  isPaused: () => boolean
}

export interface TextToSpeechProvider {
  readonly id: string
  getStatus: () => VoiceProviderStatus
  speak: (options: TextToSpeechSpeakOptions) => TextToSpeechHandle
}

export interface VoicePermissionResult {
  granted: boolean
  state: MicrophonePermissionState
  message: string
}

/** STT providers with explicit microphone permission flow (web and native). */
export interface PlatformSpeechToTextProvider extends SpeechToTextProvider {
  requestPermission: () => Promise<VoicePermissionResult>
  getPermissionState: () => Promise<MicrophonePermissionState>
}

export interface VoiceSessionSnapshot {
  phase: VoicePhase
  elapsedMs: number
  maxMs: number
}

export type VoiceSessionListener = (snapshot: VoiceSessionSnapshot) => void

export interface AudioSessionManager {
  getSnapshot: () => VoiceSessionSnapshot
  subscribe: (listener: VoiceSessionListener) => () => void
  beginListening: () => void
  tick: (deltaMs: number) => { elapsedMs: number; expired: boolean }
  endListening: (review?: boolean) => void
  completeReview: () => void
  beginSpeaking: () => void
  pauseSpeaking: () => void
  resumeSpeaking: () => void
  endSpeaking: () => void
  cancel: () => boolean
}

export interface VoiceLanguageResolution {
  language: VoiceLanguage
  locale: string
  detected: boolean
}

export interface VoiceLanguageResolver {
  resolve: (choice: string, transcript?: string, fallback?: VoiceLanguage) => VoiceLanguageResolution
  localeFor: (language: VoiceLanguage) => string
}
