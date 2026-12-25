import { Router, type Request, type RequestHandler } from 'express'
import { env } from '../../config/env.ts'
import type { Prisma, PrismaClient } from '../../generated/prisma/client.ts'
import { AppError, notFound } from '../../lib/errors.ts'
import { requestMeta } from '../../lib/requestMeta.ts'
import { parseInput } from '../../lib/validation.ts'
import { createAuthenticate } from '../../middleware/auth.ts'
import { createRateLimiter } from '../../middleware/rateLimit.ts'
import { safeAudit } from '../users/service.ts'
import { createPrismaConversationStore, type ConversationStore } from './conversations.ts'
import { AssistantEngine } from './engine.ts'
import { createProvider, type LlmProvider } from './provider.ts'
import { createDefaultToolRegistry } from './tools.ts'
import { conversationIdParamSchema, createConversationSchema, listConversationsQuerySchema, sendMessageSchema } from './schemas.ts'
import type { AssistantActor, AssistantAuditEntry, AssistantHistoryMessage } from './types.ts'
import { getVoiceSummary } from './voice.ts'

export interface AssistantRouterDeps {
  client: PrismaClient
  // Per-user AI message limit: `false` turns it off, or override window/limit.
  rateLimit?: { windowMs?: number; limit?: number } | false
  provider?: LlmProvider
  store?: ConversationStore
  engine?: AssistantEngine
  authenticate?: RequestHandler
  audit?: (entry: AssistantAuditEntry) => Promise<void>
  now?: () => Date
}

function currentActor(req: Request): AssistantActor {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.')
  return { userId: req.auth.userId, roles: req.auth.roles, permissions: req.auth.permissions }
}

export function createAssistantRouter(deps: AssistantRouterDeps): Router {
  const { client } = deps
  const router = Router()
  const authenticate = deps.authenticate ?? createAuthenticate(client)
  const store = deps.store ?? createPrismaConversationStore(client)
  const provider = deps.provider ?? createProvider(process.env)
  const registry = createDefaultToolRegistry(client, { defaultTimeoutMs: env.AI_TOOL_TIMEOUT_MS })
  const audit =
    deps.audit ??
    (async (entry: AssistantAuditEntry) => {
      await safeAudit(client, {
        actorId: entry.actorId,
        actorRole: entry.actorRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        metadata: entry.metadata as Prisma.InputJsonValue,
      })
    })
  const engine =
    deps.engine ??
    new AssistantEngine({
      tools: registry,
      provider,
      audit,
      contextMessages: env.AI_CONTEXT_MESSAGES,
      ...(deps.now ? { now: deps.now } : {}),
    })

  const messageLimiter: RequestHandler =
    deps.rateLimit === false
      ? (_req, _res, next) => next()
      : createRateLimiter({
          windowMs: deps.rateLimit?.windowMs ?? 60 * 60 * 1000,
          limit: deps.rateLimit?.limit ?? env.AI_RATE_LIMIT_PER_HOUR,
          keyGenerator: req => req.auth?.userId ?? 'anonymous',
        })

  router.use(authenticate)

  router.get('/status', (req, res) => {
    res.json({ assistant: engine.getStatus(currentActor(req)) })
  })

  // Read-only voice capability report. No audio is accepted or returned by this API.
  router.get('/voice/status', (req, res) => {
    currentActor(req)
    res.json({ voice: getVoiceSummary() })
  })

  router.get('/conversations', async (req, res) => {
    const query = parseInput(listConversationsQuerySchema, { ...req.query })
    const actor = currentActor(req)
    res.json({ items: await store.list(actor.userId, query.limit) })
  })

  router.post('/conversations', async (req, res) => {
    const input = parseInput(createConversationSchema, req.body ?? {})
    const actor = currentActor(req)
    const conversation = await store.create(actor.userId, input)
    await audit({
      actorId: actor.userId,
      actorRole: actor.roles[0] ?? null,
      action: 'AI_CONVERSATION_CREATED',
      entityType: 'AiConversation',
      entityId: conversation.id,
      metadata: { language: conversation.language, workspace: conversation.workspace },
    })
    res.status(201).json({ conversation })
  })

  router.get('/conversations/:id', async (req, res) => {
    const { id } = parseInput(conversationIdParamSchema, req.params)
    const actor = currentActor(req)
    const detail = await store.get(actor.userId, id, env.AI_CONTEXT_MESSAGES * 4)
    if (!detail) throw notFound('Conversation not found')
    res.json({ conversation: detail.conversation, messages: detail.messages })
  })

  router.delete('/conversations/:id', async (req, res) => {
    const { id } = parseInput(conversationIdParamSchema, req.params)
    const actor = currentActor(req)
    const deleted = await store.delete(actor.userId, id)
    if (!deleted) throw notFound('Conversation not found')
    await audit({
      actorId: actor.userId,
      actorRole: actor.roles[0] ?? null,
      action: 'AI_CONVERSATION_DELETED',
      entityType: 'AiConversation',
      entityId: id,
      metadata: {},
    })
    res.json({ status: 'deleted' })
  })

  router.post('/conversations/:id/messages', messageLimiter, async (req, res) => {
    const { id } = parseInput(conversationIdParamSchema, req.params)
    const input = parseInput(sendMessageSchema, req.body ?? {})
    const actor = currentActor(req)
    const detail = await store.get(actor.userId, id, env.AI_CONTEXT_MESSAGES)
    if (!detail) throw notFound('Conversation not found')

    const history: AssistantHistoryMessage[] = detail.messages.map(message => ({
      role: message.role,
      content: message.content,
      ...(message.agent ? { agent: message.agent } : {}),
      language: message.language,
      createdAt: message.createdAt,
    }))

    const started = Date.now()
    const reply = await engine.respond({
      actor,
      message: input.message,
      ...(input.language ? { language: input.language } : {}),
      history,
      conversationId: id,
      meta: requestMeta(req),
    })
    const exchange = await store.appendExchange({
      conversationId: id,
      userId: actor.userId,
      userContent: input.message,
      reply,
    })
    await audit({
      actorId: actor.userId,
      actorRole: actor.roles[0] ?? null,
      action: 'AI_MESSAGE_SENT',
      entityType: 'AiConversation',
      entityId: id,
      metadata: {
        agent: reply.agent,
        providerStatus: reply.provider.status,
        generatedBy: reply.generatedBy,
        toolNames: reply.toolSummary.map(tool => tool.tool),
        safetyBlocked: reply.safety.blocked,
        injectionDetected: reply.injectionDetected,
        policyAdjusted: reply.policyAdjusted,
        durationMs: Date.now() - started,
      },
    })
    const updated = await store.get(actor.userId, id, 1)
    res.status(201).json({
      conversation: updated?.conversation ?? detail.conversation,
      userMessage: exchange.userMessage,
      assistantMessage: exchange.assistantMessage,
      trace: reply.trace,
    })
  })

  return router
}
