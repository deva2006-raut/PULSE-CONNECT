import type { ZodType } from 'zod'
import type { RequestMeta } from '../../lib/requestMeta.ts'

export interface AssistantActor {
  userId: string
  roles: string[]
  permissions: string[]
}

export type AgentId = 'general' | 'emergency' | 'hospital' | 'blood_bank' | 'donor' | 'network' | 'admin'

export type SupportedLanguage = 'en' | 'hi' | 'mr'

export interface AgentDefinition {
  id: AgentId
  code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'
  name: string
  description: string
  allowedTools: string[]
  defaultTool: string
  /** Any one of these permissions makes the agent's data tools available. Empty means every signed-in user. */
  requiredPermissions: string[]
}

export interface ToolMetadata {
  name: string
  description: string
  agent: AgentId
  requiredPermission: string | null
  readOnly: true
  timeoutMs: number
}

export interface ToolContext {
  meta: RequestMeta
  conversationId?: string
}

export interface ToolDefinition {
  name: string
  description: string
  agent: AgentId
  requiredPermission: string | null
  readOnly: true
  timeoutMs?: number
  inputSchema: ZodType
  handler: (actor: AssistantActor, input: unknown, context: ToolContext) => Promise<unknown>
}

export interface ToolErrorInfo {
  code: string
  message: string
}

export interface ToolResult {
  tool: string
  ok: boolean
  data?: unknown
  source: string
  asOf: string
  durationMs: number
  error?: ToolErrorInfo
}

export interface ToolSummary {
  tool: string
  ok: boolean
  durationMs: number
  errorCode?: string
}

export interface DataSource {
  tool: string
  source: string
  asOf: string
  ok: boolean
}

export interface SuggestedAction {
  label: string
  target: string
  description?: string
}

export type GeneratedBy = 'LLM' | 'DETERMINISTIC'

export type ProviderState = 'NOT_CONFIGURED' | 'CONFIGURED' | 'DEGRADED'

export interface ProviderStatus {
  status: ProviderState
  configured: boolean
  provider: string
  model: string | null
  message: string
  usage?: ProviderUsage
}

export interface ProviderUsage {
  requests: number
  successes: number
  failures: number
  promptTokens: number
  completionTokens: number
  lastRequestAt: string | null
}

export interface AssistantHistoryMessage {
  role: 'USER' | 'ASSISTANT' | 'SYSTEM'
  content: string
  agent?: string | null
  language?: string | null
  createdAt?: string
}

export interface AssistantTraceStep {
  step: 'safety' | 'routing' | 'planning' | 'tool' | 'composition' | 'validation'
  outcome: string
  agent?: AgentId
  tool?: string
  durationMs?: number
}

export interface AssistantSafety {
  blocked: boolean
  category?: string
  guidance?: string
}

export interface AssistantReply {
  content: string
  language: SupportedLanguage
  agent: AgentId
  agentName: string
  intent: string
  generatedBy: GeneratedBy
  provider: ProviderStatus
  modelVersion: string | null
  toolSummary: ToolSummary[]
  dataSources: DataSource[]
  suggestedActions: SuggestedAction[]
  safety: AssistantSafety
  injectionDetected: boolean
  policyAdjusted: boolean
  synthetic: boolean
  asOf: string
  trace: AssistantTraceStep[]
}

export interface AssistantAuditEntry {
  actorId: string
  actorRole: string | null
  action: string
  entityType: string
  entityId?: string | null
  metadata: Record<string, unknown>
}

export type AssistantAuditFn = (entry: AssistantAuditEntry) => Promise<void>

export function emptyRequestMeta(): RequestMeta {
  return { ipHash: null, userAgent: null, traceId: null }
}
