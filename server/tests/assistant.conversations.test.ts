import { describe, expect, it } from 'vitest'
import type { PrismaClient } from '../src/generated/prisma/client.ts'
import { createPrismaConversationStore, InMemoryConversationStore } from '../src/modules/assistant/conversations.ts'
import { NotConfiguredProvider } from '../src/modules/assistant/provider.ts'
import type { AssistantReply } from '../src/modules/assistant/types.ts'

interface FakeConversation {
  id: string
  userId: string
  workspace: string | null
  title: string
  language: string
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
}

interface FakeMessage {
  id: string
  conversationId: string
  role: 'USER' | 'ASSISTANT' | 'SYSTEM'
  content: string
  language: string
  agent: string | null
  providerStatus: string | null
  generatedBy: string | null
  modelVersion: string | null
  toolSummary: unknown
  dataSources: unknown
  suggestedActions: unknown
  synthetic: boolean
  createdAt: Date
}

function makeReply(overrides: Partial<AssistantReply> = {}): AssistantReply {
  return {
    content: 'Reply content',
    language: 'en',
    agent: 'emergency',
    agentName: 'Emergency Intelligence Agent',
    intent: 'my_requests',
    generatedBy: 'DETERMINISTIC',
    provider: new NotConfiguredProvider().getStatus(),
    modelVersion: null,
    toolSummary: [{ tool: 'get_my_sos_requests', ok: true, durationMs: 4 }],
    dataSources: [{ tool: 'get_my_sos_requests', source: 'Test tool', asOf: '2026-12-24T09:00:00.000Z', ok: true }],
    suggestedActions: [],
    safety: { blocked: false },
    injectionDetected: false,
    policyAdjusted: false,
    synthetic: false,
    asOf: '2026-12-24T09:00:00.000Z',
    trace: [],
    ...overrides,
  }
}

function createFakeClient() {
  const now = new Date('2026-12-24T09:00:00.000Z')
  const conversations: FakeConversation[] = [
    {
      id: 'conv-1',
      userId: 'user-1',
      workspace: null,
      title: 'New conversation',
      language: 'en',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    },
  ]
  const messages: FakeMessage[] = []
  const calls = {
    conversationFindMany: [] as unknown[],
    conversationFindFirst: [] as unknown[],
    conversationDeleteMany: [] as unknown[],
    conversationUpdate: [] as unknown[],
    messageCreate: [] as unknown[],
  }
  let messageCounter = 0

  const aiConversation = {
    findMany: async (args: unknown) => {
      calls.conversationFindMany.push(args)
      return conversations
        .filter(conversation => conversation.deletedAt === null)
        .map(conversation => {
          const own = messages.filter(message => message.conversationId === conversation.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          return { ...conversation, messages: own.slice(0, 1).map(message => ({ content: message.content })), _count: { messages: own.length } }
        })
    },
    create: async ({ data }: { data: Partial<FakeConversation> & { userId: string } }) => {
      const created: FakeConversation = {
        id: `conv-${conversations.length + 1}`,
        userId: data.userId,
        workspace: data.workspace ?? null,
        title: data.title ?? 'New conversation',
        language: data.language ?? 'en',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      conversations.push(created)
      return created
    },
    findFirst: async (args: { where: { id?: string; userId?: string; deletedAt?: null } }) => {
      calls.conversationFindFirst.push(args)
      const found = conversations.find(
        conversation =>
          (args.where.id === undefined || conversation.id === args.where.id) &&
          (args.where.userId === undefined || conversation.userId === args.where.userId) &&
          conversation.deletedAt === null,
      )
      if (!found) return null
      const own = messages
        .filter(message => message.conversationId === found.id)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
      const limit = 100
      return { ...found, messages: own.slice(0, limit), _count: { messages: own.length } }
    },
    deleteMany: async (args: { where: { id: string; userId: string } }) => {
      calls.conversationDeleteMany.push(args)
      const before = conversations.length
      for (let i = conversations.length - 1; i >= 0; i -= 1) {
        const conversation = conversations[i]!
        if (conversation.id === args.where.id && conversation.userId === args.where.userId) conversations.splice(i, 1)
      }
      return { count: before - conversations.length }
    },
    update: async (args: { where: { id: string }; data: Partial<FakeConversation> }) => {
      calls.conversationUpdate.push(args)
      const found = conversations.find(conversation => conversation.id === args.where.id)
      if (!found) throw new Error('Conversation not found in fake client')
      Object.assign(found, args.data)
      return found
    },
  }

  const aiMessage = {
    create: async ({ data }: { data: Partial<FakeMessage> & { conversationId: string; role: FakeMessage['role']; content: string; language: string } }) => {
      calls.messageCreate.push(data)
      messageCounter += 1
      const created: FakeMessage = {
        id: `msg-${String(messageCounter).padStart(4, '0')}`,
        conversationId: data.conversationId,
        role: data.role,
        content: data.content,
        language: data.language,
        agent: data.agent ?? null,
        providerStatus: data.providerStatus ?? null,
        generatedBy: data.generatedBy ?? null,
        modelVersion: data.modelVersion ?? null,
        toolSummary: data.toolSummary ?? null,
        dataSources: data.dataSources ?? null,
        suggestedActions: data.suggestedActions ?? null,
        synthetic: data.synthetic ?? false,
        // Simulate PostgreSQL now(): when no explicit value is passed, both inserts in one transaction share one timestamp.
        createdAt: data.createdAt ?? now,
      }
      messages.push(created)
      return created
    },
  }

  const tx = { aiConversation, aiMessage }
  const client = {
    aiConversation,
    aiMessage,
    $transaction: async <T>(callback: (transaction: typeof tx) => Promise<T>) => callback(tx),
  }
  return { client: client as unknown as PrismaClient, calls, messages, conversations }
}

describe('Prisma conversation store contract (fake client)', () => {
  it('stores user and assistant messages with stable increasing timestamps in one transaction', async () => {
    const fake = createFakeClient()
    const store = createPrismaConversationStore(fake.client)
    const result = await store.appendExchange({
      conversationId: 'conv-1',
      userId: 'user-1',
      userContent: 'Show my SOS requests',
      reply: makeReply(),
    })
    expect(result.userMessage.role).toBe('USER')
    expect(result.assistantMessage.role).toBe('ASSISTANT')
    expect(new Date(result.assistantMessage.createdAt).getTime()).toBeGreaterThan(new Date(result.userMessage.createdAt).getTime())
    expect(result.assistantMessage.toolSummary).toEqual([{ tool: 'get_my_sos_requests', ok: true, durationMs: 4 }])

    const updateCall = fake.calls.conversationUpdate[0] as { data: { title: string; updatedAt: Date } }
    expect(updateCall.data.title).toBe('Show my SOS requests')
    expect(updateCall.data.updatedAt.toISOString()).toBe(result.assistantMessage.createdAt)
  })

  it('enforces ownership on append, read and delete and filters soft-deleted rows', async () => {
    const fake = createFakeClient()
    const store = createPrismaConversationStore(fake.client)
    await expect(
      store.appendExchange({ conversationId: 'conv-1', userId: 'other-user', userContent: 'hello', reply: makeReply() }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' })

    expect(await store.get('other-user', 'conv-1', 10)).toBeNull()
    expect(await store.delete('other-user', 'conv-1')).toBe(false)
    expect(fake.calls.conversationDeleteMany[0]).toEqual({ where: { id: 'conv-1', userId: 'other-user' } })

    const getCall = fake.calls.conversationFindFirst.find(
      call => typeof call === 'object' && call !== null && 'include' in (call as Record<string, unknown>),
    ) as { where: Record<string, unknown>; include: { messages: { orderBy: unknown; take: number } } }
    expect(getCall).toBeDefined()
    expect(getCall.where).toEqual({ id: 'conv-1', userId: 'other-user', deletedAt: null })
    expect(getCall.include.messages.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }])
    expect(getCall.include.messages.take).toBe(10)

    const listed = await store.list('user-1', 20)
    expect(listed).toHaveLength(1)
    const listCall = fake.calls.conversationFindMany[0] as { where: Record<string, unknown>; orderBy: unknown; take: number }
    expect(listCall.where).toEqual({ userId: 'user-1', deletedAt: null })
    expect(listCall.orderBy).toEqual({ updatedAt: 'desc' })
    expect(listCall.take).toBe(20)
  })

  it('redacts an email in the user message and derived title before storage', async () => {
    const fake = createFakeClient()
    const store = createPrismaConversationStore(fake.client)
    const result = await store.appendExchange({
      conversationId: 'conv-1',
      userId: 'user-1',
      userContent: 'Contact test@example.com about my SOS requests',
      reply: makeReply(),
    })
    expect(result.userMessage.content).toContain('[redacted-email]')
    expect(result.userMessage.content).not.toContain('test@example.com')
    const updateCall = fake.calls.conversationUpdate[0] as { data: { title: string } }
    expect(updateCall.data.title).toContain('[redacted-email]')
    expect(updateCall.data.title).not.toContain('test@example.com')
  })

  it('deletes only the caller conversation and reports missing rows', async () => {
    const fake = createFakeClient()
    const store = createPrismaConversationStore(fake.client)
    expect(await store.delete('user-1', 'conv-1')).toBe(true)
    expect(fake.calls.conversationDeleteMany[0]).toEqual({ where: { id: 'conv-1', userId: 'user-1' } })
    expect(await store.delete('user-1', 'conv-1')).toBe(false)
  })
})

describe('in-memory conversation store contract', () => {
  it('keeps conversations private per user and orders messages chronologically', async () => {
    const store = new InMemoryConversationStore()
    const conversation = await store.create('user-1', { language: 'en' })
    const other = await store.create('user-2', { language: 'en' })
    await store.appendExchange({ conversationId: conversation.id, userId: 'user-1', userContent: 'First', reply: makeReply({ content: 'First reply' }) })
    await store.appendExchange({ conversationId: conversation.id, userId: 'user-1', userContent: 'Second', reply: makeReply({ content: 'Second reply' }) })

    const detail = await store.get('user-1', conversation.id, 10)
    expect(detail?.messages.map(message => message.content)).toEqual(['First', 'First reply', 'Second', 'Second reply'])
    expect(detail?.conversation.title).toBe('First')
    expect(await store.get('user-2', conversation.id, 10)).toBeNull()
    expect(await store.delete('user-2', conversation.id)).toBe(false)
    expect(await store.get('user-1', other.id, 10)).toBeNull()

    const limited = await store.get('user-1', conversation.id, 2)
    expect(limited?.messages.map(message => message.content)).toEqual(['Second', 'Second reply'])

    const listOne = await store.list('user-1', 10)
    expect(listOne.map(item => item.id)).toEqual([conversation.id])
    expect(listOne[0]).toMatchObject({ messageCount: 4, lastMessage: 'Second reply' })
  })
})
