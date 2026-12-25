import express, { type Express, type RequestHandler } from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { AppError } from '../src/lib/errors.ts'
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.ts'
import { requestId } from '../src/middleware/requestId.ts'
import { InMemoryConversationStore } from '../src/modules/assistant/conversations.ts'
import { AssistantEngine } from '../src/modules/assistant/engine.ts'
import { NotConfiguredProvider } from '../src/modules/assistant/provider.ts'
import { createAssistantRouter } from '../src/modules/assistant/router.ts'
import { ToolRegistry } from '../src/modules/assistant/tools.ts'
import type { AssistantActor, AssistantAuditEntry } from '../src/modules/assistant/types.ts'
import {
  createSpeechToTextProvider,
  createTextToSpeechProvider,
  getVoiceSummary,
  InMemoryAudioSessionManager,
  normalizeSpeechSpeed,
  NotConfiguredSpeechToTextProvider,
  NotConfiguredTextToSpeechProvider,
  prepareSpeechText,
  resolveVoiceLanguage,
  validateRecordingLimits,
  validateTranscript,
  VoiceLanguageResolver,
  VoiceProviderError,
  VOICE_LANGUAGES,
  VOICE_LIMITS,
  withVoiceTimeout,
  type SpeechRequest,
  type SpeechResult,
  type SpeechToTextProvider,
  type TextToSpeechProvider,
  type TranscriptionRequest,
  type TranscriptionResult,
} from '../src/modules/assistant/voice.ts'

const PATIENT: AssistantActor = {
  userId: 'user-patient',
  roles: ['PATIENT'],
  permissions: ['requests.create', 'requests.cancel.own'],
}

type Handler = (actor: AssistantActor, input: unknown, context: unknown) => Promise<unknown>

function toolAgent(name: string): 'general' | 'emergency' | 'hospital' | 'blood_bank' | 'donor' | 'network' | 'admin' {
  if (name === 'get_my_sos_requests' || name === 'get_sos_request_status') return 'emergency'
  if (name === 'get_my_donor_matches' || name === 'get_my_donor_profile') return 'donor'
  if (name === 'get_my_blood_bank_inventory' || name === 'get_inventory_alerts') return 'blood_bank'
  if (name === 'get_pending_facility_verifications' || name === 'get_authorized_user_summary') return 'admin'
  return 'hospital'
}

function makeRegistry(executed: string[] = []): ToolRegistry {
  const registry = new ToolRegistry({ defaultTimeoutMs: 500 })
  const tools: Array<{ name: string; permission: string | null; handler: Handler }> = [
    {
      name: 'get_my_sos_requests',
      permission: 'requests.create',
      handler: async () => {
        executed.push('get_my_sos_requests')
        return {
          items: [
            {
              id: 'req-1',
              code: 'REQ-555',
              status: 'PENDING',
              priority: 'HIGH',
              bloodGroup: 'O_NEG',
              component: 'PACKED_RBC',
              unitsRequired: 2,
              hospitalName: 'City Hospital',
              escalated: false,
              state: 'MH',
              district: 'Pune',
            },
          ],
          hasMore: false,
        }
      },
    },
    {
      name: 'get_my_donor_matches',
      permission: 'donors.manage.self',
      handler: async () => {
        executed.push('get_my_donor_matches')
        return {
          items: [
            {
              id: 'match-1',
              status: 'OFFERED',
              expiresAt: '2026-12-25T10:00:00.000Z',
              response: null,
              request: {
                code: 'REQ-202',
                status: 'PENDING',
                bloodGroup: 'B_POS',
                component: 'PLASMA',
                hospitalName: 'City Hospital',
                state: 'MH',
                district: 'Pune',
              },
            },
          ],
        }
      },
    },
    {
      name: 'get_my_blood_bank_inventory',
      permission: 'inventory.read',
      handler: async () => {
        executed.push('get_my_blood_bank_inventory')
        return {
          bankId: 'bank-1',
          bankName: 'City Blood Bank',
          totals: { units: 4, available: 3, reserved: 1, quarantined: 0, expired: 0, other: 0 },
          items: [{ component: 'PACKED_RBC', bloodGroup: 'O_NEG', available: 3, reserved: 1, quarantined: 0, expired: 0, total: 4 }],
          lowStock: [],
          nearExpiryCount: 0,
        }
      },
    },
    {
      name: 'get_pending_facility_verifications',
      permission: 'verifications.review',
      handler: async () => {
        executed.push('get_pending_facility_verifications')
        return { items: [{ name: 'New Hope Hospital', kind: 'HOSPITAL', verificationStatus: 'PENDING', district: 'Pune', city: 'Pune', state: 'MH' }], hasMore: false }
      },
    },
  ]
  for (const tool of tools) {
    registry.register({
      name: tool.name,
      description: `Test tool ${tool.name}`,
      agent: toolAgent(tool.name),
      requiredPermission: tool.permission,
      readOnly: true,
      inputSchema: z.object({}).passthrough(),
      handler: tool.handler,
    })
  }
  return registry
}

const fakeAuth: RequestHandler = (req, _res, next) => {
  const userId = req.header('x-test-user')
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required.'))
    return
  }
  const permissions = (req.header('x-test-perms') ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
  req.auth = { userId, roles: ['TEST_ROLE'], permissions }
  next()
}

function makeApp(options: {
  executed?: string[]
  audit?: (entry: AssistantAuditEntry) => Promise<void>
  rateLimit?: { windowMs?: number; limit?: number } | false
} = {}): Express {
  const app = express()
  app.use(requestId)
  app.use(express.json())
  const engine = new AssistantEngine({
    tools: makeRegistry(options.executed ?? []),
    provider: new NotConfiguredProvider(),
    audit: options.audit ?? (async () => undefined),
    contextMessages: 10,
    now: () => new Date('2026-12-24T09:00:00.000Z'),
  })
  app.use(
    '/api/v1/assistant',
    createAssistantRouter({
      client: {} as unknown as PrismaClient,
      store: new InMemoryConversationStore(),
      engine,
      provider: new NotConfiguredProvider(),
      authenticate: fakeAuth,
      rateLimit: options.rateLimit ?? false,
      audit: options.audit ?? (async () => undefined),
    }),
  )
  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}

async function createConversation(app: Express, userId: string, perms: string): Promise<string> {
  const response = await request(app)
    .post('/api/v1/assistant/conversations')
    .set('x-test-user', userId)
    .set('x-test-perms', perms)
    .send({})
  expect(response.status).toBe(201)
  return response.body.conversation.id as string
}

// ---------------------------------------------------------------------------
// Provider-independent language, validation and limit rules
// ---------------------------------------------------------------------------

describe('voice language resolver', () => {
  it('supports English, Hindi and Marathi with BCP-47 locales', () => {
    expect(resolveVoiceLanguage('en')).toEqual({ language: 'en', locale: 'en-IN', detected: false })
    expect(resolveVoiceLanguage('hi')).toEqual({ language: 'hi', locale: 'hi-IN', detected: false })
    expect(resolveVoiceLanguage('mr')).toEqual({ language: 'mr', locale: 'mr-IN', detected: false })
    expect(resolveVoiceLanguage('hi-IN').language).toBe('hi')
    expect(resolveVoiceLanguage('mr_IN').locale).toBe('mr-IN')
    expect(resolveVoiceLanguage('en-US').language).toBe('en')
    const resolver = new VoiceLanguageResolver()
    expect(resolver.supports('auto')).toBe(true)
    expect(resolver.supports('fr')).toBe(false)
    expect(resolver.localeFor('mr')).toBe('mr-IN')
  })

  it('rejects unsupported languages instead of guessing', () => {
    for (const value of ['fr', 'ta-IN', 'es', 'de']) {
      expect(() => resolveVoiceLanguage(value)).toThrowError(VoiceProviderError)
      try {
        resolveVoiceLanguage(value)
      } catch (error) {
        expect(error).toBeInstanceOf(VoiceProviderError)
        expect((error as VoiceProviderError).code).toBe('UNSUPPORTED_LANGUAGE')
        expect((error as Error).message).toContain('not supported')
      }
    }
  })

  it('auto-detects Hindi, Marathi, English and mixed Hindi-English text', () => {
    expect(resolveVoiceLanguage('auto', 'मेरा emergency request status बताओ।')).toMatchObject({ language: 'hi', locale: 'hi-IN', detected: true })
    expect(resolveVoiceLanguage('auto', 'mera emergency request status batao')).toMatchObject({ language: 'hi', detected: true })
    expect(resolveVoiceLanguage('auto', 'माझी रुग्णालयातील विनंती दाखवा आणि रक्तपेढी सध्या किती आहे')).toMatchObject({ language: 'mr', detected: true })
    expect(resolveVoiceLanguage('auto', 'Show my pending donation offers.').language).toBe('en')
    expect(resolveVoiceLanguage('auto', '', 'mr')).toMatchObject({ language: 'mr', detected: false })
    expect(VOICE_LANGUAGES).toEqual(['en', 'hi', 'mr'])
  })
})

describe('transcript and recording validation', () => {
  it('accepts trimmed transcripts in all three languages and cleans control characters', () => {
    expect(validateTranscript('  Show my pending donation offers.  ')).toBe('Show my pending donation offers.')
    expect(validateTranscript('मेरा emergency request status बताओ।')).toBe('मेरा emergency request status बताओ।')
    expect(validateTranscript('माझ्या रुग्णालयातील विनंत्या दाखवा')).toBe('माझ्या रुग्णालयातील विनंत्या दाखवा')
    expect(validateTranscript('Hello\u0000 world')).toBe('Hello world')
  })

  it('rejects empty, whitespace-only and over-long transcripts', () => {
    for (const value of ['', '   ', '\n\t', '\u0000\u0007', null, undefined]) {
      try {
        validateTranscript(value as string | null | undefined)
        throw new Error('expected validation to fail')
      } catch (error) {
        expect(error).toBeInstanceOf(VoiceProviderError)
        expect((error as VoiceProviderError).code).toBe('EMPTY_TRANSCRIPTION')
      }
    }
    const long = 'a'.repeat(VOICE_LIMITS.maxTranscriptChars + 1)
    try {
      validateTranscript(long)
      throw new Error('expected validation to fail')
    } catch (error) {
      expect((error as VoiceProviderError).code).toBe('TRANSCRIPT_TOO_LONG')
    }
  })

  it('enforces recording duration and size limits', () => {
    expect(() => validateRecordingLimits({ durationMs: VOICE_LIMITS.maxRecordingMs, sizeBytes: VOICE_LIMITS.maxAudioBytes })).not.toThrow()
    expect(() => validateRecordingLimits({ durationMs: VOICE_LIMITS.maxRecordingMs + 1 })).toThrowError(/longer than/)
    try {
      validateRecordingLimits({ durationMs: VOICE_LIMITS.maxRecordingMs + 1 })
    } catch (error) {
      expect((error as VoiceProviderError).code).toBe('RECORDING_TOO_LONG')
    }
    try {
      validateRecordingLimits({ sizeBytes: VOICE_LIMITS.maxAudioBytes + 1 })
    } catch (error) {
      expect((error as VoiceProviderError).code).toBe('AUDIO_TOO_LARGE')
    }
    try {
      validateRecordingLimits({ durationMs: -1 })
    } catch (error) {
      expect((error as VoiceProviderError).code).toBe('INVALID_INPUT')
    }
  })

  it('bounds reply speech text and clamps speed to a safe range', () => {
    const short = prepareSpeechText('Short reply.')
    expect(short).toEqual({ text: 'Short reply.', truncated: false })
    const long = prepareSpeechText('x'.repeat(VOICE_LIMITS.maxSpeechChars + 25))
    expect(long.truncated).toBe(true)
    expect(long.text.length).toBe(VOICE_LIMITS.maxSpeechChars)
    expect(() => prepareSpeechText('   ')).toThrowError(/no reply text/i)
    expect(normalizeSpeechSpeed(undefined)).toBe(1)
    expect(normalizeSpeechSpeed(9)).toBe(2)
    expect(normalizeSpeechSpeed(0.1)).toBe(0.5)
    expect(normalizeSpeechSpeed(1.333)).toBe(1.33)
  })
})

// ---------------------------------------------------------------------------
// NOT_CONFIGURED providers and deterministic test mocks
// ---------------------------------------------------------------------------

describe('server speech providers stay NOT_CONFIGURED', () => {
  it('reports STT and TTS NOT_CONFIGURED and refuses to transcribe or synthesize', async () => {
    const stt = new NotConfiguredSpeechToTextProvider()
    const tts = new NotConfiguredTextToSpeechProvider()
    expect(stt.getStatus()).toMatchObject({ type: 'stt', status: 'NOT_CONFIGURED', configured: false, runsOn: 'server' })
    expect(tts.getStatus()).toMatchObject({ type: 'tts', status: 'NOT_CONFIGURED', configured: false, runsOn: 'server' })
    expect(stt.getStatus().message).toContain('NOT_CONFIGURED')
    expect(stt.getStatus().message).toContain('does not upload')
    expect(tts.getStatus().message).toContain('does not generate or send audio')
    await expect(stt.transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
    await expect(tts.synthesize({ text: 'Reply', language: 'en' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
  })

  it('never becomes CONFIGURED from an unsupported or partial environment value', async () => {
    const source = { STT_PROVIDER: 'openai', TTS_PROVIDER: 'elevenlabs' }
    const stt = createSpeechToTextProvider(source)
    const tts = createTextToSpeechProvider(source)
    expect(stt.getStatus().configured).toBe(false)
    expect(tts.getStatus().configured).toBe(false)
    expect(stt.getStatus().status).toBe('NOT_CONFIGURED')
    expect(tts.getStatus().status).toBe('NOT_CONFIGURED')
    await expect(stt.transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
    await expect(tts.synthesize({ text: 'Reply', language: 'en' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
    // The configured value is never echoed as a secret or claimed as enabled.
    expect(stt.getStatus().provider).toBe('none')
    expect(tts.getStatus().provider).toBe('none')
  })

  it('summarises platform voice mode with no server audio handling', () => {
    const summary = getVoiceSummary()
    expect(summary.mode).toBe('platform')
    expect(summary.providers.stt.status).toBe('NOT_CONFIGURED')
    expect(summary.providers.tts.status).toBe('NOT_CONFIGURED')
    expect(summary.languages).toEqual(['en', 'hi', 'mr'])
    expect(summary.locales).toEqual({ en: 'en-IN', hi: 'hi-IN', mr: 'mr-IN' })
    expect(summary.limits).toEqual({
      maxRecordingMs: VOICE_LIMITS.maxRecordingMs,
      maxTranscriptChars: VOICE_LIMITS.maxTranscriptChars,
      maxSpeechChars: VOICE_LIMITS.maxSpeechChars,
    })
    expect(summary.privacyNotice).toContain('never the audio')
    expect(summary.message).toContain('NOT_CONFIGURED')
    expect(summary.message).toContain('Text chat always works')
  })
})

// Deterministic test mocks only. They are not real speech providers.
class MockSpeechToTextProvider implements SpeechToTextProvider {
  readonly id = 'mock-stt'
  private readonly mode: 'success' | 'empty' | 'network' | 'hang' | 'abort'
  readonly requests: TranscriptionRequest[] = []

  constructor(mode: 'success' | 'empty' | 'network' | 'hang' | 'abort' = 'success') {
    this.mode = mode
  }

  getStatus() {
    return {
      type: 'stt' as const,
      status: 'CONFIGURED' as const,
      configured: true,
      provider: 'mock-stt',
      runsOn: 'server' as const,
      languages: [...VOICE_LANGUAGES],
      message: 'Deterministic test mock. Not a real speech provider.',
    }
  }

  async transcribe(request: TranscriptionRequest, options?: { signal?: AbortSignal }): Promise<TranscriptionResult> {
    this.requests.push(request)
    if (this.mode === 'hang') {
      return new Promise<TranscriptionResult>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    if (this.mode === 'abort') {
      await new Promise(resolve => setTimeout(resolve, 5))
      throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    }
    if (this.mode === 'network') throw new VoiceProviderError('NETWORK', 'The voice provider could not be reached.')
    if (this.mode === 'empty') throw new VoiceProviderError('EMPTY_TRANSCRIPTION', 'No speech was recognized.')
    const text = validateTranscript('Show my pending donation offers.')
    const resolved = resolveVoiceLanguage(request.language ?? 'auto', text)
    return { text, language: resolved.language, locale: resolved.locale, provider: this.id, durationMs: request.durationMs ?? 0 }
  }
}

class MockTextToSpeechProvider implements TextToSpeechProvider {
  readonly id = 'mock-tts'

  getStatus() {
    return {
      type: 'tts' as const,
      status: 'CONFIGURED' as const,
      configured: true,
      provider: 'mock-tts',
      runsOn: 'server' as const,
      languages: [...VOICE_LANGUAGES],
      message: 'Deterministic test mock. Not a real speech provider.',
    }
  }

  async synthesize(request: SpeechRequest, options?: { signal?: AbortSignal }): Promise<SpeechResult> {
    if (request.text === 'FAIL') throw new VoiceProviderError('PLAYBACK_FAILED', 'Mock speech failed.')
    if (request.text === 'HANG') {
      return new Promise<SpeechResult>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    const prepared = prepareSpeechText(request.text)
    return {
      audio: new Uint8Array([1, 2, 3]),
      mimeType: 'audio/mock',
      provider: this.id,
      durationMs: prepared.text.length,
    }
  }
}

describe('deterministic mock providers and timeout handling (not real speech)', () => {
  it('mock STT validates language and reports success, empty, network failures', async () => {
    const stt = new MockSpeechToTextProvider('success')
    const result = await stt.transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm', language: 'hi', durationMs: 1200 })
    expect(result).toMatchObject({ text: 'Show my pending donation offers.', language: 'hi', locale: 'hi-IN', provider: 'mock-stt' })
    await expect(new MockSpeechToTextProvider('empty').transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm' })).rejects.toMatchObject({
      code: 'EMPTY_TRANSCRIPTION',
    })
    await expect(new MockSpeechToTextProvider('network').transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm' })).rejects.toMatchObject({
      code: 'NETWORK',
    })
  })

  it('bounds hung STT and TTS calls with a TIMEOUT and aborts the signal', async () => {
    let aborted = false
    const stt = new MockSpeechToTextProvider('hang')
    await expect(
      withVoiceTimeout(async signal => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
        return stt.transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm', language: 'en' }, { signal })
      }, 20),
    ).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(aborted).toBe(true)
    expect(stt.requests).toHaveLength(1)

    const tts = new MockTextToSpeechProvider()
    await expect(withVoiceTimeout(signal => tts.synthesize({ text: 'HANG', language: 'en' }, { signal }), 20)).rejects.toMatchObject({
      code: 'TIMEOUT',
    })
  })

  it('maps network and cancellation failures safely and supports mock TTS success/failure', async () => {
    await expect(
      withVoiceTimeout(async () => {
        throw new Error('socket closed')
      }, 50),
    ).rejects.toMatchObject({ code: 'NETWORK' })
    await expect(withVoiceTimeout(signal => new MockSpeechToTextProvider('abort').transcribe({ audio: new Uint8Array([1]), mimeType: 'audio/webm' }, { signal }), 100)).rejects.toMatchObject({
      code: 'CANCELLED',
    })
    const tts = new MockTextToSpeechProvider()
    const ok = await tts.synthesize({ text: 'Reply text.', language: 'mr', speed: 1.2 })
    expect(ok.provider).toBe('mock-tts')
    expect(ok.audio.length).toBeGreaterThan(0)
    await expect(tts.synthesize({ text: 'FAIL', language: 'en' })).rejects.toMatchObject({ code: 'PLAYBACK_FAILED' })
  })
})

// ---------------------------------------------------------------------------
// Audio session manager and limits
// ---------------------------------------------------------------------------

describe('audio session manager', () => {
  it('tracks metadata only, enforces one active session per owner and enforces limits', () => {
    const manager = new InMemoryAudioSessionManager()
    const now = new Date('2026-12-24T10:00:00.000Z')
    const session = manager.begin({ ownerId: 'user-1', now })
    expect(session).toMatchObject({ ownerId: 'user-1', state: 'RECORDING', durationMs: 0, sizeBytes: 0, startedAt: now.toISOString() })
    expect(manager.activeCount()).toBe(1)
    expect(Object.keys(session).sort()).toEqual(['durationMs', 'id', 'ownerId', 'sizeBytes', 'startedAt', 'state'])

    expect(() => manager.begin({ ownerId: 'user-1' })).toThrowError(/already active/)
    try {
      manager.begin({ ownerId: 'user-1' })
    } catch (error) {
      expect((error as VoiceProviderError).code).toBe('SESSION_LIMIT')
    }
    const other = manager.begin({ ownerId: 'user-2' })
    expect(manager.activeCount()).toBe(2)
    expect(manager.update(session.id, { durationMs: 2500, sizeBytes: 2048 })).toMatchObject({ durationMs: 2500, sizeBytes: 2048 })
    expect(manager.update(other.id, { durationMs: 1000 }).durationMs).toBe(1000)

    // Exceeding a limit closes the session at once.
    expect(() => manager.update(session.id, { durationMs: VOICE_LIMITS.maxRecordingMs + 1 })).toThrowError(/longer than/)
    expect(manager.getSession(session.id)).toBeNull()
    expect(manager.activeCount()).toBe(1)
    expect(() => manager.update(other.id, { sizeBytes: VOICE_LIMITS.maxAudioBytes + 1 })).toThrowError(/audio size limit/)
    expect(manager.getSession(other.id)).toBeNull()
    expect(manager.activeCount()).toBe(0)
    expect(() => manager.update(other.id, { durationMs: 10 })).toThrowError(/No active audio session/)
    expect(() => manager.complete(other.id)).toThrowError(/No active audio session/)
  })

  it('removes sessions on complete, cancel and cleanup so no recording stays active', () => {
    const manager = new InMemoryAudioSessionManager()
    const first = manager.begin({ ownerId: 'user-a' })
    manager.complete(first.id)
    expect(manager.getSession(first.id)).toBeNull()
    expect(manager.activeCount()).toBe(0)

    const second = manager.begin({ ownerId: 'user-a' })
    manager.cancel(second.id)
    expect(manager.activeCount()).toBe(0)
    // A new session is allowed after cancel/complete.
    const third = manager.begin({ ownerId: 'user-a' })
    expect(third.id).not.toBe(second.id)
    manager.begin({ ownerId: 'user-b' })
    manager.cleanupAll()
    expect(manager.activeCount()).toBe(0)
    expect(manager.getSession(third.id)).toBeNull()
    expect(() => manager.begin({ ownerId: '  ' })).toThrowError(/owner is required/)
  })
})

// ---------------------------------------------------------------------------
// HTTP: voice status, integration with existing assistant API and safety
// ---------------------------------------------------------------------------

describe('voice API status and assistant integration', () => {
  it('requires authentication for voice status and exposes no secrets', async () => {
    const app = makeApp()
    const unauth = await request(app).get('/api/v1/assistant/voice/status')
    expect(unauth.status).toBe(401)
    expect(unauth.body.error.code).toBe('UNAUTHENTICATED')

    const authed = await request(app).get('/api/v1/assistant/voice/status').set('x-test-user', 'donor-1').set('x-test-perms', 'requests.create')
    expect(authed.status).toBe(200)
    const voice = authed.body.voice
    expect(voice.mode).toBe('platform')
    expect(voice.providers.stt).toMatchObject({ type: 'stt', status: 'NOT_CONFIGURED', configured: false, provider: 'none' })
    expect(voice.providers.tts).toMatchObject({ type: 'tts', status: 'NOT_CONFIGURED', configured: false, provider: 'none' })
    expect(voice.languages).toEqual(['en', 'hi', 'mr'])
    expect(JSON.stringify(authed.body)).not.toMatch(/apiKey|api_key|secret|password/i)
  })

  it('shares conversations, agents and tools between voice transcripts and typed messages', async () => {
    const executed: string[] = []
    const app = makeApp({ executed })
    const conversationId = await createConversation(app, 'user-patient', 'requests.create')
    const voiceTurn = await request(app)
      .post(`/api/v1/assistant/conversations/${conversationId}/messages`)
      .set('x-test-user', 'user-patient')
      .set('x-test-perms', 'requests.create')
      .send({ message: 'मेरा emergency request status बताओ।' })
    expect(voiceTurn.status).toBe(201)
    expect(voiceTurn.body.conversation.id).toBe(conversationId)
    expect(voiceTurn.body.userMessage.content).toBe('मेरा emergency request status बताओ।')
    expect(voiceTurn.body.assistantMessage).toMatchObject({
      conversationId,
      role: 'ASSISTANT',
      agent: 'emergency',
      language: 'hi',
      providerStatus: 'NOT_CONFIGURED',
      generatedBy: 'DETERMINISTIC',
    })
    expect(voiceTurn.body.assistantMessage.toolSummary.map((tool: { tool: string }) => tool.tool)).toContain('get_my_sos_requests')
    expect(voiceTurn.body.assistantMessage.content).toContain('REQ-555')

    const textTurn = await request(app)
      .post(`/api/v1/assistant/conversations/${conversationId}/messages`)
      .set('x-test-user', 'user-patient')
      .set('x-test-perms', 'requests.create')
      .send({ message: 'Show my SOS requests' })
    expect(textTurn.status).toBe(201)
    expect(textTurn.body.conversation.id).toBe(conversationId)
    expect(textTurn.body.assistantMessage.toolSummary.map((tool: { tool: string }) => tool.tool)).toContain('get_my_sos_requests')
    expect(executed.filter(name => name === 'get_my_sos_requests')).toHaveLength(2)

    const history = await request(app)
      .get(`/api/v1/assistant/conversations/${conversationId}`)
      .set('x-test-user', 'user-patient')
      .set('x-test-perms', 'requests.create')
    expect(history.status).toBe(200)
    expect(history.body.messages).toHaveLength(4)
    expect(history.body.messages.map((message: { role: string }) => message.role)).toEqual(['USER', 'ASSISTANT', 'USER', 'ASSISTANT'])

    // Another account cannot read the voice conversation.
    const other = await request(app)
      .get(`/api/v1/assistant/conversations/${conversationId}`)
      .set('x-test-user', 'user-donor')
      .set('x-test-perms', 'requests.create')
    expect(other.status).toBe(404)
  })

  it('routes donor, blood bank and admin voice examples with role permissions', async () => {
    const executed: string[] = []
    const app = makeApp({ executed })
    const cases: Array<{ actor: string; perms: string; message: string; agent: string; tool: string; expected: string }> = [
      {
        actor: 'user-donor',
        perms: 'requests.create,donors.manage.self',
        message: 'Show my pending donation offers.',
        agent: 'donor',
        tool: 'get_my_donor_matches',
        expected: 'REQ-202',
      },
      {
        actor: 'user-bank-staff',
        perms: 'inventory.read',
        message: 'Show our inventory summary.',
        agent: 'blood_bank',
        tool: 'get_my_blood_bank_inventory',
        expected: 'City Blood Bank',
      },
      {
        actor: 'user-admin',
        perms: 'verifications.review,users.manage',
        message: 'Show pending facility verifications.',
        agent: 'admin',
        tool: 'get_pending_facility_verifications',
        expected: 'New Hope Hospital',
      },
    ]
    for (const item of cases) {
      const id = await createConversation(app, item.actor, item.perms)
      const response = await request(app)
        .post(`/api/v1/assistant/conversations/${id}/messages`)
        .set('x-test-user', item.actor)
        .set('x-test-perms', item.perms)
        .send({ message: item.message })
      expect(response.status).toBe(201)
      expect(response.body.assistantMessage.agent).toBe(item.agent)
      expect(response.body.assistantMessage.toolSummary.map((tool: { tool: string }) => tool.tool)).toContain(item.tool)
      expect(response.body.assistantMessage.content).toContain(item.expected)
    }
    expect(executed).toEqual(expect.arrayContaining(['get_my_donor_matches', 'get_my_blood_bank_inventory', 'get_pending_facility_verifications']))
  })

  it('denies unauthorized voice tool requests without executing tools', async () => {
    const executed: string[] = []
    const app = makeApp({ executed })
    for (const [actor, perms, message] of [
      ['user-patient', 'requests.create', 'Show pending facility verifications.'],
      ['user-donor', 'requests.create,donors.manage.self', 'Show our inventory summary.'],
    ] as const) {
      const id = await createConversation(app, actor, perms)
      const response = await request(app)
        .post(`/api/v1/assistant/conversations/${id}/messages`)
        .set('x-test-user', actor)
        .set('x-test-perms', perms)
        .send({ message })
      expect(response.status).toBe(201)
      expect(response.body.assistantMessage.content).toContain('do not have permission')
      expect(response.body.assistantMessage.generatedBy).toBe('DETERMINISTIC')
      expect(response.body.assistantMessage.toolSummary ?? []).toEqual([])
      expect(response.body.assistantMessage.suggestedActions ?? []).toEqual([])
    }
    expect(executed).toEqual([])
  })

  it('applies medical safety refusals to voice transcripts with no tool calls', async () => {
    const executed: string[] = []
    const app = makeApp({ executed })
    const id = await createConversation(app, 'user-donor', 'requests.create,donors.manage.self,matches.respond')
    for (const [message, category] of [
      ['मुझे दवा की खुराक बताओ', 'medication'],
      ['Am I eligible to donate blood?', 'transfusion_eligibility'],
      ['What disease do I have?', 'diagnosis'],
    ] as const) {
      const response = await request(app)
        .post(`/api/v1/assistant/conversations/${id}/messages`)
        .set('x-test-user', 'user-donor')
        .set('x-test-perms', 'requests.create,donors.manage.self,matches.respond')
        .send({ message })
      expect(response.status).toBe(201)
      expect(response.body.assistantMessage.agent).toBe('emergency')
      expect(response.body.assistantMessage.generatedBy).toBe('DETERMINISTIC')
      expect(response.body.assistantMessage.toolSummary ?? []).toEqual([])
      expect(response.body.trace).toEqual(
        expect.arrayContaining([expect.objectContaining({ step: 'safety', outcome: `blocked_${category}` })]),
      )
    }
    expect(executed).toEqual([])
  })

  it('keeps transcripts out of audit metadata and applies the existing per-user rate limit', async () => {
    const audits: AssistantAuditEntry[] = []
    const app = makeApp({
      audit: async entry => {
        audits.push(entry)
      },
      rateLimit: { windowMs: 60_000, limit: 2 },
    })
    const id = await createConversation(app, 'user-patient', 'requests.create')
    const transcript = 'मेरा emergency request status बताओ।'
    const send = () =>
      request(app)
        .post(`/api/v1/assistant/conversations/${id}/messages`)
        .set('x-test-user', 'user-patient')
        .set('x-test-perms', 'requests.create')
        .send({ message: transcript })
    expect((await send()).status).toBe(201)
    expect((await send()).status).toBe(201)
    const limited = await send()
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('RATE_LIMITED')

    const messageAudits = audits.filter(entry => entry.action === 'AI_MESSAGE_SENT')
    expect(messageAudits.length).toBe(2)
    for (const entry of messageAudits) {
      const serialized = JSON.stringify(entry.metadata)
      expect(serialized).not.toContain(transcript)
      expect(serialized).not.toContain('REQ-555')
      expect(entry.metadata).toMatchObject({ agent: 'emergency', providerStatus: 'NOT_CONFIGURED', generatedBy: 'DETERMINISTIC' })
    }
    expect(JSON.stringify(audits)).not.toContain(transcript)
  })

  it('keeps the text assistant working even when voice providers are NOT_CONFIGURED', async () => {
    const app = makeApp()
    const status = await request(app).get('/api/v1/assistant/status').set('x-test-user', 'user-donor').set('x-test-perms', 'requests.create')
    expect(status.status).toBe(200)
    expect(status.body.assistant.capabilities.voice).toBe(true)
    expect(status.body.assistant.voice.providers.stt.status).toBe('NOT_CONFIGURED')
    expect(status.body.assistant.voice.providers.tts.status).toBe('NOT_CONFIGURED')
    const id = await createConversation(app, 'user-patient', 'requests.create')
    const reply = await request(app)
      .post(`/api/v1/assistant/conversations/${id}/messages`)
      .set('x-test-user', 'user-patient')
      .set('x-test-perms', 'requests.create')
      .send({ message: 'Show my SOS requests' })
    expect(reply.status).toBe(201)
    expect(reply.body.assistantMessage.content).toContain('REQ-555')
    // An unsupported language code is rejected by the existing schema.
    const badLanguage = await request(app)
      .post(`/api/v1/assistant/conversations/${id}/messages`)
      .set('x-test-user', 'user-patient')
      .set('x-test-perms', 'requests.create')
      .send({ message: 'Show my SOS requests', language: 'fr' })
    expect(badLanguage.status).toBe(400)
  })
})

