import { useState } from 'react'
import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet, PromptSheet } from '../../components/ui/ConfirmSheet'
import { SelectChips } from '../../components/ui/SelectChips'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { errorText, formatDate, label } from '../../utils/format'

interface TrustGuardFlag {
  id: string
  rule: string
  ruleTitle: string
  category: string
  categoryLabel: string
  severity: string
  score: number
  status: string
  userId: string | null
  requestId: string | null
  facilityId: string | null
  reasons: string[]
  evidence: Record<string, unknown>
  windowMinutes: number | null
  ruleVersion: string | null
  recommendedAction: string
  advisoryOnly: boolean
  generatedAt: string | null
  reviewedById: string | null
  reviewNotes: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
}

interface TrustGuardHistoryEntry {
  id: string
  action: string
  actorId: string | null
  actorRole: string | null
  createdAt: string
  decision: string | null
  previousStatus: string | null
  newStatus: string | null
  falsePositive: boolean
  reviewNotes: string | null
}

interface TrustGuardDetail {
  flag: TrustGuardFlag
  subject: {
    user: { id: string; status: string; createdAt: string | null } | null
    request: { id: string; code: string; type: string; status: string; priority: string; createdAt: string | null } | null
  }
  history: TrustGuardHistoryEntry[]
}

interface DecisionGuide {
  decision: string
  label: string
  description: string
  from: string[]
  to: string
}

interface Overview {
  generatedAt: string
  totalFlags: number
  activeFlags: number
  byStatus: Record<string, number>
  bySeverity: Record<string, number>
  advisoryOnly: boolean
  automaticAction: string
  enforcement: string
  note: string
  reviewDecisions: DecisionGuide[]
  ruleCatalogue: Array<{ rule: string; title: string; description: string; threshold: string; scanEnabled: boolean }>
  lastScan: { at: string | null; created: number; duplicatesSkipped: number; findings: number; rulesEvaluated: number } | null
}

interface TrustGuardQueueData {
  overview: Overview
  flags: TrustGuardFlag[]
}

const STATUS_OPTIONS = [
  { label: 'All', value: 'ALL' },
  { label: 'Open', value: 'OPEN' },
  { label: 'Under review', value: 'UNDER_REVIEW' },
  { label: 'Escalated', value: 'ESCALATED' },
  { label: 'Confirmed', value: 'CONFIRMED' },
  { label: 'False positive', value: 'CLEARED_FALSE_POSITIVE' },
]

function subjectText(flag: TrustGuardFlag): string {
  if (flag.userId) return `Account ${flag.userId.slice(0, 8)}…`
  if (flag.facilityId) return `Blood bank ${flag.facilityId.slice(0, 8)}…`
  if (flag.requestId) return `Request ${flag.requestId.slice(0, 8)}…`
  return 'No linked subject'
}

function evidenceLines(evidence: Record<string, unknown>): string[] {
  const entries = Object.entries(evidence)
  if (entries.length === 0) return ['No evidence fields stored.']
  return entries.map(([key, value]) => `${label(key)}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
}

export default function TrustGuardScreen() {
  const router = useRouter()
  const { hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const canReview = hasPermission('flags.review')

  const [statusFilter, setStatusFilter] = useState('ALL')
  const [detail, setDetail] = useState<TrustGuardDetail | null>(null)
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null)
  const [decision, setDecision] = useState('')
  const [notesTarget, setNotesTarget] = useState(false)
  const [scanTarget, setScanTarget] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const queueApi = useApi<TrustGuardQueueData>(
    async () => {
      const query = statusFilter === 'ALL' ? '' : `&status=${statusFilter}`
      const [overviewResponse, flagsResponse] = await Promise.all([
        apiFetch<{ overview: Overview }>('/admin/trust-guard/overview'),
        apiFetch<{ items: TrustGuardFlag[] }>(`/admin/trust-guard/flags?limit=25${query}`),
      ])
      return { overview: overviewResponse.overview, flags: flagsResponse.items }
    },
    [statusFilter],
    canReview,
  )

  const data = queueApi.data
  const overview = data?.overview
  const flags = data?.flags ?? []
  const guide = overview?.reviewDecisions ?? []
  const allowedDecisions = detail ? guide.filter(item => item.from.includes(detail.flag.status)) : []

  if (!canReview) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Platform admin" title="TrustGuard AI" subtitle="Advisory security and fraud-intelligence review queue." />
        <EmptyState
          icon="shield-checkmark-outline"
          title="TrustGuard is limited to authorised reviewers"
          message="This account does not have the flags.review permission. Super Admin accounts review TrustGuard flags. Facility staff cannot review platform security signals."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  async function openFlag(flagId: string) {
    setDetailLoadingId(flagId)
    setActionError('')
    setNotice('')
    try {
      const result = await apiFetch<TrustGuardDetail>(`/admin/trust-guard/flags/${flagId}`)
      setDetail(result)
      const allowed = guide.filter(item => item.from.includes(result.flag.status))
      setDecision(allowed[0]?.decision ?? '')
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setDetailLoadingId(null)
    }
  }

  async function runScan() {
    setBusy('scan')
    setActionError('')
    setNotice('')
    try {
      const result = await apiFetch<{ scan: { created: number; duplicatesSkipped: number; rulesEvaluated: number } }>('/admin/trust-guard/scan', { method: 'POST', body: {} })
      setNotice(`Scan finished: ${result.scan.created} new advisory flag(s) and ${result.scan.duplicatesSkipped} duplicate finding(s) skipped. No enforcement action was taken.`)
      setScanTarget(false)
      await queueApi.refresh()
      if (detail) await openFlag(detail.flag.id)
    } catch (err) {
      setActionError(errorText(err))
      setScanTarget(false)
    } finally {
      setBusy(null)
    }
  }

  async function submitReview(value: string) {
    if (!detail) return
    const trimmed = value.trim()
    if (trimmed.length < 3) {
      setActionError('Review notes must be at least 3 characters.')
      return
    }
    if (trimmed.length > 600) {
      setActionError('Review notes must be 600 characters or fewer.')
      return
    }
    setBusy('review')
    setActionError('')
    setNotice('')
    try {
      const result = await apiFetch<{ flag: TrustGuardFlag }>(`/admin/trust-guard/flags/${detail.flag.id}/review`, {
        method: 'POST',
        body: { decision, notes: trimmed },
      })
      setNotesTarget(false)
      setNotice(`Flag marked ${label(result.flag.status)}. Notes and decision were written to the audit log. No enforcement action was taken.`)
      await queueApi.refresh()
      const fresh = await apiFetch<TrustGuardDetail>(`/admin/trust-guard/flags/${detail.flag.id}`)
      setDetail(fresh)
      const nextAllowed = (queueApi.data?.overview.reviewDecisions ?? guide).filter(item => item.from.includes(fresh.flag.status))
      setDecision(nextAllowed[0]?.decision ?? '')
    } catch (err) {
      setActionError(errorText(err))
      setNotesTarget(false)
    } finally {
      setBusy(null)
    }
  }

  const severityTone = (severity: string) => (severity === 'LOW' ? c.textMuted : severity === 'MEDIUM' ? c.warning : c.critical)
  const statusTone = (status: string) => (status === 'OPEN' ? c.warning : status === 'UNDER_REVIEW' ? c.primary : status === 'CLEARED_FALSE_POSITIVE' ? c.success : c.critical)

  function Chip({ text, color }: { text: string; color: string }) {
    return (
      <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: color, alignSelf: 'flex-start' }}>
        <AppText variant="caption" style={{ color }}>{text}</AppText>
      </View>
    )
  }

  return (
    <View style={{ gap: 14 }}>
      <PageHeader
        eyebrow="Platform admin"
        title="TrustGuard AI"
        subtitle="Review advisory security and fraud-intelligence flags. Human decisions only."
      />

      <SafetyNote>
        TrustGuard never bans accounts, never rejects genuine SOS requests, never makes clinical eligibility decisions and never changes inventory or sessions.
        It uses existing records to raise advisory flags. A reviewer with flags.review must add notes for every decision, and each decision is audited.
      </SafetyNote>

      {queueApi.error && !data ? <ErrorState message={errorText(queueApi.error)} onRetry={queueApi.reload} /> : null}
      {queueApi.error && data ? (
        <Banner tone="warning" title="Could not refresh TrustGuard" onRetry={() => void queueApi.refresh()}>
          Showing earlier loaded flags. {errorText(queueApi.error)}
        </Banner>
      ) : null}
      {queueApi.loading && !data ? <LoadingState labelText="Loading TrustGuard queue..." /> : null}
      {actionError ? <Banner tone="error" title="TrustGuard action failed">{actionError}</Banner> : null}
      {notice ? <Banner tone="success" title="TrustGuard updated">{notice}</Banner> : null}

      {data && overview ? (
        <>
          <StatGrid>
            <StatCard label="Active flags" value={overview.activeFlags} detail="Open, under review or escalated" icon="shield-outline" tone={overview.activeFlags > 0 ? 'warning' : 'success'} />
            <StatCard label="Open" value={overview.byStatus.OPEN ?? 0} detail="Waiting for human review" icon="time-outline" tone="warning" />
            <StatCard label="Under review" value={overview.byStatus.UNDER_REVIEW ?? 0} detail="Claimed by a reviewer" icon="eye-outline" tone="primary" />
            <StatCard label="Escalated" value={overview.byStatus.ESCALATED ?? 0} detail="Needs senior review" icon="alert-circle-outline" tone="navy" />
            <StatCard label="False positives" value={overview.byStatus.CLEARED_FALSE_POSITIVE ?? 0} detail="Human-cleared flags" icon="checkmark-circle-outline" tone="success" />
            <StatCard label="Total flags" value={overview.totalFlags} detail="All recorded flags" icon="document-text-outline" tone="primary" />
          </StatGrid>

          <Card padding={14}>
            <View style={{ gap: 10 }}>
              <AppText variant="small" color="secondary">
                {overview.lastScan?.at
                  ? `Last scan ${formatDate(overview.lastScan.at)}: ${overview.lastScan.created} created, ${overview.lastScan.duplicatesSkipped} duplicates skipped across ${overview.lastScan.rulesEvaluated} rules.`
                  : 'No detection scan has been run yet.'}
              </AppText>
              <AppText variant="caption" color="muted">
                Automatic action: {overview.automaticAction}. Enforcement: human approval required. Detection rules: {overview.ruleCatalogue.length} in catalogue.
              </AppText>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Button label="Run detection scan" icon="scan-outline" size="sm" onPress={() => setScanTarget(true)} loading={busy === 'scan'} disabled={busy !== null} />
                <Button label="Refresh" icon="refresh-outline" size="sm" variant="secondary" onPress={() => void queueApi.refresh()} loading={queueApi.refreshing} disabled={busy !== null} />
              </View>
            </View>
          </Card>

          <SelectChips label="Queue status" options={STATUS_OPTIONS} value={statusFilter} onChange={setStatusFilter} scroll />

          {detail ? (
            <Card padding={15}>
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <AppText variant="section">{detail.flag.ruleTitle}</AppText>
                    <AppText variant="caption" color="muted">
                      {detail.flag.categoryLabel} · {detail.flag.rule} · score {detail.flag.score.toFixed(2)} · {detail.flag.recommendedAction === 'PRIORITY_HUMAN_REVIEW' ? 'Priority human review' : detail.flag.recommendedAction === 'REVIEW_RECOMMENDED' ? 'Review recommended' : 'Monitor only'}
                    </AppText>
                  </View>
                  <Button label="Close" size="sm" variant="secondary" onPress={() => { setDetail(null); setNotice(''); setActionError('') }} />
                </View>

                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  <Chip text={detail.flag.severity} color={severityTone(detail.flag.severity)} />
                  <Chip text={label(detail.flag.status)} color={statusTone(detail.flag.status)} />
                  <Chip text="Advisory only" color={c.primary} />
                </View>

                <AppText variant="label">Why this flag was raised</AppText>
                {detail.flag.reasons.map((reason, index) => (
                  <AppText key={index} variant="small" color="secondary">• {reason}</AppText>
                ))}
                <AppText variant="caption" color="muted">
                  Window: {detail.flag.windowMinutes ?? '—'} minutes · Rule version: {detail.flag.ruleVersion ?? 'legacy/unspecified'} · Opened {formatDate(detail.flag.createdAt)}
                </AppText>

                <AppText variant="label">Safe evidence</AppText>
                {evidenceLines(detail.flag.evidence).map((line, index) => (
                  <AppText key={index} variant="caption" color="muted">{line}</AppText>
                ))}

                <AppText variant="label">Safe subject summary</AppText>
                <AppText variant="small" color="secondary">
                  {detail.subject.user ? `Account: ${detail.subject.user.id} · ${detail.subject.user.status} · created ${formatDate(detail.subject.user.createdAt)}` : 'Account: not linked'}
                </AppText>
                <AppText variant="small" color="secondary">
                  {detail.subject.request ? `Request: ${detail.subject.request.code} · ${detail.subject.request.type} · ${detail.subject.request.status} · ${detail.subject.request.priority}` : 'Request: not linked'}
                </AppText>
                {detail.flag.facilityId ? <AppText variant="small" color="secondary">Blood bank reference: {detail.flag.facilityId}</AppText> : null}
                <AppText variant="caption" color="muted">
                  No patient name, contact details, donor clinical fields or raw stored details are shown. Enforcement stays in separate permission-controlled workflows.
                </AppText>

                <AppText variant="label">Investigation history ({detail.history.length})</AppText>
                {detail.history.length === 0 ? (
                  <AppText variant="caption" color="muted">No audit history stored for this flag yet.</AppText>
                ) : (
                  detail.history.map(entry => (
                    <View key={entry.id} style={{ borderLeftWidth: 2, borderLeftColor: c.border, paddingLeft: 9, gap: 2 }}>
                      <AppText variant="smallStrong">{entry.decision ? label(entry.decision) : label(entry.action)}</AppText>
                      <AppText variant="caption" color="muted">
                        {formatDate(entry.createdAt)} · {entry.actorId ?? 'System/unknown'}{entry.actorRole ? ` (${entry.actorRole})` : ''}
                        {entry.previousStatus && entry.newStatus ? ` · ${entry.previousStatus} → ${entry.newStatus}` : ''}
                      </AppText>
                      {entry.reviewNotes ? <AppText variant="small" color="secondary">Notes: {entry.reviewNotes}</AppText> : null}
                    </View>
                  ))
                )}

                <View style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: c.border }}>
                  <AppText variant="label">Human review decision</AppText>
                  {detail.flag.reviewNotes ? (
                    <AppText variant="caption" color="muted">Last notes ({formatDate(detail.flag.reviewedAt)}): {detail.flag.reviewNotes}</AppText>
                  ) : null}
                  {allowedDecisions.length === 0 ? (
                    <AppText variant="small" color="muted">No review transitions are available from status {label(detail.flag.status)}.</AppText>
                  ) : (
                    <>
                      <SelectChips
                        options={allowedDecisions.map(item => ({ label: item.label, value: item.decision }))}
                        value={decision}
                        onChange={setDecision}
                        helper={guide.find(item => item.decision === decision)?.description}
                      />
                      <Button
                        label="Add notes and save decision"
                        icon="create-outline"
                        size="sm"
                        disabled={!decision || busy !== null}
                        loading={busy === 'review'}
                        onPress={() => setNotesTarget(true)}
                      />
                      <AppText variant="caption" color="muted">
                        Target status: {label(allowedDecisions.find(item => item.decision === decision)?.to ?? '')}. This does not ban, suspend, cancel or reject anything.
                      </AppText>
                    </>
                  )}
                </View>
              </View>
            </Card>
          ) : null}

          <View style={{ gap: 10 }}>
            <SectionHeader title="Advisory review queue" subtitle="Tap a flag to inspect reasons, safe evidence, history and review actions." />
            {flags.length === 0 ? (
              <EmptyState
                icon="shield-checkmark-outline"
                title="No flags in this filter"
                message="Run the detection scan to inspect existing records. Detection creates advisory flags only."
                actionLabel="Refresh"
                onAction={() => void queueApi.refresh()}
              />
            ) : (
              flags.map(flag => (
                <Card key={flag.id} onPress={() => void openFlag(flag.id)} padding={14} accessibilityLabel={`Open TrustGuard flag ${flag.ruleTitle}`}>
                  <View style={{ gap: 7 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <AppText variant="smallStrong" style={{ flexShrink: 1 }}>{flag.ruleTitle}</AppText>
                      <Chip text={flag.severity} color={severityTone(flag.severity)} />
                      <Chip text={label(flag.status)} color={statusTone(flag.status)} />
                    </View>
                    <AppText variant="caption" color="muted">
                      {flag.categoryLabel} · {subjectText(flag)} · score {flag.score.toFixed(2)} · {formatDate(flag.createdAt)}
                    </AppText>
                    <AppText variant="small" color="secondary">{flag.reasons[0]}</AppText>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Ionicons name="eye-outline" size={14} color={c.primary} />
                      <AppText variant="caption" color="primary">
                        {detailLoadingId === flag.id ? 'Loading detail...' : 'Inspect or review'}
                      </AppText>
                    </View>
                  </View>
                </Card>
              ))
            )}
          </View>
        </>
      ) : null}

      <ConfirmSheet
        visible={scanTarget}
        title="Run TrustGuard detection scan?"
        message="The scan reads existing account, session, SOS, donor and inventory records and creates deduplicated advisory flags. It never bans accounts, rejects SOS requests, changes inventory or makes clinical decisions."
        confirmLabel="Run scan"
        loading={busy === 'scan'}
        onConfirm={() => void runScan()}
        onCancel={() => setScanTarget(false)}
      />

      <PromptSheet
        visible={notesTarget}
        title={`Record ${label(decision)}`}
        message="This records an advisory review decision only. It does not suspend, ban, cancel or reject anything. The decision and notes are written to the audit log."
        label="Review notes (required, 3–600 characters)"
        placeholder="Explain what you checked and why you chose this decision."
        confirmLabel="Save decision"
        loading={busy === 'review'}
        initialValue=""
        onConfirm={value => void submitReview(value)}
        onCancel={() => setNotesTarget(false)}
      />
    </View>
  )
}
