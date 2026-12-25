import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Plus, RefreshCw, Send, ShieldCheck, Trash2, Volume2 } from 'lucide-react'
import { apiFetch, type UserPublic } from '../../api/client.ts'
import type { AppView, Navigate, NavigateOptions } from '../../layout/navigation.ts'
import VoicePanel, { type SpeakRequest } from './VoicePanel.tsx'

interface ProviderStatus {
  status: 'NOT_CONFIGURED' | 'CONFIGURED' | 'DEGRADED'
  configured: boolean
  provider: string
  model: string | null
  message: string
}

interface AgentSummary {
  id: string
  code: string
  name: string
  description: string
  available: boolean
}

interface VoiceSummaryInfo {
  mode: string
  message: string
  privacyNotice: string
  languages: string[]
  limits: { maxRecordingMs: number; maxTranscriptChars: number; maxSpeechChars: number }
  providers: {
    stt: { status: string; configured: boolean; message: string }
    tts: { status: string; configured: boolean; message: string }
  }
}

interface AssistantStatus {
  name: string
  tagline: string
  provider: ProviderStatus
  agents: AgentSummary[]
  suggestedPrompts: string[]
  languages: string[]
  voice?: VoiceSummaryInfo
  capabilities: { text: boolean; conversationHistory: boolean; writeActions: boolean; voice: boolean; providerIndependent: boolean }
}

interface ConversationSummary {
  id: string
  title: string
  language: string
  workspace: string | null
  createdAt: string
  updatedAt: string
  lastMessage?: string | null
  messageCount?: number
}

interface ToolSummary {
  tool: string
  ok: boolean
  durationMs: number
  errorCode?: string
}

interface DataSource {
  tool: string
  source: string
  asOf: string
  ok: boolean
}

interface SuggestedAction {
  label: string
  target: string
  description?: string
}

interface AssistantMessage {
  id: string
  conversationId: string
  role: 'USER' | 'ASSISTANT' | 'SYSTEM'
  content: string
  language: string
  agent: string | null
  providerStatus: string | null
  generatedBy: string | null
  modelVersion: string | null
  toolSummary: ToolSummary[] | null
  dataSources: DataSource[] | null
  suggestedActions: SuggestedAction[] | null
  synthetic: boolean
  createdAt: string
}

interface ConversationDetailResponse {
  conversation: ConversationSummary
  messages: AssistantMessage[]
}

interface SendMessageResponse {
  conversation: ConversationSummary
  userMessage: AssistantMessage
  assistantMessage: AssistantMessage
}

type LanguageChoice = '' | 'en' | 'hi' | 'mr'

const NAV_TARGETS: Record<string, { view: AppView; options?: NavigateOptions }> = {
  sos: { view: 'requests', options: { create: true } },
  home: { view: 'overview' },
  privacy: { view: 'donor' },
  facility: { view: 'facilities' },
  inventory: { view: 'facilities' },
  verify: { view: 'admin' },
  users: { view: 'admin' },
  admin: { view: 'admin' },
  requests: { view: 'requests' },
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Something went wrong. Try again.'
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

function providerChipClass(status: string | null): string {
  if (status === 'CONFIGURED') return 'live-chip ok'
  if (status === 'DEGRADED') return 'live-chip bad'
  if (status === 'NOT_CONFIGURED') return 'live-chip warn'
  return 'live-chip'
}

export default function AssistantLive({ user, onNavigate }: { user: UserPublic; onNavigate: Navigate }) {
  const [status, setStatus] = useState<AssistantStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [statusError, setStatusError] = useState('')
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [draft, setDraft] = useState('')
  const [language, setLanguage] = useState<LanguageChoice>('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [speakReply, setSpeakReply] = useState(true)
  const [speakRequest, setSpeakRequest] = useState<SpeakRequest | null>(null)
  const speakReplyRef = useRef(true)
  const messageEndRef = useRef<HTMLDivElement | null>(null)

  const loadStatus = useCallback(async () => {
    setStatusLoading(true)
    setStatusError('')
    try {
      const data = await apiFetch<{ assistant: AssistantStatus }>('/assistant/status')
      setStatus(data.assistant)
    } catch (error) {
      setStatusError(errorText(error))
    } finally {
      setStatusLoading(false)
    }
  }, [])

  const loadConversations = useCallback(async () => {
    setListLoading(true)
    setListError('')
    try {
      const data = await apiFetch<{ items: ConversationSummary[] }>('/assistant/conversations?limit=20')
      setConversations(data.items)
    } catch (error) {
      setListError(errorText(error))
    } finally {
      setListLoading(false)
    }
  }, [])

  const openConversation = useCallback(async (id: string) => {
    setActiveId(id)
    setDetailLoading(true)
    setDetailError('')
    setSendError('')
    setConfirmDeleteId(null)
    try {
      const data = await apiFetch<ConversationDetailResponse>(`/assistant/conversations/${id}`)
      setMessages(data.messages)
    } catch (error) {
      setMessages([])
      setDetailError(errorText(error))
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus()
    void loadConversations()
  }, [loadStatus, loadConversations])

  useEffect(() => {
    if (messageEndRef.current) messageEndRef.current.scrollIntoView({ block: 'end' })
  }, [messages, sending])

  const agentNames = useMemo(() => {
    const map: Record<string, string> = {}
    for (const agent of status?.agents ?? []) map[agent.id] = agent.name
    return map
  }, [status])

  async function startNewConversation() {
    if (sending) return
    setActiveId(null)
    setMessages([])
    setDetailError('')
    setSendError('')
    setConfirmDeleteId(null)
    setDraft('')
  }

  async function sendMessage(textOverride?: string, options?: { fromVoice?: boolean }): Promise<boolean> {
    const text = (textOverride ?? draft).trim()
    if (!text || sending) return false
    setSendError('')
    setSending(true)
    const previousActiveId = activeId
    try {
      let conversationId = previousActiveId
      let created: ConversationSummary | null = null
      if (!conversationId) {
        const result = await apiFetch<{ conversation: ConversationSummary }>('/assistant/conversations', {
          method: 'POST',
          body: { ...(language ? { language } : {}) },
        })
        created = result.conversation
        conversationId = created.id
      }
      const reply = await apiFetch<SendMessageResponse>(`/assistant/conversations/${conversationId}/messages`, {
        method: 'POST',
        body: { message: text, ...(language ? { language } : {}) },
      })
      if (created) {
        setConversations(prev => [reply.conversation, ...prev.filter(item => item.id !== reply.conversation.id)])
        setMessages([reply.userMessage, reply.assistantMessage])
      } else {
        setConversations(prev => [reply.conversation, ...prev.filter(item => item.id !== reply.conversation.id)])
        setMessages(prev => [...prev, reply.userMessage, reply.assistantMessage])
      }
      setActiveId(reply.conversation.id)
      if (!options?.fromVoice) setDraft('')
      if (options?.fromVoice && speakReplyRef.current && reply.assistantMessage.content.trim()) {
        setSpeakRequest({
          id: reply.assistantMessage.id,
          content: reply.assistantMessage.content,
          language: reply.assistantMessage.language,
          nonce: Date.now(),
        })
      }
      return true
    } catch (error) {
      setSendError(errorText(error))
      return false
    } finally {
      setSending(false)
    }
  }

  async function deleteConversation(id: string) {
    setDeletingId(id)
    setListError('')
    setSendError('')
    try {
      await apiFetch(`/assistant/conversations/${id}`, { method: 'DELETE' })
      setConversations(prev => prev.filter(item => item.id !== id))
      if (activeId === id) {
        setActiveId(null)
        setMessages([])
        setDetailError('')
      }
      setConfirmDeleteId(null)
    } catch (error) {
      setListError(errorText(error))
    } finally {
      setDeletingId(null)
    }
  }

  function runSuggestedAction(action: SuggestedAction) {
    const destination = NAV_TARGETS[action.target] ?? { view: 'overview' as AppView }
    onNavigate(destination.view, destination.options)
  }

  return (
    <div className="assistant-live">
      <div className="page-header">
        <div>
          <small>PULSE AI · {status?.provider.status ?? 'LOADING'}</small>
          <h1>{status?.name ?? 'PULSE AI'}</h1>
          <p>{status?.tagline ?? 'Your Intelligent Healthcare Coordination Assistant.'}</p>
        </div>
        <span className={`live-chip ${status?.provider.status === 'CONFIGURED' ? 'ok' : status?.provider.status === 'DEGRADED' ? 'bad' : 'warn'}`}>
          {status?.provider.status ?? 'Loading'}
        </span>
      </div>

      {statusError ? (
        <div className="state-box error">
          <strong>Could not load PULSE AI status</strong>
          <span>{statusError}</span>
          <button className="outline" type="button" onClick={() => void loadStatus()}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      ) : null}

      {statusLoading && !status ? <div className="state-box">Loading assistant status...</div> : null}

      {status ? (
        <div className={`banner-live ${status.provider.status === 'CONFIGURED' ? '' : 'warn'}`}>
          <ShieldCheck size={16} />
          <span>
            {status.provider.message} PULSE AI reads only data your role allows. It cannot change records. It does not diagnose, prescribe or approve transfusions. Voice input and spoken replies use your browser or device speech service when available; PULSE receives only text and never stores recordings.
          </span>
        </div>
      ) : null}

      <div className="assistant-layout">
        <aside className="assistant-sidebar">
          <div className="live-card">
            <div className="assistant-sidebar-head">
              <h2>Conversations</h2>
              <button className="outline" type="button" onClick={() => void startNewConversation()} disabled={sending}>
                <Plus size={13} /> New
              </button>
            </div>
            {listLoading && conversations.length === 0 ? <div className="state-box">Loading conversations...</div> : null}
            {listError ? (
              <div className="state-box error">
                <strong>Conversation list failed</strong>
                <span>{listError}</span>
                <button className="outline" type="button" onClick={() => void loadConversations()}>
                  <RefreshCw size={13} /> Retry
                </button>
              </div>
            ) : null}
            {!listLoading && !listError && conversations.length === 0 ? (
              <p className="live-muted">No saved conversations yet. Start a new chat or tap a starter prompt.</p>
            ) : null}
            <div className="assistant-conversations">
              {conversations.map(conversation => (
                <div key={conversation.id} className={`assistant-conv ${activeId === conversation.id ? 'active' : ''}`}>
                  <button
                    className="assistant-conv-main"
                    type="button"
                    onClick={() => void openConversation(conversation.id)}
                    disabled={sending || detailLoading}
                    aria-current={activeId === conversation.id ? 'true' : undefined}
                  >
                    <strong>{conversation.title}</strong>
                    <small>
                      {conversation.messageCount ?? 0} message(s) · {conversation.language.toUpperCase()} · {formatTime(conversation.updatedAt)}
                    </small>
                  </button>
                  {confirmDeleteId === conversation.id ? (
                    <div className="assistant-conv-confirm">
                      <span>Delete this chat?</span>
                      <button className="outline" type="button" onClick={() => void deleteConversation(conversation.id)} disabled={deletingId === conversation.id}>
                        {deletingId === conversation.id ? 'Deleting...' : 'Confirm delete'}
                      </button>
                      <button className="outline" type="button" onClick={() => setConfirmDeleteId(null)} disabled={deletingId === conversation.id}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      className="assistant-conv-delete"
                      type="button"
                      aria-label={`Delete conversation ${conversation.title}`}
                      onClick={() => setConfirmDeleteId(conversation.id)}
                      disabled={sending}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <p className="live-note">Conversations are private to your account. Delete removes the conversation from the server.</p>
          </div>

          {status ? (
            <div className="live-card">
              <h2>Specialist agents</h2>
              <div className="assistant-agents">
                {status.agents.map(agent => (
                  <div key={agent.id} className="assistant-agent">
                    <span className={`live-chip ${agent.available ? 'ok' : ''}`}>{agent.code}</span>
                    <span>
                      <strong>{agent.name}</strong>
                      <small>{agent.available ? agent.description : 'Limited by your current role. Ask an administrator for access.'}</small>
                    </span>
                  </div>
                ))}
              </div>
              <p className="live-note">Default answer mode: fixed rules plus live backend data. An external AI provider is used only when the server has one configured.</p>
            </div>
          ) : null}
        </aside>

        <section className="live-card assistant-chat" aria-label="PULSE AI conversation">
          <div className="live-card-head">
            <div>
              <h2><Bot size={17} /> {activeId ? conversations.find(item => item.id === activeId)?.title ?? 'Conversation' : 'New conversation'}</h2>
              <p className="live-muted">
                Signed in as {user.fullName}. Answers use only data your role allows.
              </p>
            </div>
            <span className="live-chip info">Read-only tools</span>
          </div>

          <div className="assistant-messages" aria-live="polite">
            {detailLoading ? <div className="state-box">Loading conversation...</div> : null}
            {detailError ? (
              <div className="state-box error">
                <strong>Could not load conversation</strong>
                <span>{detailError}</span>
                {activeId ? (
                  <button className="outline" type="button" onClick={() => void openConversation(activeId)}>
                    <RefreshCw size={13} /> Retry
                  </button>
                ) : null}
              </div>
            ) : null}
            {!detailLoading && !detailError && messages.length === 0 ? (
              <div className="state-box">
                <strong>Start a conversation</strong>
                <span>
                  PULSE AI can look up your authorized SOS requests, verified hospitals, donation offers, donor profile, inventory alerts, network availability and more. It cannot change records.
                </span>
              </div>
            ) : null}
            {messages.map(message => {
              const tools = message.toolSummary ?? []
              const sources = message.dataSources ?? []
              const actions = message.suggestedActions ?? []
              return (
                <div key={message.id} className={`assistant-msg ${message.role === 'USER' ? 'user' : 'assistant'}`}>
                  <div className="assistant-msg-meta">
                    <strong>{message.role === 'USER' ? 'You' : 'PULSE AI'}</strong>
                    {message.role === 'ASSISTANT' ? (
                      <>
                        <span className="live-chip">{message.agent ? agentNames[message.agent] ?? message.agent : 'general'}</span>
                        <span className={providerChipClass(message.providerStatus)}>{message.providerStatus ?? 'UNKNOWN'}</span>
                        <span className="live-chip info">{message.generatedBy === 'LLM' ? 'AI-composed from live data' : 'Fixed rules + live data'}</span>
                        <button
                          type="button"
                          className="assistant-msg-speak"
                          aria-label="Read this reply aloud"
                          title="Read this reply aloud"
                          disabled={!message.content.trim()}
                          onClick={() =>
                            setSpeakRequest({
                              id: message.id,
                              content: message.content,
                              language: message.language,
                              nonce: Date.now(),
                            })
                          }
                        >
                          <Volume2 size={13} />
                        </button>
                      </>
                    ) : null}
                    <small>{formatTime(message.createdAt)}</small>
                  </div>
                  <div className="assistant-msg-body">{message.content}</div>
                  {tools.length > 0 ? (
                    <div className="assistant-tool-row">
                      {tools.map(tool => (
                        <span key={tool.tool} className={`live-chip ${tool.ok ? 'ok' : 'bad'}`}>
                          {tool.tool} · {tool.ok ? 'ok' : tool.errorCode ?? 'error'}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {sources.length > 0 ? (
                    <p className="live-note">
                      Source: {sources.map(source => source.tool).join(', ')} · Data as of {formatTime(sources[0]?.asOf ?? message.createdAt)}
                    </p>
                  ) : null}
                  {actions.length > 0 ? (
                    <div className="assistant-actions">
                      {actions.map(action => (
                        <button key={`${action.target}-${action.label}`} className="outline" type="button" onClick={() => runSuggestedAction(action)} title={action.description}>
                          {action.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
            {sending ? <div className="state-box">PULSE AI is checking authorized data...</div> : null}
            <div ref={messageEndRef} />
          </div>

          {sendError ? (
            <div className="state-box error">
              <strong>Message not sent</strong>
              <span>{sendError}</span>
            </div>
          ) : null}

          <VoicePanel
            language={language === '' ? 'auto' : language}
            onLanguageChange={value => setLanguage(value === 'auto' ? '' : value)}
            disabled={sending || detailLoading}
            onTranscriptionSubmit={text => sendMessage(text, { fromVoice: true })}
            speakReply={speakReply}
            onSpeakReplyChange={value => {
              setSpeakReply(value)
              speakReplyRef.current = value
            }}
            speakRequest={speakRequest}
            privacyNotice={status?.voice?.privacyNotice}
            maxRecordingMs={status?.voice?.limits.maxRecordingMs}
            maxTranscriptChars={status?.voice?.limits.maxTranscriptChars}
          />

          {status && status.suggestedPrompts.length > 0 ? (
            <div className="assistant-suggestions">
              <span className="live-muted">Starter prompts</span>
              <div className="segmented">
                {status.suggestedPrompts.map(prompt => (
                  <button key={prompt} type="button" disabled={sending} onClick={() => void sendMessage(prompt)}>
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <form
            className="assistant-composer"
            onSubmit={event => {
              event.preventDefault()
              void sendMessage()
            }}
          >
            <label className="assistant-composer-field">
              <span>Message PULSE AI</span>
              <textarea
                value={draft}
                onChange={event => setDraft(event.target.value)}
                placeholder="Ask about your authorized requests, hospitals, inventory or donor profile..."
                maxLength={2000}
                rows={3}
                disabled={sending}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    void sendMessage()
                  }
                }}
              />
            </label>
            <div className="assistant-composer-row">
              <label className="assistant-language">
                <span>Reply language</span>
                <select value={language} onChange={event => setLanguage(event.target.value as LanguageChoice)} disabled={sending} aria-label="Reply language">
                  <option value="">Auto detect</option>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                  <option value="mr">मराठी (Marathi)</option>
                </select>
              </label>
              <span className="live-muted">{draft.trim().length}/2000</span>
              <button className="primary" type="submit" disabled={sending || draft.trim().length === 0}>
                <Send size={14} /> {sending ? 'Sending...' : 'Send'}
              </button>
            </div>
            <p className="live-note">
              PULSE AI cannot create or change records in this version. It does not diagnose, prescribe medicine, approve transfusions or decide final donor eligibility. For an emergency, contact local emergency services or a qualified doctor.
            </p>
          </form>
        </section>
      </div>
    </div>
  )
}
