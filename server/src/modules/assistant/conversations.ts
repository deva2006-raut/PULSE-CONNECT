import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import { redactSensitiveText, sanitizeUntrustedText } from './safety.ts'
import type { AssistantReply, SupportedLanguage } from './types.ts'

// ---------------------------------------------------------------------------
// Conversation storage contract (Prisma implementation + in-memory test double)
// ---------------------------------------------------------------------------

export interface ConversationSummary {
  id: string
  title: string
  language: string
  workspace: string | null
  createdAt: string
  updatedAt: string
  lastMessage?: string | null
  messageCount?: number
}

export interface StoredMessage {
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
  createdAt: string
}

export interface ConversationDetail {
  conversation: ConversationSummary
  messages: StoredMessage[]
}

export interface AppendExchangeInput {
  conversationId: string
  userId: string
  userContent: string
  reply: AssistantReply
  /** Kept for API symmetry; callers control how much history they send to the engine. */
  historyLimit?: number
}

export interface ConversationStore {
  list(userId: string, limit: number): Promise<ConversationSummary[]>
  create(
    userId: string,
    input: { title?: string; language?: SupportedLanguage; workspace?: string },
  ): Promise<ConversationSummary>
  /** Returns the conversation and its most recent `historyLimit` messages in chronological order. */
  get(userId: string, conversationId: string, historyLimit: number): Promise<ConversationDetail | null>
  delete(userId: string, conversationId: string): Promise<boolean>
  appendExchange(input: AppendExchangeInput): Promise<{ userMessage: StoredMessage; assistantMessage: StoredMessage }>
}

const DEFAULT_TITLE = 'New conversation'

function deriveTitle(content: string): string {
  const clean = redactSensitiveText(sanitizeUntrustedText(content, 200)).replace(/\s+/g, ' ').trim()
  if (!clean) return DEFAULT_TITLE
  return clean.length > 60 ? `${clean.slice(0, 57)}...` : clean
}

function toSummary(conversation: {
  id: string
  title: string
  language: string
  workspace: string | null
  createdAt: Date
  updatedAt: Date
}, extra: { lastMessage?: string | null; messageCount?: number } = {}): ConversationSummary {
  return {
    id: conversation.id,
    title: conversation.title,
    language: conversation.language,
    workspace: conversation.workspace,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
    ...(extra.lastMessage !== undefined ? { lastMessage: extra.lastMessage } : {}),
    ...(extra.messageCount !== undefined ? { messageCount: extra.messageCount } : {}),
  }
}

function toStoredMessage(message: {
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
}): StoredMessage {
  return {
    id: message.id,
    conversationId: message.conversationId,
    role: message.role,
    content: message.content,
    language: message.language,
    agent: message.agent,
    providerStatus: message.providerStatus,
    generatedBy: message.generatedBy,
    modelVersion: message.modelVersion,
    toolSummary: message.toolSummary,
    dataSources: message.dataSources,
    suggestedActions: message.suggestedActions,
    synthetic: message.synthetic,
    createdAt: message.createdAt.toISOString(),
  }
}

const jsonValue = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue

// ---------------------------------------------------------------------------
// Prisma store (conversation isolation is enforced by `userId` in every query)
// ---------------------------------------------------------------------------

export function createPrismaConversationStore(client: PrismaClient): ConversationStore {
  return {
    async list(userId, limit) {
      const rows = await client.aiConversation.findMany({
        where: { userId, deletedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: limit,
        include: {
          messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { content: true } },
          _count: { select: { messages: true } },
        },
      })
      return rows.map(row =>
        toSummary(row, {
          lastMessage: row.messages[0]?.content ? row.messages[0].content.slice(0, 140) : null,
          messageCount: row._count.messages,
        }),
      )
    },

    async create(userId, input) {
      const conversation = await client.aiConversation.create({
        data: {
          userId,
          title: input.title ?? DEFAULT_TITLE,
          language: input.language ?? 'en',
          workspace: input.workspace ?? null,
        },
      })
      return toSummary(conversation)
    },

    async get(userId, conversationId, historyLimit) {
      const conversation = await client.aiConversation.findFirst({
        where: { id: conversationId, userId, deletedAt: null },
        include: {
          messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: historyLimit },
          _count: { select: { messages: true } },
        },
      })
      if (!conversation) return null
      const messages = [...conversation.messages].reverse().map(toStoredMessage)
      return {
        conversation: toSummary(conversation, { messageCount: conversation._count.messages }),
        messages,
      }
    },

    async delete(userId, conversationId) {
      // Hard delete of the caller's own conversation; messages cascade by foreign key.
      const result = await client.aiConversation.deleteMany({ where: { id: conversationId, userId } })
      return result.count > 0
    },

    async appendExchange(input) {
      const safeUserContent = redactSensitiveText(sanitizeUntrustedText(input.userContent, 2000))
      return client.$transaction(async tx => {
        const conversation = await tx.aiConversation.findFirst({
          where: { id: input.conversationId, userId: input.userId, deletedAt: null },
        })
        if (!conversation) throw notFound('Conversation not found')

        // Explicit, increasing timestamps keep user/assistant order stable even when a
        // database evaluates CURRENT_TIMESTAMP once per transaction (PostgreSQL now()).
        const userAt = new Date()
        const assistantAt = new Date(userAt.getTime() + 1)

        const userMessage = await tx.aiMessage.create({
          data: {
            conversationId: conversation.id,
            role: 'USER',
            content: safeUserContent,
            language: input.reply.language,
            createdAt: userAt,
          },
        })
        const assistantMessage = await tx.aiMessage.create({
          data: {
            conversationId: conversation.id,
            role: 'ASSISTANT',
            content: input.reply.content,
            language: input.reply.language,
            agent: input.reply.agent,
            providerStatus: input.reply.provider.status,
            generatedBy: input.reply.generatedBy,
            modelVersion: input.reply.modelVersion,
            toolSummary: jsonValue(input.reply.toolSummary),
            dataSources: jsonValue(input.reply.dataSources),
            suggestedActions: jsonValue(input.reply.suggestedActions),
            synthetic: input.reply.synthetic,
            createdAt: assistantAt,
          },
        })
        const title = conversation.title === DEFAULT_TITLE ? deriveTitle(safeUserContent) : conversation.title
        await tx.aiConversation.update({
          where: { id: conversation.id },
          data: { title, language: input.reply.language, updatedAt: assistantAt },
        })
        return { userMessage: toStoredMessage(userMessage), assistantMessage: toStoredMessage(assistantMessage) }
      })
    },
  }
}

// ---------------------------------------------------------------------------
// In-memory store for DB-free tests
// ---------------------------------------------------------------------------

interface MemoryConversation {
  id: string
  userId: string
  title: string
  language: string
  workspace: string | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
}

export class InMemoryConversationStore implements ConversationStore {
  private readonly conversations = new Map<string, MemoryConversation>()
  private readonly messages = new Map<string, StoredMessage[]>()
  private readonly now: () => Date

  constructor(options: { now?: () => Date } = {}) {
    this.now = options.now ?? (() => new Date())
  }

  async list(userId: string, limit: number): Promise<ConversationSummary[]> {
    const items = [...this.conversations.values()]
      .filter(conversation => conversation.userId === userId && conversation.deletedAt === null)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limit)
    return items.map(conversation => {
      const messages = this.messages.get(conversation.id) ?? []
      const last = messages[messages.length - 1]
      return toSummary(conversation, {
        lastMessage: last?.content ? last.content.slice(0, 140) : null,
        messageCount: messages.length,
      })
    })
  }

  async create(
    userId: string,
    input: { title?: string; language?: SupportedLanguage; workspace?: string },
  ): Promise<ConversationSummary> {
    const timestamp = this.now()
    const conversation: MemoryConversation = {
      id: randomUUID(),
      userId,
      title: input.title ?? DEFAULT_TITLE,
      language: input.language ?? 'en',
      workspace: input.workspace ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    }
    this.conversations.set(conversation.id, conversation)
    this.messages.set(conversation.id, [])
    return toSummary(conversation)
  }

  async get(userId: string, conversationId: string, historyLimit: number): Promise<ConversationDetail | null> {
    const conversation = this.conversations.get(conversationId)
    if (!conversation || conversation.userId !== userId || conversation.deletedAt !== null) return null
    const all = this.messages.get(conversationId) ?? []
    return {
      conversation: toSummary(conversation, { messageCount: all.length }),
      messages: all.slice(-historyLimit),
    }
  }

  async delete(userId: string, conversationId: string): Promise<boolean> {
    const conversation = this.conversations.get(conversationId)
    if (!conversation || conversation.userId !== userId || conversation.deletedAt !== null) return false
    this.conversations.delete(conversationId)
    this.messages.delete(conversationId)
    return true
  }

  async appendExchange(input: AppendExchangeInput): Promise<{ userMessage: StoredMessage; assistantMessage: StoredMessage }> {
    const conversation = this.conversations.get(input.conversationId)
    if (!conversation || conversation.userId !== input.userId || conversation.deletedAt !== null) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found')
    }
    const timestamp = this.now()
    const safeUserContent = redactSensitiveText(sanitizeUntrustedText(input.userContent, 2000))
    const list = this.messages.get(conversation.id) ?? []
    const userMessage: StoredMessage = {
      id: randomUUID(),
      conversationId: conversation.id,
      role: 'USER',
      content: safeUserContent,
      language: input.reply.language,
      agent: null,
      providerStatus: null,
      generatedBy: null,
      modelVersion: null,
      toolSummary: null,
      dataSources: null,
      suggestedActions: null,
      synthetic: false,
      createdAt: timestamp.toISOString(),
    }
    const assistantMessage: StoredMessage = {
      id: randomUUID(),
      conversationId: conversation.id,
      role: 'ASSISTANT',
      content: input.reply.content,
      language: input.reply.language,
      agent: input.reply.agent,
      providerStatus: input.reply.provider.status,
      generatedBy: input.reply.generatedBy,
      modelVersion: input.reply.modelVersion,
      toolSummary: input.reply.toolSummary,
      dataSources: input.reply.dataSources,
      suggestedActions: input.reply.suggestedActions,
      synthetic: input.reply.synthetic,
      createdAt: timestamp.toISOString(),
    }
    list.push(userMessage, assistantMessage)
    this.messages.set(conversation.id, list)
    if (conversation.title === DEFAULT_TITLE) conversation.title = deriveTitle(safeUserContent)
    conversation.language = input.reply.language
    conversation.updatedAt = timestamp
    return { userMessage, assistantMessage }
  }
}
