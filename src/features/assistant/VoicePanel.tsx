import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Mic, Pause, Play, RotateCcw, Send, Square, Volume2, X } from 'lucide-react'
import {
  elapsedLabel,
  normalizeLanguageChoice,
  permissionStateLabel,
  permissionStateShort,
  resolveVoiceLanguage,
  startMaxDurationTimer,
  toVoiceError,
  validateTranscript,
  VOICE_LANGUAGE_OPTIONS,
  VOICE_LIMITS,
  VoiceSessionManager,
} from './voice/voiceCore.ts'
import {
  readWebSpeechEnvironment,
  subscribeMicrophonePermission,
  WebSpeechRecognitionProvider,
  WebSpeechSynthesisProvider,
  type WebSpeechEnvironment,
} from './voice/webSpeech.ts'
import type {
  MicrophonePermissionState,
  SpeechToTextHandle,
  TextToSpeechHandle,
  VoiceErrorInfo,
  VoiceLanguage,
  VoiceLanguageChoice,
  VoicePhase,
} from './voice/types.ts'

export interface SpeakRequest {
  id: string
  content: string
  language: string
  nonce: number
}

export interface VoicePanelProps {
  language: VoiceLanguageChoice
  onLanguageChange: (language: VoiceLanguageChoice) => void
  disabled: boolean
  onTranscriptionSubmit: (text: string) => Promise<boolean>
  speakReply: boolean
  onSpeakReplyChange: (value: boolean) => void
  speakRequest: SpeakRequest | null
  privacyNotice?: string
  maxRecordingMs?: number
  maxTranscriptChars?: number
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5]

function playbackLanguage(value: string): VoiceLanguage {
  const normalized = normalizeLanguageChoice(value)
  return normalized === 'auto' ? 'en' : normalized
}

export default function VoicePanel({
  language,
  onLanguageChange,
  disabled,
  onTranscriptionSubmit,
  speakReply,
  onSpeakReplyChange,
  speakRequest,
  privacyNotice,
  maxRecordingMs = VOICE_LIMITS.maxRecordingMs,
  maxTranscriptChars = VOICE_LIMITS.maxTranscriptChars,
}: VoicePanelProps) {
  const envRef = useRef<WebSpeechEnvironment | null>(null)
  if (envRef.current === null) envRef.current = readWebSpeechEnvironment()
  const env = envRef.current

  const sttProvider = useMemo(() => new WebSpeechRecognitionProvider(env), [env])
  const ttsProvider = useMemo(() => new WebSpeechSynthesisProvider(env), [env])
  const sttStatus = useMemo(() => sttProvider.getStatus(), [sttProvider])
  const ttsStatus = useMemo(() => ttsProvider.getStatus(), [ttsProvider])

  const sessionRef = useRef<VoiceSessionManager | null>(null)
  if (sessionRef.current === null) sessionRef.current = new VoiceSessionManager(maxRecordingMs)

  const [phase, setPhase] = useState<VoicePhase>('idle')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [interim, setInterim] = useState('')
  const [transcript, setTranscript] = useState('')
  const [error, setError] = useState<VoiceErrorInfo | null>(null)
  const [notice, setNotice] = useState('')
  const [permission, setPermission] = useState<MicrophonePermissionState>('unknown')
  const [speed, setSpeed] = useState(1)
  const [lastReply, setLastReply] = useState<{ id: string; content: string; language: VoiceLanguage } | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleRef = useRef<SpeechToTextHandle | null>(null)
  const playbackRef = useRef<TextToSpeechHandle | null>(null)
  const intervalRef = useRef<number | null>(null)
  const maxTimerRef = useRef<(() => void) | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    const manager = sessionRef.current!
    return manager.subscribe(snapshot => {
      setPhase(snapshot.phase)
      setElapsedMs(snapshot.elapsedMs)
    })
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const clearTimers = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    if (maxTimerRef.current) {
      maxTimerRef.current()
      maxTimerRef.current = null
    }
  }, [])

  const endSpeakingIfNeeded = useCallback(() => {
    const manager = sessionRef.current!
    const current = manager.getSnapshot().phase
    if (current === 'speaking' || current === 'paused') manager.endSpeaking()
  }, [])

  const stopPlayback = useCallback(
    (notify: boolean) => {
      const handle = playbackRef.current
      playbackRef.current = null
      if (handle) handle.stop()
      if (notify) endSpeakingIfNeeded()
    },
    [endSpeakingIfNeeded],
  )

  const cancelListening = useCallback(
    (message?: string) => {
      const handle = handleRef.current
      handleRef.current = null
      clearTimers()
      if (handle) handle.cancel()
      const manager = sessionRef.current!
      if (manager.getSnapshot().phase === 'listening') manager.endListening(false)
      setInterim('')
      if (message) setNotice(message)
    },
    [clearTimers],
  )

  useEffect(() => {
    let active = true
    void sttProvider
      .getPermissionState()
      .then(state => {
        if (active) setPermission(state)
      })
      .catch(() => {
        if (active) setPermission('unknown')
      })
    const unsubscribe = subscribeMicrophonePermission(env, state => {
      if (active) setPermission(state)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [env, sttProvider])

  const startListening = useCallback(async () => {
    if (disabled || submitting) return
    const manager = sessionRef.current!
    if (manager.getSnapshot().phase === 'listening' || manager.getSnapshot().phase === 'review') return
    setError(null)
    setNotice('')
    setInterim('')
    setTranscript('')
    if (!sttStatus.configured) {
      setError({ code: 'NOT_CONFIGURED', message: sttStatus.message })
      return
    }
    stopPlayback(false)
    const permissionResult = await sttProvider.requestPermission()
    if (!mountedRef.current) return
    setPermission(permissionResult.state)
    if (!permissionResult.granted) {
      setError({ code: permissionResult.state === 'denied' ? 'PERMISSION_DENIED' : 'NOT_CONFIGURED', message: permissionResult.message })
      return
    }
    let locale: string
    try {
      locale = resolveVoiceLanguage(language, undefined, playbackLanguage(env.language ?? 'en-IN')).locale
    } catch (caught) {
      setError(toVoiceError(caught))
      return
    }
    try {
      manager.beginListening()
    } catch (caught) {
      setError(toVoiceError(caught))
      return
    }
    const stopByLimit = () => {
      if (!mountedRef.current) return
      const handle = handleRef.current
      if (handle) handle.stop()
      else if (manager.getSnapshot().phase === 'listening') manager.endListening(false)
    }
    if (typeof window !== 'undefined') {
      intervalRef.current = window.setInterval(() => {
        const tick = manager.tick(100)
        if (tick.expired) {
          setNotice(`Recording stopped at the ${Math.round(maxRecordingMs / 1000)} second limit.`)
          stopByLimit()
        }
      }, 100)
      maxTimerRef.current = startMaxDurationTimer(stopByLimit, maxRecordingMs)
    }
    const handle = sttProvider.start({
      language,
      locale,
      onInterim: text => {
        if (!mountedRef.current) return
        if (manager.getSnapshot().phase === 'listening') setInterim(text)
      },
      onFinal: text => {
        clearTimers()
        setInterim('')
        try {
          const valid = validateTranscript(text)
          if (!mountedRef.current) return
          setTranscript(valid)
          if (manager.getSnapshot().phase === 'listening') manager.endListening(true)
        } catch (caught) {
          if (!mountedRef.current) return
          setError(toVoiceError(caught))
          if (manager.getSnapshot().phase === 'listening') manager.endListening(false)
        }
      },
      onError: info => {
        clearTimers()
        if (!mountedRef.current) return
        setError(info)
        if (info.code === 'PERMISSION_DENIED') setPermission('denied')
        if (manager.getSnapshot().phase === 'listening') manager.endListening(false)
      },
      onEnd: () => {
        clearTimers()
        handleRef.current = null
        if (manager.getSnapshot().phase === 'listening') manager.endListening(false)
      },
    })
    handleRef.current = handle
  }, [
    disabled,
    submitting,
    sttStatus,
    stopPlayback,
    sttProvider,
    language,
    env.language,
    maxRecordingMs,
    clearTimers,
  ])

  const stopListening = useCallback(() => {
    const handle = handleRef.current
    if (handle) {
      handle.stop()
    } else {
      cancelListening()
    }
  }, [cancelListening])

  const playReply = useCallback(
    (reply: { id: string; content: string; language: VoiceLanguage }) => {
      setError(null)
      setNotice('')
      const manager = sessionRef.current!
      if (manager.getSnapshot().phase === 'listening') cancelListening()
      if (manager.getSnapshot().phase === 'review') manager.completeReview()
      stopPlayback(false)
      setLastReply(reply)
      if (!ttsStatus.configured) {
        setNotice(ttsStatus.message)
        return
      }
      try {
        manager.beginSpeaking()
      } catch (caught) {
        setNotice(toVoiceError(caught).message)
        return
      }
      let endedEarly = false
      let handle: TextToSpeechHandle | null = null
      const settleEarly = () => {
        endedEarly = true
      }
      handle = ttsProvider.speak({
        text: reply.content,
        language: reply.language,
        speed,
        onEnd: () => {
          if (playbackRef.current === handle) {
            playbackRef.current = null
            endSpeakingIfNeeded()
          } else if (playbackRef.current === null) {
            settleEarly()
            endSpeakingIfNeeded()
          }
        },
        onError: info => {
          if (!mountedRef.current) return
          setNotice(info.message)
          if (playbackRef.current === handle || playbackRef.current === null) {
            playbackRef.current = null
            settleEarly()
            endSpeakingIfNeeded()
          }
        },
        onTruncated: dropped => {
          if (mountedRef.current) {
            setNotice(`The reply is long. Spoken audio stops after ${VOICE_LIMITS.maxSpeechChars} characters; ${dropped} characters stay on screen.`)
          }
        },
      })
      if (endedEarly) {
        playbackRef.current = null
        endSpeakingIfNeeded()
      } else {
        playbackRef.current = handle
      }
    },
    [cancelListening, endSpeakingIfNeeded, speed, stopPlayback, ttsProvider, ttsStatus],
  )

  const speakRequestRef = useRef(playReply)
  speakRequestRef.current = playReply
  useEffect(() => {
    if (!speakRequest) return
    let replyLanguage: VoiceLanguage
    try {
      replyLanguage = playbackLanguage(speakRequest.language)
    } catch {
      replyLanguage = 'en'
    }
    speakRequestRef.current({ id: speakRequest.id, content: speakRequest.content, language: replyLanguage })
    // Run only when a new playback request arrives (nonce changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speakRequest])

  const interruptAll = useCallback(() => {
    const manager = sessionRef.current!
    const hadListening = manager.getSnapshot().phase === 'listening'
    const hadPlayback = manager.getSnapshot().phase === 'speaking' || manager.getSnapshot().phase === 'paused'
    if (hadListening) {
      const handle = handleRef.current
      handleRef.current = null
      clearTimers()
      if (handle) handle.cancel()
      setInterim('')
    }
    if (hadPlayback) {
      const playback = playbackRef.current
      playbackRef.current = null
      if (playback) playback.stop()
    }
    manager.cancel()
    return hadListening || hadPlayback
  }, [clearTimers])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        const interrupted = interruptAll()
        if (interrupted && mountedRef.current) {
          setNotice('Recording and spoken replies stopped because the tab was hidden. Tap the microphone to start again.')
        }
      }
    }
    const onPageHide = () => {
      interruptAll()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      interruptAll()
    }
  }, [interruptAll])

  const pausePlayback = () => {
    const handle = playbackRef.current
    if (!handle || sessionRef.current!.getSnapshot().phase !== 'speaking') return
    handle.pause()
    sessionRef.current!.pauseSpeaking()
  }

  const resumePlayback = () => {
    const handle = playbackRef.current
    if (!handle || sessionRef.current!.getSnapshot().phase !== 'paused') return
    handle.resume()
    sessionRef.current!.resumeSpeaking()
  }

  const stopPlaybackClick = () => {
    stopPlayback(true)
  }

  async function submitTranscript() {
    if (disabled || submitting) return
    let valid: string
    try {
      valid = validateTranscript(transcript)
    } catch (caught) {
      setError(toVoiceError(caught))
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const ok = await onTranscriptionSubmit(valid)
      if (!ok) return
      setTranscript('')
      setInterim('')
      setNotice('')
      const manager = sessionRef.current!
      if (manager.getSnapshot().phase === 'review') manager.completeReview()
    } catch (caught) {
      setError(toVoiceError(caught))
    } finally {
      setSubmitting(false)
    }
  }

  function cancelReview() {
    setTranscript('')
    setInterim('')
    setError(null)
    setNotice('')
    const manager = sessionRef.current!
    if (manager.getSnapshot().phase === 'review') manager.completeReview()
  }

  function handleMicClick() {
    if (phase === 'listening') {
      stopListening()
      return
    }
    if (phase === 'idle' || phase === 'speaking' || phase === 'paused') {
      void startListening()
    }
  }

  const listening = phase === 'listening'
  const speaking = phase === 'speaking'
  const paused = phase === 'paused'
  const inReview = phase === 'review' || transcript.length > 0
  const privacy =
    privacyNotice ??
    'Voice uses your browser speech service when available. That service may process audio in the cloud. PULSE receives only recognized text, never the audio, and does not store recordings.'

  return (
    <section className="voice-panel" aria-label="PULSE Voice AI">
      <div className="voice-head">
        <div>
          <h3>
            <Mic size={15} /> Voice input
          </h3>
          <p className="live-muted">
            Tap the microphone to speak. The microphone is off until you tap. Recording stops at {Math.round(maxRecordingMs / 1000)} seconds or
            when the tab is hidden.
          </p>
        </div>
        <label className="voice-toggle">
          <input
            type="checkbox"
            checked={speakReply}
            disabled={!ttsStatus.configured}
            onChange={event => onSpeakReplyChange(event.target.checked)}
          />
          Read replies aloud
        </label>
      </div>

      {!sttStatus.configured ? (
        <p className="voice-status-note warn" role="status">
          <strong>STT NOT_CONFIGURED:</strong> {sttStatus.message}
        </p>
      ) : null}

      <div className="voice-controls">
        <label className="assistant-language">
          <span>Voice language</span>
          <select
            value={language}
            onChange={event => onLanguageChange(event.target.value as VoiceLanguageChoice)}
            disabled={listening || disabled}
            aria-label="Voice language"
          >
            {VOICE_LANGUAGE_OPTIONS.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`voice-mic ${listening ? 'listening' : ''}`}
          onClick={handleMicClick}
          disabled={disabled || !sttStatus.configured || phase === 'review'}
          aria-pressed={listening}
          aria-label={listening ? 'Stop listening and keep the transcription' : 'Start voice input'}
          title={!sttStatus.configured ? sttStatus.message : listening ? 'Stop listening' : 'Tap to speak'}
        >
          <Mic size={17} /> {listening ? 'Stop' : 'Speak'}
        </button>
        {listening ? (
          <button type="button" className="outline" onClick={() => cancelListening('Recording cancelled. Nothing was sent.')}>
            <X size={13} /> Cancel
          </button>
        ) : null}
        {listening ? (
          <span className="voice-timer" role="status" aria-live="polite">
            <span className="voice-dot" aria-hidden="true" /> Listening {elapsedLabel(elapsedMs)} / {elapsedLabel(maxRecordingMs)}
          </span>
        ) : null}
        <span className={`voice-permission ${permission}`}>Mic permission: {permissionStateShort(permission)}</span>
      </div>

      <p className="voice-hint">{permissionStateLabel(permission)}</p>

      {listening ? (
        <div className="voice-live" aria-live="polite">
          <span className="live-muted">Live transcription (not sent yet)</span>
          <p>{interim || 'Speak now...'}</p>
        </div>
      ) : null}

      {error ? (
        <div className="state-box error" role="alert">
          <strong>Voice input</strong>
          <span>{error.message}</span>
          <div className="voice-error-actions">
            <button type="button" className="outline" onClick={() => setError(null)}>
              Dismiss
            </button>
            {sttStatus.configured ? (
              <button
                type="button"
                className="outline"
                disabled={disabled || phase === 'listening' || phase === 'review'}
                onClick={() => {
                  setError(null)
                  void startListening()
                }}
              >
                <RotateCcw size={13} /> Retry
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {inReview ? (
        <div className="voice-review">
          <label className="assistant-composer-field">
            <span>Review transcription before sending (editable)</span>
            <textarea
              value={transcript}
              onChange={event => setTranscript(event.target.value)}
              maxLength={maxTranscriptChars}
              rows={3}
              disabled={disabled || submitting}
              aria-label="Recognized text"
            />
          </label>
          <div className="voice-review-row">
            <span className="live-muted">
              {transcript.trim().length}/{maxTranscriptChars} · Nothing is sent until you press Send voice message.
            </span>
            <button type="button" className="outline" onClick={cancelReview} disabled={disabled || submitting}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void submitTranscript()}
              disabled={disabled || submitting || transcript.trim().length === 0}
            >
              <Send size={13} /> {submitting ? 'Sending...' : 'Send voice message'}
            </button>
          </div>
        </div>
      ) : null}

      {notice ? (
        <p className="voice-notice" role="status">
          {notice}
        </p>
      ) : null}

      <div className="voice-playback">
        <span className="live-muted voice-playback-state" role="status">
          <Volume2 size={13} /> Spoken replies:{' '}
          {!ttsStatus.configured ? 'NOT_CONFIGURED' : speaking ? 'Speaking' : paused ? 'Paused' : 'Ready'}
        </span>
        <label className="assistant-language">
          <span>Speech speed</span>
          <select value={speed} onChange={event => setSpeed(Number(event.target.value))} aria-label="Speech speed">
            {SPEED_OPTIONS.map(option => (
              <option key={option} value={option}>
                {option}x
              </option>
            ))}
          </select>
        </label>
        <div className="voice-playback-buttons">
          <button
            type="button"
            className="outline"
            onClick={() => {
              if (lastReply) playReply(lastReply)
            }}
            disabled={!ttsStatus.configured || !lastReply || speaking || paused || listening}
            aria-label="Play reply aloud"
          >
            <Play size={13} /> Play
          </button>
          <button type="button" className="outline" onClick={pausePlayback} disabled={!speaking} aria-label="Pause reply audio">
            <Pause size={13} /> Pause
          </button>
          <button type="button" className="outline" onClick={resumePlayback} disabled={!paused} aria-label="Resume reply audio">
            <Play size={13} /> Resume
          </button>
          <button type="button" className="outline" onClick={stopPlaybackClick} disabled={!speaking && !paused} aria-label="Stop speaking">
            <Square size={13} /> Stop
          </button>
        </div>
      </div>

      {!ttsStatus.configured ? (
        <p className="voice-status-note warn" role="status">
          <strong>TTS NOT_CONFIGURED:</strong> {ttsStatus.message}
        </p>
      ) : null}

      <p className="live-note">{privacy}</p>
      <p className="live-note">
        Nothing is sent automatically. Review and edit the transcription, then press Send voice message. PULSE AI cannot change records; spoken
        instructions never trigger write actions.
      </p>
    </section>
  )
}
