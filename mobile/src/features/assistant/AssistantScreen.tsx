import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import { onlineOnly, useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { Field } from '../../components/ui/Field'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader, Screen, SectionHeader } from '../../components/ui/Screen'
import { errorText, formatDateTime } from '../../utils/format'
import VoiceControls, { type SpeakRequest } from './voice/VoiceControls.tsx'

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

type LanguageChoice = 'auto' | 'en' | 'hi' | 'mr'

const LANGUAGE_OPTIONS = [
  { label: 'Auto detect', value: 'auto' },
  { label: 'English', value: 'en' },
  { label: 'हिन्दी', value: 'hi' },
  { label: 'मराठी', value: 'mr' },
]

const ACTION_ROUTES: Record<string, string> = {
  sos: '/app/sos',
  home: '/app',
  privacy: '/app/privacy',
  facility: '/app/facility',
  inventory: '/app/inventory',
  verify: '/app/verify',
  users: '/app/users',
  admin: '/app/trustguard',
  requests: '/app/requests',
}

export default function AssistantScreen() {
  const router = useRouter()
  const { theme } = useTheme()
  const c = theme.colors
  const statusApi = useApi(() => apiFetch<{ assistant: AssistantStatus }>('/assistant/status'), [])
  const conversationsApi = useApi(() => apiFetch<{ items: ConversationSummary[] }>('/assistant/conversations?limit=20'), [])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [messageError, setMessageError] = useState('')
  const [draft, setDraft] = useState('')
  const [language, setLanguage] = useState<LanguageChoice>('auto')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<ConversationSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [speakReply, setSpeakReply] = useState(true)
  const [speakRequest, setSpeakRequest] = useState<SpeakRequest | null>(null)
  const speakReplyRef = useRef(true)

  const status = statusApi.data?.assistant ?? null
  const conversations = conversationsApi.data?.items ?? []
  const activeConversation = conversations.find(item => item.id === activeId) ?? null

  const openConversation = useCallback(async (id: string) => {
    setActiveId(id)
    setLoadingMessages(true)
    setMessageError('')
    setSendError('')
    try {
      const data = await apiFetch<ConversationDetailResponse>(`/assistant/conversations/${id}`)
      setMessages(data.messages)
    } catch (error) {
      setMessages([])
      setMessageError(errorText(error))
    } finally {
      setLoadingMessages(false)
    }
  }, [])

  useEffect(() => {
    if (activeId === null && conversationsApi.data && conversationsApi.data.items.length > 0 && !sending) {
      void openConversation(conversationsApi.data.items[0]!.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationsApi.data])

  function agentName(agentId: string | null): string {
    if (!agentId) return 'General Conversation Agent'
    return status?.agents.find(agent => agent.id === agentId)?.name ?? agentId
  }

  function startNewConversation() {
    if (sending) return
    setActiveId(null)
    setMessages([])
    setMessageError('')
    setSendError('')
    setDraft('')
  }

  async function sendMessage(textOverride?: string, options?: { fromVoice?: boolean }): Promise<boolean> {
    const text = (textOverride ?? draft).trim()
    if (!text || sending) return false
    setSending(true)
    setSendError('')
    try {
      const outcome = await onlineOnly(async () => {
        let targetId = activeId
        let created: ConversationSummary | null = null
        if (!targetId) {
          const createdResponse = await apiFetch<{ conversation: ConversationSummary }>('/assistant/conversations', {
            method: 'POST',
            body: language === 'auto' ? {} : { language },
          })
          created = createdResponse.conversation
          targetId = created.id
        }
        const reply = await apiFetch<SendMessageResponse>(`/assistant/conversations/${targetId}/messages`, {
          method: 'POST',
          body: { message: text, ...(language === 'auto' ? {} : { language }) },
        })
        return { created, reply }
      })
      if (outcome.created) {
        setActiveId(outcome.reply.conversation.id)
        setMessages([outcome.reply.userMessage, outcome.reply.assistantMessage])
      } else {
        setMessages(prev => [...prev, outcome.reply.userMessage, outcome.reply.assistantMessage])
      }
      if (!options?.fromVoice) setDraft('')
      await conversationsApi.refresh()
      if (options?.fromVoice && speakReplyRef.current && outcome.reply.assistantMessage.content.trim()) {
        setSpeakRequest({
          id: outcome.reply.assistantMessage.id,
          content: outcome.reply.assistantMessage.content,
          language: outcome.reply.assistantMessage.language,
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

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setSendError('')
    try {
      const targetId = deleteTarget.id
      await onlineOnly(() => apiFetch(`/assistant/conversations/${targetId}`, { method: 'DELETE' }))
      setDeleteTarget(null)
      if (activeId === targetId) {
        setActiveId(null)
        setMessages([])
        setMessageError('')
      }
      await conversationsApi.refresh()
    } catch (error) {
      setSendError(errorText(error))
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  const refreshing = statusApi.refreshing || conversationsApi.refreshing
  const onRefresh = () => {
    void statusApi.refresh()
    void conversationsApi.refresh()
    if (activeId) void openConversation(activeId)
  }

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        eyebrow="PULSE AI"
        title={status?.name ?? 'PULSE AI'}
        subtitle={status?.tagline ?? 'Your Intelligent Healthcare Coordination Assistant.'}
        right={status ? <StatusBadge status={status.provider.status} labelText={status.provider.status} /> : undefined}
      />

      {statusApi.loading && !status ? <LoadingState labelText="Loading PULSE AI status..." /> : null}
      {statusApi.error && !status ? <ErrorState message={errorText(statusApi.error)} onRetry={statusApi.reload} /> : null}
      {statusApi.error && status ? (
        <Banner tone="warning" title="Could not refresh assistant status" onRetry={() => void statusApi.refresh()}>
          {errorText(statusApi.error)}
        </Banner>
      ) : null}

      {status ? (
        <Banner
          tone={status.provider.status === 'CONFIGURED' ? 'info' : status.provider.status === 'DEGRADED' ? 'error' : 'warning'}
          title={`AI provider: ${status.provider.status}`}
        >
          {status.provider.message} PULSE AI reads only data your role allows. It cannot change records. It does not diagnose, prescribe or approve transfusions. Voice input and spoken replies use your device speech service when available; PULSE receives only text and never stores recordings.
        </Banner>
      ) : null}

      <Card padding={14}>
        <SectionHeader
          title="Conversations"
          subtitle="Private to your account. Delete removes the chat from the server."
          actionLabel="New chat"
          icon="add"
          onAction={startNewConversation}
        />
        {conversationsApi.loading && !conversationsApi.data ? <LoadingState labelText="Loading conversations..." /> : null}
        {conversationsApi.error && !conversationsApi.data ? <ErrorState message={errorText(conversationsApi.error)} onRetry={conversationsApi.reload} /> : null}
        {conversationsApi.data && conversations.length === 0 ? (
          <View style={{ marginTop: 10 }}>
            <EmptyState
              icon="chatbubbles-outline"
              title="No saved conversations"
              message="Start a new chat or tap a starter prompt below. PULSE AI answers from fixed rules and live backend data unless an AI provider is configured."
            />
          </View>
        ) : null}
        {conversationsApi.error && conversationsApi.data ? (
          <View style={{ marginTop: 10 }}>
            <Banner tone="warning" title="Could not refresh conversations" onRetry={() => void conversationsApi.refresh()}>
              {errorText(conversationsApi.error)}
            </Banner>
          </View>
        ) : null}
        <View style={{ gap: 8, marginTop: 10 }}>
          {conversations.map(conversation => {
            const active = activeId === conversation.id
            return (
              <View
                key={conversation.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  borderWidth: 1,
                  borderColor: active ? c.primary : c.border,
                  backgroundColor: active ? c.primarySoft : c.surface,
                  borderRadius: theme.radius.md,
                  padding: 10,
                }}
              >
                <Pressable
                  style={{ flex: 1, gap: 2 }}
                  onPress={() => void openConversation(conversation.id)}
                  disabled={sending || loadingMessages}
                  accessibilityRole="button"
                  accessibilityLabel={`Open conversation ${conversation.title}`}
                >
                  <AppText variant="smallStrong" numberOfLines={1}>
                    {conversation.title}
                  </AppText>
                  <AppText variant="caption" color="muted" numberOfLines={1}>
                    {conversation.messageCount ?? 0} message(s) · {conversation.language.toUpperCase()} · {formatDateTime(conversation.updatedAt)}
                  </AppText>
                </Pressable>
                <Pressable
                  onPress={() => setDeleteTarget(conversation)}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete conversation ${conversation.title}`}
                  hitSlop={8}
                  style={{ padding: 6 }}
                >
                  <Ionicons name="trash-outline" size={17} color={c.critical} />
                </Pressable>
              </View>
            )
          })}
        </View>
      </Card>

      <Card padding={14}>
        <SectionHeader
          title={activeConversation?.title ?? 'New conversation'}
          subtitle={activeId ? 'Read-only tools · answers use your role permissions' : 'Type a message or tap a starter prompt to begin.'}
        />
        {loadingMessages ? (
          <View style={{ marginTop: 10 }}>
            <LoadingState labelText="Loading conversation..." />
          </View>
        ) : null}
        {messageError ? (
          <View style={{ marginTop: 10 }}>
            <ErrorState message={messageError} onRetry={activeId ? () => void openConversation(activeId) : undefined} />
          </View>
        ) : null}
        {!loadingMessages && !messageError && messages.length === 0 ? (
          <View style={{ marginTop: 10 }}>
            <EmptyState
              icon="sparkles-outline"
              title="Start a conversation"
              message="Ask about your authorized SOS requests, verified hospitals, donation offers, donor profile, inventory alerts, network availability or transfers. PULSE AI cannot change records."
            />
          </View>
        ) : null}
        <View style={{ gap: 10, marginTop: 10 }}>
          {messages.map(message => {
            const tools = message.toolSummary ?? []
            const sources = message.dataSources ?? []
            const actions = message.suggestedActions ?? []
            const isUser = message.role === 'USER'
            return (
              <View
                key={message.id}
                style={{
                  gap: 6,
                  borderRadius: theme.radius.md,
                  borderWidth: 1,
                  borderColor: isUser ? c.primary : c.border,
                  backgroundColor: isUser ? c.primarySoft : c.surfaceMuted,
                  padding: 12,
                  alignSelf: isUser ? 'flex-end' : 'stretch',
                  maxWidth: isUser ? '94%' : '100%',
                }}
              >
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <AppText variant="caption" color="secondary" style={{ fontFamily: 'DMSans_700Bold' }}>
                    {isUser ? 'You' : 'PULSE AI'}
                  </AppText>
                  {isUser ? null : (
                    <>
                      <StatusBadge status={message.providerStatus ?? 'UNKNOWN'} labelText={message.providerStatus ?? 'UNKNOWN'} />
                      <AppText variant="caption" color="muted">
                        {agentName(message.agent)} · {message.generatedBy === 'LLM' ? 'AI-composed from live data' : 'Fixed rules + live data'}
                      </AppText>
                      <Pressable
                        onPress={() =>
                          setSpeakRequest({
                            id: message.id,
                            content: message.content,
                            language: message.language,
                            nonce: Date.now(),
                          })
                        }
                        disabled={!message.content.trim()}
                        accessibilityRole="button"
                        accessibilityLabel="Read this reply aloud"
                        hitSlop={8}
                        style={{ padding: 4 }}
                      >
                        <Ionicons name="volume-medium-outline" size={16} color={c.primary} />
                      </Pressable>
                    </>
                  )}
                </View>
                <AppText variant="small" style={{ lineHeight: 19 }} selectable>
                  {message.content}
                </AppText>
                {tools.length > 0 ? (
                  <View style={{ gap: 3 }}>
                    {tools.map(tool => (
                      <AppText key={tool.tool} variant="caption" color={tool.ok ? 'success' : 'critical'}>
                        Tool: {tool.tool} · {tool.ok ? 'ok' : tool.errorCode ?? 'error'}
                      </AppText>
                    ))}
                  </View>
                ) : null}
                {sources.length > 0 ? (
                  <AppText variant="caption" color="muted">
                    Source: {sources.map(source => source.tool).join(', ')} · Data as of {formatDateTime(sources[0]?.asOf ?? message.createdAt)}
                  </AppText>
                ) : null}
                {actions.length > 0 ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
                    {actions.map(action => (
                      <Button
                        key={`${action.target}-${action.label}`}
                        label={action.label}
                        size="sm"
                        variant="secondary"
                        icon="arrow-forward-outline"
                        onPress={() => {
                          const route = ACTION_ROUTES[action.target]
                          if (route) router.push(route as never)
                        }}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            )
          })}
          {sending ? <LoadingState labelText="PULSE AI is checking authorized data..." /> : null}
        </View>
      </Card>

      <Card padding={14}>
        <SectionHeader title="Message PULSE AI" subtitle="Type or use voice. Send checks authorized backend tools; nothing is written to your records." />
        <View style={{ gap: 10, marginTop: 10 }}>
          <Field
            label="Your message"
            value={draft}
            onChangeText={setDraft}
            placeholder="Ask about your authorized requests, hospitals, inventory or donor profile..."
            multiline
            maxLength={2000}
            editable={!sending}
            helper={`${draft.trim().length}/2000`}
          />
          <SelectChips
            label="Reply language"
            options={LANGUAGE_OPTIONS}
            value={language}
            onChange={value => setLanguage(value as LanguageChoice)}
            scroll
          />
          {sendError ? (
            <Banner tone="error" title="Message not sent">
              {sendError}
            </Banner>
          ) : null}
          <Button
            label={sending ? 'Sending...' : 'Send message'}
            icon="send"
            loading={sending}
            disabled={draft.trim().length === 0 || sending}
            onPress={() => void sendMessage()}
            fullWidth
          />
        </View>
        {status && status.suggestedPrompts.length > 0 ? (
          <View style={{ marginTop: 12, gap: 8 }}>
            <AppText variant="label" color="secondary">
              Starter prompts
            </AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {status.suggestedPrompts.map(prompt => (
                <Pressable
                  key={prompt}
                  disabled={sending}
                  onPress={() => void sendMessage(prompt)}
                  accessibilityRole="button"
                  accessibilityLabel={`Send prompt: ${prompt}`}
                  style={{
                    borderWidth: 1,
                    borderColor: c.border,
                    borderRadius: 999,
                    paddingHorizontal: 11,
                    paddingVertical: 7,
                    backgroundColor: c.surfaceMuted,
                    opacity: sending ? 0.6 : 1,
                  }}
                >
                  <AppText variant="caption" color="secondary">
                    {prompt}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </Card>

      <VoiceControls
        language={language}
        onLanguageChange={value => setLanguage(value as LanguageChoice)}
        disabled={sending || loadingMessages}
        onTranscriptionSubmit={text => sendMessage(text, { fromVoice: true })}
        speakReply={speakReply}
        onSpeakReplyChange={value => {
          setSpeakReply(value)
          speakReplyRef.current = value
        }}
        speakRequest={speakRequest}
        privacyNotice={status?.voice?.privacyNotice}
      />

      <SafetyNote>
        PULSE AI cannot create or change records in this version. It does not diagnose, prescribe medicine, approve transfusions or decide final donor eligibility. For an emergency, contact local emergency services or a qualified doctor.
      </SafetyNote>

      <ConfirmSheet
        visible={deleteTarget !== null}
        title="Delete this conversation?"
        message="The conversation and its messages are removed from the server for your account only. This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      >
        {deleteTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">{deleteTarget.title}</AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              {deleteTarget.messageCount ?? 0} message(s) · {deleteTarget.language.toUpperCase()}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>
    </Screen>
  )
}
