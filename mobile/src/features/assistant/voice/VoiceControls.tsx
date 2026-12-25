import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, AppState, Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../../theme/ThemeProvider'
import { AppText } from '../../../components/ui/AppText'
import { Banner } from '../../../components/ui/States'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { Field } from '../../../components/ui/Field'
import { SelectChips } from '../../../components/ui/SelectChips'
import { SectionHeader } from '../../../components/ui/Screen'
import { expoSpeechEngine, loadExpoSttEngine } from './nativeBindings.ts'
import {
  NativeSpeechSynthesisProvider,
  NativeSpeechToTextProvider,
  type NativeSttEngine,
} from './nativeSpeechCore.ts'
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
} from './voiceCore.ts'
import type {
  MicrophonePermissionState,
  SpeechToTextHandle,
  TextToSpeechHandle,
  VoiceErrorInfo,
  VoiceLanguage,
  VoiceLanguageChoice,
  VoicePhase,
} from './types.ts'

export interface SpeakRequest {
  id: string
  content: string
  language: string
  nonce: number
}

export interface VoiceControlsProps {
  language: VoiceLanguageChoice
  onLanguageChange: (language: VoiceLanguageChoice) => void
  disabled: boolean
  onTranscriptionSubmit: (text: string) => Promise<boolean>
  speakReply: boolean
  onSpeakReplyChange: (value: boolean) => void
  speakRequest: SpeakRequest | null
  privacyNotice?: string
}

const SPEED_OPTIONS = [
  { label: '0.75x', value: '0.75' },
  { label: '1x', value: '1' },
  { label: '1.25x', value: '1.25' },
  { label: '1.5x', value: '1.5' },
]

function playbackLanguage(value: string): VoiceLanguage {
  const normalized = normalizeLanguageChoice(value)
  return normalized === 'auto' ? 'en' : normalized
}

export default function VoiceControls({
  language,
  onLanguageChange,
  disabled,
  onTranscriptionSubmit,
  speakReply,
  onSpeakReplyChange,
  speakRequest,
  privacyNotice,
}: VoiceControlsProps) {
  const { theme } = useTheme()
  const c = theme.colors

  const [sttEngine, setSttEngine] = useState<NativeSttEngine | null | undefined>(undefined)
  const sttLoading = sttEngine === undefined
  useEffect(() => {
    let active = true
    void loadExpoSttEngine().then(engine => {
      if (active) setSttEngine(engine)
    })
    return () => {
      active = false
    }
  }, [])

  const sttProvider = useMemo(() => new NativeSpeechToTextProvider(() => sttEngine ?? null), [sttEngine])
  const sttStatus = useMemo(() => sttProvider.getStatus(), [sttProvider])
  const ttsProvider = useMemo(
    () =>
      new NativeSpeechSynthesisProvider(() => {
        try {
          return expoSpeechEngine
        } catch {
          return null
        }
      }),
    [],
  )
  const ttsStatus = useMemo(() => ttsProvider.getStatus(), [ttsProvider])

  const sessionRef = useRef<VoiceSessionManager | null>(null)
  if (sessionRef.current === null) sessionRef.current = new VoiceSessionManager(VOICE_LIMITS.maxRecordingMs)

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
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const maxTimerRef = useRef<(() => void) | null>(null)
  const mountedRef = useRef(true)
  const pulse = useRef(new Animated.Value(0)).current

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

  useEffect(() => {
    if (phase !== 'listening') {
      pulse.stopAnimation()
      pulse.setValue(0)
      return
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 650, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => {
      loop.stop()
      pulse.setValue(0)
    }
  }, [phase, pulse])

  const clearTimers = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current)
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
    if (sttLoading) return
    let active = true
    void sttProvider
      .getPermissionState()
      .then(state => {
        if (active) setPermission(state)
      })
      .catch(() => {
        if (active) setPermission('unknown')
      })
    return () => {
      active = false
    }
  }, [sttProvider, sttLoading])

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

  // Backgrounding safety: stop microphone and playback when the app leaves the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'background' || nextState === 'inactive') {
        const interrupted = interruptAll()
        if (interrupted && mountedRef.current) {
          setNotice('Recording and spoken replies stopped when the app went to the background.')
        }
      } else if (nextState === 'active' && !sttLoading) {
        void sttProvider
          .getPermissionState()
          .then(state => {
            if (mountedRef.current) setPermission(state)
          })
          .catch(() => undefined)
      }
    })
    return () => subscription.remove()
  }, [interruptAll, sttProvider, sttLoading])

  useEffect(() => {
    return () => {
      interruptAll()
    }
  }, [interruptAll])

  const startListening = useCallback(async () => {
    if (disabled || submitting || sttLoading) return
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
      setError({
        code: permissionResult.state === 'denied' ? 'PERMISSION_DENIED' : 'NOT_CONFIGURED',
        message: permissionResult.message,
      })
      return
    }
    let locale: string
    try {
      locale = resolveVoiceLanguage(language, undefined, 'en').locale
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
    intervalRef.current = setInterval(() => {
      const tick = manager.tick(100)
      if (tick.expired) {
        setNotice(`Recording stopped at the ${Math.round(VOICE_LIMITS.maxRecordingMs / 1000)} second limit.`)
        stopByLimit()
      }
    }, 100)
    maxTimerRef.current = startMaxDurationTimer(stopByLimit, VOICE_LIMITS.maxRecordingMs)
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
  }, [disabled, submitting, sttLoading, sttStatus, stopPlayback, sttProvider, language, clearTimers])

  const stopListening = useCallback(() => {
    const handle = handleRef.current
    if (handle) handle.stop()
    else cancelListening()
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
      handle = ttsProvider.speak({
        text: reply.content,
        language: reply.language,
        speed,
        onEnd: () => {
          if (playbackRef.current === handle) {
            playbackRef.current = null
            endSpeakingIfNeeded()
          } else if (playbackRef.current === null) {
            endedEarly = true
            endSpeakingIfNeeded()
          }
        },
        onError: info => {
          if (!mountedRef.current) return
          setNotice(info.message)
          if (playbackRef.current === handle || playbackRef.current === null) {
            playbackRef.current = null
            endedEarly = true
            endSpeakingIfNeeded()
          }
        },
        onTruncated: dropped => {
          if (mountedRef.current) {
            setNotice(
              `The reply is long. Spoken audio stops after ${VOICE_LIMITS.maxSpeechChars} characters; ${dropped} characters stay on screen.`,
            )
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
  }, [speakRequest])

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
    'Voice uses your device speech service when available. That service may process audio over the network or cloud. PULSE receives only recognized text, never the audio, and does not store recordings.'

  const pulseScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] })

  return (
    <Card padding={14}>
      <SectionHeader
        title="Voice input"
        subtitle={`Tap the microphone to speak. The microphone is off until you tap and stops at ${Math.round(VOICE_LIMITS.maxRecordingMs / 1000)} seconds or when the app goes to the background.`}
      />

      <View style={{ marginTop: 10, gap: 10 }}>
        <Pressable
          onPress={() => onSpeakReplyChange(!speakReply)}
          disabled={!ttsStatus.configured}
          accessibilityRole="button"
          accessibilityLabel={`Read replies aloud: ${speakReply ? 'on' : 'off'}`}
          accessibilityState={{ disabled: !ttsStatus.configured, checked: speakReply }}
          style={{
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            borderWidth: 1,
            borderColor: speakReply ? c.primary : c.border,
            backgroundColor: speakReply ? c.primarySoft : c.surfaceMuted,
            borderRadius: 999,
            paddingHorizontal: 11,
            paddingVertical: 7,
            opacity: ttsStatus.configured ? 1 : 0.55,
          }}
        >
          <Ionicons name={speakReply ? 'volume-medium-outline' : 'volume-mute-outline'} size={15} color={speakReply ? c.primary : c.textSecondary} />
          <AppText variant="caption" color="secondary">
            Read replies aloud: {speakReply ? 'On' : 'Off'}
          </AppText>
        </Pressable>

        {sttLoading ? (
          <AppText variant="caption" color="muted">
            Checking speech recognition support...
          </AppText>
        ) : !sttStatus.configured ? (
          <Banner tone="warning" title="STT NOT_CONFIGURED">
            {sttStatus.message}
          </Banner>
        ) : null}

        <SelectChips
          label="Voice language"
          options={VOICE_LANGUAGE_OPTIONS}
          value={language}
          onChange={value => onLanguageChange(value as VoiceLanguageChoice)}
          scroll
        />

        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <Animated.View style={{ transform: [{ scale: pulseScale }] }}>
            <Pressable
              onPress={handleMicClick}
              disabled={disabled || sttLoading || !sttStatus.configured || phase === 'review'}
              accessibilityRole="button"
              accessibilityLabel={listening ? 'Stop listening and keep the transcription' : 'Start voice input'}
              accessibilityState={{ disabled: disabled || sttLoading || !sttStatus.configured || phase === 'review', selected: listening }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                borderRadius: 999,
                paddingHorizontal: 16,
                paddingVertical: 10,
                backgroundColor: listening ? c.critical : c.primary,
                opacity: disabled || sttLoading || !sttStatus.configured || phase === 'review' ? 0.5 : 1,
              }}
            >
              <Ionicons name={listening ? 'stop' : 'mic'} size={18} color="#fff" />
              <AppText variant="smallStrong" style={{ color: '#fff' }}>
                {listening ? 'Stop' : 'Speak'}
              </AppText>
            </Pressable>
          </Animated.View>
          {listening ? (
            <Button
              label="Cancel"
              size="sm"
              variant="secondary"
              icon="close"
              onPress={() => cancelListening('Recording cancelled. Nothing was sent.')}
            />
          ) : null}
          {listening ? (
            <AppText variant="caption" color="secondary">
              Listening {elapsedLabel(elapsedMs)} / {elapsedLabel(VOICE_LIMITS.maxRecordingMs)}
            </AppText>
          ) : null}
        </View>

        <AppText variant="caption" color="muted">
          Mic permission: {permissionStateShort(permission)} · {permissionStateLabel(permission)}
        </AppText>

        {listening ? (
          <View
            style={{
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: c.border,
              borderRadius: theme.radius.md,
              padding: 10,
              backgroundColor: c.surfaceMuted,
              gap: 4,
            }}
          >
            <AppText variant="caption" color="muted">
              Live transcription (not sent yet)
            </AppText>
            <AppText variant="small">{interim || 'Speak now...'}</AppText>
          </View>
        ) : null}

        {error ? (
          <Banner
            tone="error"
            title="Voice input"
            onRetry={
              !sttLoading && sttStatus.configured && phase !== 'listening' && phase !== 'review'
                ? () => {
                    setError(null)
                    void startListening()
                  }
                : undefined
            }
          >
            {error.message}
          </Banner>
        ) : null}

        {inReview ? (
          <View style={{ gap: 8 }}>
            <Field
              label="Review transcription before sending (editable)"
              value={transcript}
              onChangeText={setTranscript}
              placeholder="Edit the recognized text if needed..."
              multiline
              maxLength={VOICE_LIMITS.maxTranscriptChars}
              editable={!disabled && !submitting}
              helper={`${transcript.trim().length}/${VOICE_LIMITS.maxTranscriptChars} · Nothing is sent until you press Send voice message.`}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button label="Cancel" size="sm" variant="secondary" icon="close" disabled={disabled || submitting} onPress={cancelReview} />
              <Button
                label={submitting ? 'Sending...' : 'Send voice message'}
                size="sm"
                icon="send"
                loading={submitting}
                disabled={disabled || submitting || transcript.trim().length === 0}
                onPress={() => void submitTranscript()}
              />
            </View>
          </View>
        ) : null}

        {notice ? (
          <Banner tone="info" title="Voice">
            {notice}
          </Banner>
        ) : null}

        <View style={{ gap: 8 }}>
          <AppText variant="caption" color="secondary">
            Spoken replies: {!ttsStatus.configured ? 'NOT_CONFIGURED' : speaking ? 'Speaking' : paused ? 'Paused' : 'Ready'}
          </AppText>
          <SelectChips
            label="Speech speed"
            options={SPEED_OPTIONS}
            value={String(speed)}
            onChange={value => setSpeed(Number(value))}
            scroll
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button
              label="Play"
              size="sm"
              variant="secondary"
              icon="play"
              disabled={!ttsStatus.configured || !lastReply || speaking || paused || listening}
              onPress={() => {
                if (lastReply) playReply(lastReply)
              }}
            />
            <Button label="Pause" size="sm" variant="secondary" icon="pause" disabled={!speaking} onPress={pausePlayback} />
            <Button label="Resume" size="sm" variant="secondary" icon="play" disabled={!paused} onPress={resumePlayback} />
            <Button label="Stop" size="sm" variant="secondary" icon="stop-circle" disabled={!speaking && !paused} onPress={stopPlaybackClick} />
          </View>
        </View>

        {!ttsStatus.configured ? (
          <Banner tone="warning" title="TTS NOT_CONFIGURED">
            {ttsStatus.message}
          </Banner>
        ) : null}

        <AppText variant="caption" color="muted">
          {privacy}
        </AppText>
        <AppText variant="caption" color="muted">
          Nothing is sent automatically. Review and edit the transcription, then press Send voice message. PULSE AI cannot change records;
          spoken instructions never trigger write actions.
        </AppText>
      </View>
    </Card>
  )
}
