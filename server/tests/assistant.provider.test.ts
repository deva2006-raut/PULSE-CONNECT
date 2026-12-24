import { describe, expect, it, vi } from 'vitest'
import {
  createProvider,
  degradedStatus,
  NotConfiguredProvider,
  OpenAiCompatibleProvider,
  ProviderError,
  resolveProviderConfig,
} from '../src/modules/assistant/provider.ts'

const BASE_CONFIG = {
  provider: 'openai-compatible' as const,
  baseUrl: 'https://llm.example.test/v1',
  model: 'model-x',
  apiKey: 'test-key-not-real',
  timeoutMs: 1000,
}

function completion(content: string) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

function providerWith(fetchImpl: typeof fetch, timeoutMs = 1000) {
  return new OpenAiCompatibleProvider({ ...BASE_CONFIG, timeoutMs }, { fetchImpl })
}

describe('provider configuration resolver', () => {
  it('returns null when provider is absent, partial or unsupported', () => {
    expect(resolveProviderConfig({})).toBeNull()
    expect(resolveProviderConfig({ LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm', LLM_BASE_URL: 'https://x' })).toBeNull()
    expect(resolveProviderConfig({ LLM_PROVIDER: 'other', LLM_MODEL: 'm', LLM_BASE_URL: 'https://x', LLM_API_KEY: 'k' })).toBeNull()
    expect(resolveProviderConfig({ LLM_PROVIDER: 'none', LLM_MODEL: 'm', LLM_BASE_URL: 'https://x', LLM_API_KEY: 'k' })).toBeNull()
  })

  it('resolves full openai-compatible config and accepts either key variable', () => {
    expect(
      resolveProviderConfig({
        LLM_PROVIDER: 'OpenAI-Compatible',
        LLM_BASE_URL: 'https://llm.example.test/v1/',
        LLM_MODEL: 'model-x',
        LLM_PROVIDER_API_KEY: 'k',
        LLM_TIMEOUT_MS: 500,
      }),
    ).toEqual({ ...BASE_CONFIG, baseUrl: 'https://llm.example.test/v1', apiKey: 'k', timeoutMs: 15000 })
    expect(
      resolveProviderConfig({
        LLM_PROVIDER: 'openai-compatible',
        LLM_BASE_URL: 'https://llm.example.test/v1',
        LLM_MODEL: 'model-x',
        LLM_PROVIDER_API_KEY: 'first',
        LLM_API_KEY: 'second',
      })?.apiKey,
    ).toBe('second')
  })
})

describe('not configured provider', () => {
  it('reports NOT_CONFIGURED and never returns output', async () => {
    const provider = createProvider({})
    expect(provider).toBeInstanceOf(NotConfiguredProvider)
    expect(provider.getStatus()).toMatchObject({ status: 'NOT_CONFIGURED', configured: false, provider: 'none', model: null })
    await expect(provider.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
    await expect(
      provider.compose({ messages: [], agent: 'general', toolResults: [], language: 'en', dataAsOf: 'now' }),
    ).rejects.toBeInstanceOf(ProviderError)
  })

  it('treats a missing API key as NOT_CONFIGURED and makes no HTTP request', async () => {
    const fetchSpy = vi.fn()
    const provider = createProvider(
      { LLM_PROVIDER: 'openai-compatible', LLM_BASE_URL: 'https://llm.example.test/v1', LLM_MODEL: 'model-x' },
      { fetchImpl: fetchSpy as unknown as typeof fetch },
    )
    expect(provider).toBeInstanceOf(NotConfiguredProvider)
    expect(provider.getStatus()).toMatchObject({ status: 'NOT_CONFIGURED', configured: false })
    await expect(provider.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('reports incomplete configuration without exposing values', () => {
    const provider = createProvider({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'secret-value' })
    const status = provider.getStatus()
    expect(status.status).toBe('NOT_CONFIGURED')
    expect(status.message).toContain('incomplete')
    expect(JSON.stringify(status)).not.toContain('secret-value')
  })
})

describe('openai-compatible adapter', () => {
  it('sends a plan request and parses strict JSON', async () => {
    const fetchImpl = vi.fn(async () => completion('{"agent":"emergency","toolCalls":[{"tool":"get_my_sos_requests","arguments":{"limit":5}}]}'))
    const provider = providerWith(fetchImpl as unknown as typeof fetch)
    const plan = await provider.plan({
      messages: [{ role: 'user', content: '<user_message>my requests</user_message>' }],
      allowedTools: [{ name: 'get_my_sos_requests', description: 'List requests', inputSchema: { type: 'object' } }],
    })
    expect(plan).toEqual({ agent: 'emergency', toolCalls: [{ tool: 'get_my_sos_requests', arguments: { limit: 5 } }] })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const firstCall = fetchImpl.mock.calls[0] as unknown as [string, RequestInit] | undefined
    expect(firstCall?.[0]).toBe('https://llm.example.test/v1/chat/completions')
    expect(JSON.stringify(firstCall?.[1]?.headers)).toContain('Bearer test-key-not-real')
    expect(provider.getStatus()).toMatchObject({ status: 'CONFIGURED', configured: true, model: 'model-x' })
    expect(provider.getUsage()).toMatchObject({ requests: 1, successes: 1, failures: 0, promptTokens: 11, completionTokens: 7 })
  })

  it('composes an answer and returns usage', async () => {
    const fetchImpl = vi.fn(async () => completion('  Here is your grounded answer.  '))
    const provider = providerWith(fetchImpl as unknown as typeof fetch)
    const result = await provider.compose({
      messages: [{ role: 'user', content: 'hi' }],
      agent: 'general',
      toolResults: [{ tool: 'get_my_profile', ok: true, data: { fullName: 'Test User' } }],
      language: 'en',
      dataAsOf: '2026-12-24T00:00:00.000Z',
    })
    expect(result.text).toBe('Here is your grounded answer.')
    expect(provider.getUsage().successes).toBe(1)
  })

  it('rejects invalid JSON, invalid plan shape and empty compose output as INVALID_OUTPUT', async () => {
    const invalidJson = providerWith(vi.fn(async () => completion('not json at all')) as unknown as typeof fetch)
    await expect(invalidJson.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'INVALID_OUTPUT' })

    const extraField = providerWith(
      vi.fn(async () => completion('{"toolCalls":[{"tool":"get_my_profile","arguments":{},"extra":true}]}')) as unknown as typeof fetch,
    )
    await expect(extraField.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'INVALID_OUTPUT' })

    const emptyCompose = providerWith(vi.fn(async () => completion('   ')) as unknown as typeof fetch)
    await expect(
      emptyCompose.compose({ messages: [], agent: 'general', toolResults: [], language: 'en', dataAsOf: 'now' }),
    ).rejects.toMatchObject({ code: 'INVALID_OUTPUT' })
  })

  it('maps HTTP errors, network failures and timeouts to safe provider errors', async () => {
    const httpError = providerWith(vi.fn(async () => new Response('server error body', { status: 503 })) as unknown as typeof fetch)
    await expect(httpError.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 503 })

    const networkError = providerWith(vi.fn(async () => Promise.reject(new Error('connect ECONNREFUSED'))))
    await expect(networkError.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'NETWORK' })

    const neverResolves = vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch
    const timeout = providerWith(neverResolves, 20)
    await expect(timeout.plan({ messages: [], allowedTools: [] })).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(timeout.getUsage().failures).toBe(1)
  })

  it('reports degraded status without leaking secrets', () => {
    const status = degradedStatus({ status: 'CONFIGURED', configured: true, provider: 'openai-compatible', model: 'model-x', message: 'ok' }, 'TIMEOUT')
    expect(status.status).toBe('DEGRADED')
    expect(status.message).toContain('TIMEOUT')
    expect(JSON.stringify(status)).not.toContain(BASE_CONFIG.apiKey)
  })
})
