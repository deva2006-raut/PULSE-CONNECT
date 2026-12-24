import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { AppError } from '../src/lib/errors.ts'
import { AGENTS, AGENT_LIST, isToolPermitted, availableToolNames, agentHasPermission } from '../src/modules/assistant/agents.ts'
import { findSensitiveKey } from '../src/modules/assistant/redaction.ts'
import { createDefaultToolRegistry, defaultToolMetadata, TOOL_PERMISSIONS, ToolRegistry } from '../src/modules/assistant/tools.ts'
import type { AssistantActor } from '../src/modules/assistant/types.ts'

const actor: AssistantActor = { userId: 'user-1', roles: ['DONOR'], permissions: ['requests.create'] }

function registerTool(
  registry: ToolRegistry,
  name: string,
  options: {
    requiredPermission?: string | null
    timeoutMs?: number
    inputSchema?: z.ZodType
    handler?: (a: AssistantActor, input: unknown, context: unknown) => Promise<unknown>
  } = {},
) {
  registry.register({
    name,
    description: `Tool ${name}`,
    agent: 'emergency',
    requiredPermission: options.requiredPermission ?? null,
    readOnly: true,
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    inputSchema: options.inputSchema ?? z.object({}).strict(),
    handler: options.handler ?? (async () => ({ items: [] })),
  })
}

describe('tool registry enforcement', () => {
  it('executes an allowed read-only tool and returns metadata', async () => {
    const registry = new ToolRegistry({ defaultTimeoutMs: 500 })
    registerTool(registry, 'get_my_sos_requests', { requiredPermission: 'requests.create' })
    const result = await registry.execute('get_my_sos_requests', actor, {})
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ items: [] })
    expect(result.tool).toBe('get_my_sos_requests')
    expect(typeof result.durationMs).toBe('number')
    expect(typeof result.asOf).toBe('string')
    expect(registry.listMetadata()[0]).toMatchObject({ readOnly: true, requiredPermission: 'requests.create', timeoutMs: 500 })
    expect(registry.isPermitted('get_my_sos_requests', actor)).toBe(true)
    expect(registry.getProviderTools(actor).map(tool => tool.name)).toEqual(['get_my_sos_requests'])
  })

  it('rejects unknown tools and tools the actor lacks permission for', async () => {
    const registry = new ToolRegistry()
    registerTool(registry, 'get_inventory_alerts', { requiredPermission: 'inventory.read' })
    const unknown = await registry.execute('drop_table', actor, {})
    expect(unknown).toMatchObject({ ok: false, error: { code: 'TOOL_NOT_ALLOWED' } })
    const forbidden = await registry.execute('get_inventory_alerts', actor, {})
    expect(forbidden).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(forbidden.data).toBeUndefined()
    expect(registry.getProviderTools(actor)).toEqual([])
  })

  it('validates strict input schema', async () => {
    const registry = new ToolRegistry()
    registerTool(registry, 'get_sos_request_status', {
      requiredPermission: 'requests.create',
      inputSchema: z.object({ requestId: z.string().uuid() }).strict(),
    })
    const invalid = await registry.execute('get_sos_request_status', actor, { requestId: 'not-a-uuid' })
    expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
    const extra = await registry.execute('get_sos_request_status', actor, {
      requestId: '00000000-0000-4000-8000-000000000001',
      sql: 'select * from users',
    })
    expect(extra).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
  })

  it('redacts sensitive keys and embedded contact data from tool output', async () => {
    const registry = new ToolRegistry()
    registerTool(registry, 'get_my_sos_requests', {
      requiredPermission: 'requests.create',
      handler: async () => ({
        items: [{ code: 'REQ-1', email: 'patient@example.com', contactPhone: '+919876543210', note: 'call +14155550123' }],
        password: 'plain-password',
        nested: { accessToken: 'secret-token', safe: 'ok' },
      }),
    })
    const result = await registry.execute('get_my_sos_requests', actor, {})
    expect(result.ok).toBe(true)
    expect(findSensitiveKey(result.data)).toBeNull()
    const serialized = JSON.stringify(result.data)
    expect(serialized).not.toContain('plain-password')
    expect(serialized).not.toContain('secret-token')
    expect(serialized).not.toContain('patient@example.com')
    expect(serialized).not.toContain('+919876543210')
    expect(serialized).not.toContain('+14155550123')
    expect(serialized).toContain('REQ-1')
  })

  it('enforces a bounded execution timeout', async () => {
    const registry = new ToolRegistry()
    registerTool(registry, 'get_my_sos_requests', {
      requiredPermission: 'requests.create',
      timeoutMs: 10,
      handler: () => new Promise(() => undefined),
    })
    const result = await registry.execute('get_my_sos_requests', actor, {})
    expect(result).toMatchObject({ ok: false, error: { code: 'TOOL_TIMEOUT' } })
    expect(result.data).toBeUndefined()
  })

  it('maps service AppError status to safe error codes without leaking messages', async () => {
    const registry = new ToolRegistry()
    registerTool(registry, 'forbidden_tool', {
      handler: async () => {
        throw new AppError(403, 'FORBIDDEN', 'internal forbidden detail')
      },
    })
    registerTool(registry, 'missing_tool', {
      handler: async () => {
        throw new AppError(404, 'NOT_FOUND', 'internal not found detail')
      },
    })
    const forbidden = await registry.execute('forbidden_tool', actor, {})
    expect(forbidden).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(forbidden.error?.message).not.toContain('internal')
    const missing = await registry.execute('missing_tool', actor, {})
    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
  })
})

describe('default tool catalogue', () => {
  const registry = createDefaultToolRegistry({} as PrismaClient)
  const metadata = registry.listMetadata()

  it('registers only read-only tools and no write tools', () => {
    expect(metadata.length).toBe(Object.keys(TOOL_PERMISSIONS).length)
    expect(metadata.length).toBe(13)
    for (const tool of metadata) expect(tool.readOnly).toBe(true)
    for (const name of Object.keys(TOOL_PERMISSIONS)) {
      expect(registry.has(name)).toBe(true)
      expect(name).not.toMatch(/^(create|update|delete|approve|reject|verify|reserve|issue|cancel|dispatch|receive)_/)
    }
  })

  it('keeps every agent allowlist inside the registered tool allowlist', () => {
    const registered = new Set(metadata.map(tool => tool.name))
    for (const agent of AGENT_LIST) {
      expect(agent.allowedTools.length).toBeGreaterThan(0)
      for (const tool of agent.allowedTools) expect(registered.has(tool)).toBe(true)
      expect(agent.allowedTools).toContain(agent.defaultTool)
    }
    const codes = AGENT_LIST.map(agent => agent.code).sort()
    expect(codes).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
  })

  it('rejects extra input fields that try to target another donor', async () => {
    const donor: AssistantActor = { userId: 'donor-a', roles: ['DONOR'], permissions: ['donors.manage.self', 'matches.respond'] }
    const otherDonorId = '00000000-0000-4000-8000-000000000999'
    const profile = await registry.execute('get_my_donor_profile', donor, { donorId: otherDonorId })
    expect(profile).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
    const matches = await registry.execute('get_my_donor_matches', donor, { donorId: otherDonorId })
    expect(matches).toMatchObject({ ok: false, error: { code: 'INVALID_TOOL_INPUT' } })
  })

  it('enforces permissions per tool and per agent', () => {
    const donor: AssistantActor = { userId: 'u', roles: ['DONOR'], permissions: ['requests.create', 'matches.respond', 'donors.manage.self'] }
    expect(availableToolNames(metadata, donor)).not.toContain('get_my_blood_bank_inventory')
    expect(availableToolNames(metadata, donor)).toContain('get_my_sos_requests')
    expect(availableToolNames(metadata, donor)).toContain('get_verified_hospitals')
    expect(metadata.find(tool => tool.name === 'get_my_sos_requests')?.requiredPermission).toBe('requests.create')
    expect(isToolPermitted(metadata.find(tool => tool.name === 'get_verified_hospitals')!, donor)).toBe(true)
    expect(agentHasPermission(AGENTS.admin, donor)).toBe(false)
    expect(agentHasPermission(AGENTS.admin, { userId: 'a', roles: ['ADMIN'], permissions: ['users.manage'] })).toBe(true)
    expect(agentHasPermission(AGENTS.general, { userId: 'x', roles: [], permissions: [] })).toBe(true)
    expect(defaultToolMetadata().length).toBe(13)
  })
})
