import { useCallback, useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { apiFetch } from '../../api/client.ts'
import { errorText, formatDate, label } from '../../api/format.ts'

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

interface TrustGuardDecisionGuide {
  decision: string
  label: string
  description: string
  from: string[]
  to: string
}

interface TrustGuardOverview {
  generatedAt: string
  totalFlags: number
  activeFlags: number
  byStatus: Record<string, number>
  bySeverity: Record<string, number>
  activeByRule: Record<string, number>
  advisoryOnly: boolean
  automaticAction: string
  enforcement: string
  note: string
  dataScope: string
  ruleCatalogue: Array<{ rule: string; title: string; categoryLabel: string; description: string; threshold: string; scanEnabled: boolean }>
  reviewDecisions: TrustGuardDecisionGuide[]
  lastScan: { at: string | null; actorId: string | null; scanId: string | null; rulesEvaluated: number; findings: number; created: number; duplicatesSkipped: number } | null
}

const STATUS_OPTIONS = ['', 'OPEN', 'UNDER_REVIEW', 'ESCALATED', 'CONFIRMED', 'CLEARED_FALSE_POSITIVE']
const SEVERITY_OPTIONS = ['', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
const RULE_OPTIONS = ['', 'SUSPICIOUS_SOS_PATTERN', 'DUPLICATE_REQUEST', 'DUPLICATE_DONOR_ACTIVITY', 'ACCOUNT_ANOMALY', 'LOGIN_SESSION_ANOMALY', 'INVENTORY_ANOMALY']

function statusChip(status: string): string {
  if (status === 'OPEN') return 'warn'
  if (status === 'UNDER_REVIEW') return 'info'
  if (status === 'CLEARED_FALSE_POSITIVE') return 'ok'
  return 'bad'
}

function severityChip(severity: string): string {
  if (severity === 'LOW') return ''
  if (severity === 'MEDIUM') return 'warn'
  return 'bad'
}

function subjectText(flag: TrustGuardFlag): string {
  if (flag.userId) return `Account ${flag.userId.slice(0, 8)}…`
  if (flag.facilityId) return `Blood bank ${flag.facilityId.slice(0, 8)}…`
  if (flag.requestId) return `Request ${flag.requestId.slice(0, 8)}…`
  return 'No linked subject'
}

function evidenceText(evidence: Record<string, unknown>): string {
  const entries = Object.entries(evidence)
  if (entries.length === 0) return 'No evidence fields stored.'
  return entries.map(([key, value]) => `${label(key)}: ${Array.isArray(value) ? value.join(', ') : String(value)}`).join(' · ')
}

export default function TrustGuardPanel() {
  const [overview, setOverview] = useState<TrustGuardOverview | null>(null)
  const [flags, setFlags] = useState<TrustGuardFlag[]>([])
  const [statusFilter, setStatusFilter] = useState('')
  const [severityFilter, setSeverityFilter] = useState('')
  const [ruleFilter, setRuleFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [detail, setDetail] = useState<TrustGuardDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [decision, setDecision] = useState('')
  const [notes, setNotes] = useState('')

  const loadOverview = useCallback(async () => {
    const result = await apiFetch<{ overview: TrustGuardOverview }>('/admin/trust-guard/overview')
    setOverview(result.overview)
  }, [])

  const loadFlags = useCallback(async () => {
    const params = new URLSearchParams()
    if (statusFilter) params.set('status', statusFilter)
    if (severityFilter) params.set('severity', severityFilter)
    if (ruleFilter) params.set('rule', ruleFilter)
    params.set('limit', '50')
    const result = await apiFetch<{ items: TrustGuardFlag[]; nextCursor: string | null }>(`/admin/trust-guard/flags?${params.toString()}`)
    setFlags(result.items)
  }, [statusFilter, severityFilter, ruleFilter])

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      setError('')
      try {
        await Promise.all([loadOverview(), loadFlags()])
      } catch (loadError) {
        if (active) setError(errorText(loadError))
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [loadOverview, loadFlags])

  const guide = overview?.reviewDecisions ?? []
  const allowedDecisions = detail ? guide.filter(item => item.from.includes(detail.flag.status)) : []
  // Derive the active decision so it is always valid for the current flag status.
  const activeDecision = allowedDecisions.some(item => item.decision === decision) ? decision : (allowedDecisions[0]?.decision ?? '')

  async function openFlag(flagId: string) {
    setDetailLoading(true)
    setError('')
    try {
      const result = await apiFetch<TrustGuardDetail>(`/admin/trust-guard/flags/${flagId}`)
      setDetail(result)
      setNotes('')
    } catch (detailError) {
      setError(errorText(detailError))
    } finally {
      setDetailLoading(false)
    }
  }

  async function refreshAll() {
    setBusy('refresh')
    setError('')
    setNotice('')
    try {
      await Promise.all([loadOverview(), loadFlags()])
    } catch (refreshError) {
      setError(errorText(refreshError))
    } finally {
      setBusy(null)
    }
  }

  async function runScan() {
    if (!window.confirm('Run the TrustGuard detection scan on existing records? It creates advisory flags only. No account is banned, no SOS request is rejected and no inventory is changed.')) return
    setBusy('scan')
    setError('')
    setNotice('')
    try {
      const result = await apiFetch<{ scan: { created: number; findings: number; duplicatesSkipped: number; rulesEvaluated: number } }>('/admin/trust-guard/scan', { method: 'POST', body: {} })
      setNotice(`Scan finished: ${result.scan.created} new advisory flag(s), ${result.scan.duplicatesSkipped} duplicate finding(s) skipped across ${result.scan.rulesEvaluated} rules. No enforcement action was taken.`)
      await Promise.all([loadOverview(), loadFlags()])
      if (detail) await openFlag(detail.flag.id)
    } catch (scanError) {
      setError(errorText(scanError))
    } finally {
      setBusy(null)
    }
  }

  async function submitReview() {
    if (!detail) return
    const trimmed = notes.trim()
    if (trimmed.length < 3) {
      setError('Review notes are required and must have at least 3 characters.')
      return
    }
    if (trimmed.length > 600) {
      setError('Review notes must be 600 characters or fewer.')
      return
    }
    if (!activeDecision) {
      setError('No review decision is available for the current flag status.')
      return
    }
    const selected = guide.find(item => item.decision === activeDecision)
    if (!window.confirm(`${selected?.label ?? activeDecision}: this records an advisory review decision with notes. It does not ban, suspend, cancel or reject anything. Continue?`)) return
    setBusy('review')
    setError('')
    setNotice('')
    try {
      const result = await apiFetch<{ flag: TrustGuardFlag }>(`/admin/trust-guard/flags/${detail.flag.id}/review`, {
        method: 'POST',
        body: { decision: activeDecision, notes: trimmed },
      })
      setNotice(`Flag marked ${label(result.flag.status)}. The decision and notes were written to the audit log. No enforcement action was taken.`)
      setNotes('')
      await Promise.all([loadOverview(), loadFlags()])
      const fresh = await apiFetch<TrustGuardDetail>(`/admin/trust-guard/flags/${detail.flag.id}`)
      setDetail(fresh)
    } catch (reviewError) {
      setError(errorText(reviewError))
    } finally {
      setBusy(null)
    }
  }

  const stats = overview
    ? [
        { label: 'Active flags', value: overview.activeFlags, hint: 'Open, under review or escalated' },
        { label: 'Open', value: overview.byStatus.OPEN ?? 0, hint: 'Waiting for a reviewer' },
        { label: 'Under review', value: overview.byStatus.UNDER_REVIEW ?? 0, hint: 'Claimed by a human reviewer' },
        { label: 'Escalated', value: overview.byStatus.ESCALATED ?? 0, hint: 'Needs senior review' },
        { label: 'Confirmed', value: overview.byStatus.CONFIRMED ?? 0, hint: 'Human follow-up only' },
        { label: 'Cleared false positive', value: overview.byStatus.CLEARED_FALSE_POSITIVE ?? 0, hint: 'False-positive decisions' },
      ]
    : []

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="live-card">
        <div className="live-card-head">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldAlert size={18} /> TrustGuard AI · advisory review queue
            </h2>
            <p className="live-muted">
              TrustGuard flags suspicious patterns for human review only. It never bans accounts, never rejects genuine SOS requests,
              never decides clinical eligibility and never changes inventory or sessions. Every review decision needs notes and is audited.
            </p>
          </div>
          <div className="live-head-actions">
            <button className="outline" type="button" disabled={busy !== null || loading} onClick={() => void refreshAll()}>
              {busy === 'refresh' ? 'Refreshing…' : 'Refresh'}
            </button>
            <button className="primary" type="button" disabled={busy !== null || loading} onClick={() => void runScan()}>
              {busy === 'scan' ? 'Scanning…' : 'Run detection scan'}
            </button>
          </div>
        </div>
        {overview && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 12 }}>
              {stats.map(stat => (
                <div key={stat.label} style={{ border: '1px solid var(--border, #dbe3ea)', borderRadius: 10, padding: '10px 12px' }}>
                  <small className="live-muted">{stat.label}</small>
                  <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{stat.value}</div>
                  <small className="live-muted">{stat.hint}</small>
                </div>
              ))}
            </div>
            <p className="live-note" style={{ marginTop: 10 }}>
              Last scan: {overview.lastScan?.at ? `${formatDate(overview.lastScan.at)} · ${overview.lastScan.created} created · ${overview.lastScan.duplicatesSkipped} duplicates skipped` : 'No detection scan has been run yet.'}
              {' '}Automatic action: {overview.automaticAction}. Enforcement: human approval required. Severity counts: {Object.entries(overview.bySeverity).map(([key, value]) => `${label(key)} ${value}`).join(' · ')}.
            </p>
            <details style={{ marginTop: 8 }}>
              <summary style={{ cursor: 'pointer' }}>Detection rules and thresholds ({overview.ruleCatalogue.length})</summary>
              <ul className="live-muted" style={{ marginTop: 8 }}>
                {overview.ruleCatalogue.map(rule => (
                  <li key={rule.rule}>
                    <strong>{rule.title}</strong> ({rule.rule}: {rule.scanEnabled ? 'scan enabled' : 'existing rule only'}) — {rule.description} Threshold: {rule.threshold}.
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success" role="status">{notice}</p>}

      {detail && (
        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h2>{detail.flag.ruleTitle}</h2>
              <p className="live-muted">
                {detail.flag.id} · {detail.flag.rule} · risk score {detail.flag.score.toFixed(2)} · {detail.flag.severity} · {detail.flag.status}
                {detail.flag.advisoryOnly ? ' · advisory only' : ''}
              </p>
            </div>
            <div className="live-head-actions">
              <button className="outline" type="button" disabled={detailLoading} onClick={() => { setDetail(null); setNotes(''); setError('') }}>
                Close detail
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginTop: 10 }}>
            <div>
              <h3 style={{ fontSize: 15 }}>Why this flag was raised</h3>
              <ul style={{ marginTop: 6 }}>
                {detail.flag.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
              </ul>
              <p className="live-muted">
                Window: {detail.flag.windowMinutes ?? '—'} minutes · Rule version: {detail.flag.ruleVersion ?? 'legacy/unspecified'} ·
                Recommended action: {label(detail.flag.recommendedAction)} (human decision only).
              </p>
              <p className="live-muted" style={{ wordBreak: 'break-word' }}>Evidence: {evidenceText(detail.flag.evidence)}</p>
            </div>
            <div>
              <h3 style={{ fontSize: 15 }}>Safe subject summary</h3>
              <p className="live-muted">
                Account: {detail.subject.user ? `${detail.subject.user.id} · ${detail.subject.user.status} · created ${formatDate(detail.subject.user.createdAt)}` : 'Not linked'}
              </p>
              <p className="live-muted">
                Request: {detail.subject.request ? `${detail.subject.request.code} · ${detail.subject.request.type} · ${detail.subject.request.status} · ${detail.subject.request.priority}` : 'Not linked'}
              </p>
              <p className="live-muted">
                Blood bank reference: {detail.flag.facilityId ?? '—'}
              </p>
              <p className="live-note">
                No patient name, contact details, donor clinical fields or review history metadata are exposed here. Enforcement actions, if any,
                stay in the separate permission-controlled user or request workflows.
              </p>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <h3 style={{ fontSize: 15 }}>Investigation history ({detail.history.length})</h3>
            {detail.history.length === 0 && <p className="live-muted">No audit history was stored for this flag yet. Opened {formatDate(detail.flag.createdAt)}.</p>}
            {detail.history.length > 0 && (
              <div className="live-table-wrap">
                <table className="live-table">
                  <thead><tr><th>Time</th><th>Action</th><th>Reviewer</th><th>Status change</th><th>Notes</th></tr></thead>
                  <tbody>
                    {detail.history.map(entry => (
                      <tr key={entry.id}>
                        <td>{formatDate(entry.createdAt)}</td>
                        <td>{entry.decision ? label(entry.decision) : label(entry.action)}</td>
                        <td>{entry.actorId ?? 'System/unknown'}{entry.actorRole ? ` (${entry.actorRole})` : ''}</td>
                        <td>{entry.previousStatus && entry.newStatus ? `${entry.previousStatus} → ${entry.newStatus}` : '—'}</td>
                        <td>{entry.reviewNotes ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border, #dbe3ea)' }}>
            <h3 style={{ fontSize: 15 }}>Human review decision</h3>
            <p className="live-muted">
              A reviewer with flags.review chooses the outcome and writes notes. The API rejects invalid transitions, stores notes, and appends an audit entry.
              This does not automatically suspend, ban, cancel or reject anything.
            </p>
            {detail.flag.reviewNotes && (
              <p className="live-muted">Last decision notes ({formatDate(detail.flag.reviewedAt)}): {detail.flag.reviewNotes}</p>
            )}
            {allowedDecisions.length === 0 ? (
              <p className="live-note">No review transitions are available from status {detail.flag.status}.</p>
            ) : (
              <>
                <div className="org-filters" style={{ marginTop: 8 }}>
                  <label>Decision
                    <select value={activeDecision} onChange={event => setDecision(event.target.value)} disabled={busy !== null}>
                      {allowedDecisions.map(item => <option key={item.decision} value={item.decision}>{item.label}</option>)}
                    </select>
                  </label>
                </div>
                <p className="live-muted">{guide.find(item => item.decision === activeDecision)?.description}</p>
                <label style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <span>Review notes (required, 3–600 characters)</span>
                  <textarea
                    rows={3}
                    maxLength={600}
                    value={notes}
                    disabled={busy !== null}
                    onChange={event => setNotes(event.target.value)}
                    placeholder="Explain what you checked and why you chose this decision."
                    style={{ width: '100%', padding: 8, borderRadius: 8, border: '1px solid var(--border, #dbe3ea)', fontFamily: 'inherit' }}
                  />
                </label>
                <div className="live-head-actions" style={{ marginTop: 8 }}>
                  <button className="primary" type="button" disabled={busy !== null || notes.trim().length < 3} onClick={() => void submitReview()}>
                    {busy === 'review' ? 'Saving decision…' : 'Save review decision'}
                  </button>
                  <span className="live-muted">Target status: {label(allowedDecisions.find(item => item.decision === activeDecision)?.to ?? '')}</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className="live-card">
        <div className="live-card-head">
          <div>
            <h2>Review queue</h2>
            <p className="live-muted">From GET /admin/trust-guard/flags. Select a flag to inspect reasons, safe evidence, history and review actions.</p>
          </div>
          <div className="org-filters" style={{ margin: 0 }}>
            <label>Status
              <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
                {STATUS_OPTIONS.map(option => <option key={option || 'ALL'} value={option}>{option ? label(option) : 'All statuses'}</option>)}
              </select>
            </label>
            <label>Severity
              <select value={severityFilter} onChange={event => setSeverityFilter(event.target.value)}>
                {SEVERITY_OPTIONS.map(option => <option key={option || 'ALL'} value={option}>{option || 'All severities'}</option>)}
              </select>
            </label>
            <label>Rule
              <select value={ruleFilter} onChange={event => setRuleFilter(event.target.value)}>
                {RULE_OPTIONS.map(option => <option key={option || 'ALL'} value={option}>{option || 'All rules'}</option>)}
              </select>
            </label>
          </div>
        </div>

        {loading && <div className="state-box" role="status"><strong>Loading TrustGuard queue</strong>Reading advisory flags and audit counts...</div>}
        {!loading && flags.length === 0 && (
          <div className="state-box">
            <strong>No TrustGuard flags in this filter</strong>
            Run the detection scan to inspect existing records. Detection never changes an account, SOS request, session or inventory unit.
          </div>
        )}
        {!loading && flags.length > 0 && (
          <div className="live-table-wrap">
            <table className="live-table">
              <thead>
                <tr><th>Created</th><th>Flag / rule</th><th>Subject</th><th>Severity / score</th><th>Status</th><th>Why raised</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {flags.map(flag => (
                  <tr key={flag.id}>
                    <td>{formatDate(flag.createdAt)}</td>
                    <td>
                      <strong>{flag.ruleTitle}</strong>
                      <small>{flag.categoryLabel} · {flag.rule}</small>
                    </td>
                    <td>{subjectText(flag)}</td>
                    <td>
                      <span className={`live-chip ${severityChip(flag.severity)}`}>{flag.severity}</span>
                      <small>{flag.score.toFixed(2)} · {label(flag.recommendedAction)}</small>
                    </td>
                    <td><span className={`live-chip ${statusChip(flag.status)}`}>{label(flag.status)}</span></td>
                    <td style={{ maxWidth: 320 }}>{flag.reasons[0]}</td>
                    <td>
                      <button className="outline" type="button" disabled={detailLoading} onClick={() => void openFlag(flag.id)}>
                        Inspect / review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="live-note">
          The queue shows the newest 50 flags for these filters. Cursor pagination exists in the API. TrustGuard is advisory: a human with flags.review must decide
          every flag. Account suspensions and SOS handling remain in separate permission-controlled workflows with their own confirmations and audit entries.
        </p>
      </div>
    </div>
  )
}
