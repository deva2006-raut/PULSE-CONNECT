import { useEffect, useMemo, useState } from 'react'
import { useRealtime, type NotificationHistory } from '../realtime/RealtimeContext.tsx'

function timeText(value: string | null): string {
  if (!value) return 'not yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

function statusTone(status: string): string {
  if (status === 'FAILED') return 'bad'
  if (status === 'READ') return 'neutral'
  return 'ok'
}

export default function NotificationsLive({ onOpenRequest }: { onOpenRequest?: (requestId: string) => void }) {
  const realtime = useRealtime()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [history, setHistory] = useState<Record<string, NotificationHistory | 'loading' | 'error'>>({})
  const [inAppEnabled, setInAppEnabled] = useState(true)
  const [operationalAlerts, setOperationalAlerts] = useState(true)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [prefsNotice, setPrefsNotice] = useState('')

  useEffect(() => {
    void realtime.refreshNotifications()
  }, [realtime])

  useEffect(() => {
    if (realtime.preferences) {
      setInAppEnabled(realtime.preferences.inAppEnabled)
      setOperationalAlerts(realtime.preferences.operationalAlerts)
    }
  }, [realtime.preferences])

  const visible = useMemo(() => {
    if (filter === 'unread') return realtime.notifications.filter(item => item.status !== 'READ' && item.status !== 'FAILED')
    return realtime.notifications
  }, [filter, realtime.notifications])

  async function toggleRead(id: string, read: boolean) {
    setBusyId(id)
    setActionError('')
    try {
      await realtime.markNotification(id, read)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not update the notification.')
    } finally {
      setBusyId(null)
    }
  }

  async function markAll() {
    setActionError('')
    try {
      await realtime.markAllNotificationsRead()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not mark notifications read.')
    }
  }

  async function toggleHistory(id: string) {
    if (history[id] && history[id] !== 'error') {
      setHistory(current => {
        const next = { ...current }
        delete next[id]
        return next
      })
      return
    }
    setHistory(current => ({ ...current, [id]: 'loading' }))
    try {
      const result = await realtime.fetchHistory(id)
      setHistory(current => ({ ...current, [id]: result }))
    } catch {
      setHistory(current => ({ ...current, [id]: 'error' }))
    }
  }

  async function savePreferences() {
    setSavingPrefs(true)
    setPrefsNotice('')
    const error = await realtime.updatePreferences({ inAppEnabled, operationalAlerts })
    setSavingPrefs(false)
    setPrefsNotice(error ? `Could not save preferences: ${error}` : 'Preferences saved.')
  }

  return (
    <div className="notif-centre">
      <div className="page-header">
        <div>
          <small>REAL-TIME COORDINATION</small>
          <h1>Notification centre</h1>
          <p>In-app notifications stored for your account. Unread: {realtime.unreadCount}. Push delivery is NOT_CONFIGURED and is never shown as delivered.</p>
        </div>
        <div className="live-head-actions">
          <button className="outline" type="button" onClick={() => void realtime.refreshNotifications()} disabled={realtime.notificationsLoading}>
            Refresh
          </button>
          <button className="primary" type="button" onClick={() => void markAll()} disabled={realtime.unreadCount === 0}>
            Mark all as read
          </button>
        </div>
      </div>

      {realtime.status !== 'live' && (
        <div className="state-box warn" role="status">
          <strong>Live updates are not connected</strong>
          {realtime.status === 'unavailable'
            ? 'The API real-time service is off. The list below comes from the last API request and may be stale.'
            : 'Showing the last loaded notifications. The app reconnects automatically and requests a new secure ticket.'}
        </div>
      )}
      {actionError && <div className="state-box error" role="alert"><strong>Action failed</strong>{actionError}</div>}
      {realtime.notificationsError && (
        <div className="state-box error" role="alert">
          <strong>Could not load notifications</strong>
          {realtime.notificationsError}
        </div>
      )}

      <div className="live-grid two">
        <section className="live-card notif-panel">
          <div className="notif-toolbar">
            <h2>Inbox</h2>
            <div role="group" aria-label="Filter notifications">
              <button type="button" className={filter === 'all' ? 'outline active' : 'outline'} onClick={() => setFilter('all')}>All</button>
              <button type="button" className={filter === 'unread' ? 'outline active' : 'outline'} onClick={() => setFilter('unread')}>Unread</button>
            </div>
          </div>
          {realtime.notificationsLoading && realtime.notifications.length === 0 && (
            <div className="state-box" role="status"><strong>Loading notifications</strong>Reading your inbox from the API.</div>
          )}
          {!realtime.notificationsLoading && visible.length === 0 && (
            <div className="state-box" role="status"><strong>No notifications</strong>{filter === 'unread' ? 'You have no unread notifications.' : 'Nothing has been sent to your account yet.'}</div>
          )}
          <ul className="notif-list">
            {visible.map(item => {
              const historyValue = history[item.id]
              return (
                <li key={item.id} className={`notif-item ${item.status === 'READ' ? 'read' : 'unread'}`}>
                  <div className="notif-head">
                    <span className={`badge ${statusTone(item.status)}`}>{item.status}</span>
                    <span className="badge neutral">{item.channel.replaceAll('_', ' ')}</span>
                    <span className="notif-type">{item.type.replaceAll('_', ' ')}</span>
                    <time dateTime={item.createdAt}>{timeText(item.createdAt)}</time>
                  </div>
                  <strong>{item.title}</strong>
                  <p>{item.body}</p>
                  {item.status === 'FAILED' && (
                    <p className="notif-warning">Not delivered. Reason code: {item.lastError ?? 'unknown'}. This notification was not sent and no push delivery is simulated.</p>
                  )}
                  {item.data?.requestId && typeof item.data.requestId === 'string' && onOpenRequest && (
                    <button className="outline" type="button" onClick={() => onOpenRequest(String(item.data?.requestId))}>Open related request</button>
                  )}
                  <div className="notif-actions">
                    {item.status !== 'FAILED' && (
                      <button className="outline" type="button" disabled={busyId === item.id} onClick={() => void toggleRead(item.id, item.status !== 'READ')}>
                        {item.status === 'READ' ? 'Mark unread' : 'Mark read'}
                      </button>
                    )}
                    <button className="outline" type="button" onClick={() => void toggleHistory(item.id)}>
                      {historyValue && historyValue !== 'error' ? 'Hide delivery history' : 'Delivery history'}
                    </button>
                  </div>
                  {historyValue === 'loading' && <p className="notif-meta">Loading delivery history…</p>}
                  {historyValue === 'error' && <p className="notif-warning">Could not load delivery history. Try again.</p>}
                  {historyValue && historyValue !== 'loading' && historyValue !== 'error' && (
                    <div className="notif-history">
                      <p>
                        Delivery: {historyValue.delivery.status} · attempts {historyValue.delivery.attemptCount} · queued {timeText(historyValue.delivery.queuedAt)} · sent {timeText(historyValue.delivery.sentAt)} · delivered {timeText(historyValue.delivery.deliveredAt)} · read {timeText(historyValue.delivery.readAt)}
                      </p>
                      <p>Push provider: {historyValue.delivery.pushProvider.status}. {historyValue.delivery.pushProvider.message}</p>
                      {historyValue.attempts.length === 0 ? (
                        <p className="notif-meta">No background delivery attempts are recorded yet.</p>
                      ) : (
                        <ul className="notif-attempts">
                          {historyValue.attempts.map(attempt => (
                            <li key={attempt.id}>
                              Attempt {attempt.attempts}/{attempt.maxAttempts}: {attempt.status}
                              {attempt.lastError ? ` · ${attempt.lastError}` : ''} · {timeText(attempt.updatedAt)}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="notif-meta">{historyValue.notice}</p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>

        <section className="live-card notif-panel">
          <h2>Notification preferences</h2>
          <p className="notif-meta">In-app notifications and operational alerts are supported. Push, email and SMS stay NOT_CONFIGURED until a real provider is approved and tested.</p>
          {realtime.pushProvider && <p className="notif-warning">{realtime.pushProvider.message}</p>}
          <label className="notif-pref">
            <input type="checkbox" checked={inAppEnabled} onChange={event => setInAppEnabled(event.target.checked)} />
            <span><strong>In-app notifications</strong><small>Stored in your notification centre and sent over the realtime channel when connected.</small></span>
          </label>
          <label className="notif-pref">
            <input type="checkbox" checked={operationalAlerts} onChange={event => setOperationalAlerts(event.target.checked)} />
            <span><strong>Operational alerts</strong><small>Daily inventory and near-expiry alerts for your linked facility.</small></span>
          </label>
          <label className="notif-pref disabled">
            <input type="checkbox" disabled checked={false} readOnly />
            <span><strong>Push notifications · NOT_CONFIGURED</strong><small>No push provider is connected. No push delivery is simulated.</small></span>
          </label>
          <label className="notif-pref disabled">
            <input type="checkbox" disabled checked={false} readOnly />
            <span><strong>Email and SMS · NOT_CONFIGURED</strong><small>No email or SMS provider is connected.</small></span>
          </label>
          <div className="notif-actions">
            <button className="primary" type="button" onClick={() => void savePreferences()} disabled={savingPrefs}>{savingPrefs ? 'Saving…' : 'Save preferences'}</button>
          </div>
          {prefsNotice && <p className="notif-meta" role="status">{prefsNotice}</p>}
          {realtime.preferencesError && <p className="notif-warning">{realtime.preferencesError}</p>}
          <p className="notif-meta">Preferences were last updated: {timeText(realtime.preferences?.updatedAt ?? null)}.</p>
        </section>
      </div>
    </div>
  )
}
