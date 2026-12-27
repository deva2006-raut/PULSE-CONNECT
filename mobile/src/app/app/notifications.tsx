import { useEffect, useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRealtime, realtimeLabel, type NotificationHistory } from '../../realtime/RealtimeContext'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Screen, PageHeader } from '../../components/ui/Screen'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Banner, EmptyState, StatusBadge } from '../../components/ui/States'
import { errorText } from '../../utils/format'

function timeText(value: string | null): string {
  if (!value) return 'not yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

export default function NotificationsScreen() {
  const realtime = useRealtime()
  const { theme } = useTheme()
  const c = theme.colors
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [history, setHistory] = useState<Record<string, NotificationHistory | 'loading' | 'error'>>({})
  const [inAppEnabled, setInAppEnabled] = useState(true)
  const [operationalAlerts, setOperationalAlerts] = useState(true)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [prefsNotice, setPrefsNotice] = useState('')

  useEffect(() => {
    void realtime.refreshNotifications()
  }, [realtime.refreshNotifications])

  useEffect(() => {
    if (realtime.preferences) {
      setInAppEnabled(realtime.preferences.inAppEnabled)
      setOperationalAlerts(realtime.preferences.operationalAlerts)
    }
  }, [realtime.preferences])

  const visible = useMemo(
    () => (filter === 'unread' ? realtime.notifications.filter(item => item.status !== 'READ' && item.status !== 'FAILED') : realtime.notifications),
    [filter, realtime.notifications],
  )

  async function toggleRead(id: string, read: boolean) {
    setBusyId(id)
    setActionError('')
    setNotice('')
    try {
      await realtime.markNotification(id, read)
    } catch (error) {
      setActionError(errorText(error))
    } finally {
      setBusyId(null)
    }
  }

  async function markAll() {
    setActionError('')
    setNotice('')
    try {
      await realtime.markAllNotificationsRead()
      setNotice('All notifications marked as read.')
    } catch (error) {
      setActionError(errorText(error))
    }
  }

  async function toggleHistory(id: string) {
    const existing = history[id]
    if (existing && existing !== 'error') {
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

  const statusWord = realtimeLabel(realtime.status, realtime.stale)

  return (
    <Screen refreshing={realtime.notificationsLoading} onRefresh={() => void realtime.refreshNotifications()}>
      <PageHeader
        eyebrow="Real-time coordination"
        title="Notification centre"
        subtitle={`Stored notifications for your account. Unread: ${realtime.unreadCount}. Push delivery is NOT_CONFIGURED and is never shown as delivered.`}
      />

      {realtime.status !== 'live' ? (
        <Banner tone="warning" title={`Live connection: ${statusWord}`}>
          Showing the last loaded notifications, which may be out of date. The app reconnects automatically and requests a new secure ticket. No background push runs while the app is closed.
        </Banner>
      ) : null}

      {!realtime.preferences?.pushProvider ? null : (
        <Banner tone="info" title="Push provider NOT_CONFIGURED">
          {realtime.preferences.pushProvider.message}
        </Banner>
      )}

      {actionError ? (
        <Banner tone="error" title="Action failed">
          {actionError}
        </Banner>
      ) : null}
      {notice ? (
        <Banner tone="success" title="Updated">
          {notice}
        </Banner>
      ) : null}
      {realtime.notificationsError ? (
        <Banner tone="error" title="Could not load notifications" onRetry={() => void realtime.refreshNotifications()}>
          {realtime.notificationsError}
        </Banner>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button
          label="All"
          size="sm"
          variant={filter === 'all' ? 'primary' : 'secondary'}
          onPress={() => setFilter('all')}
        />
        <Button
          label="Unread"
          size="sm"
          variant={filter === 'unread' ? 'primary' : 'secondary'}
          onPress={() => setFilter('unread')}
        />
        <View style={{ flex: 1 }} />
        <Button label="Mark all read" size="sm" variant="soft" onPress={() => void markAll()} disabled={realtime.unreadCount === 0} />
      </View>

      {realtime.notificationsLoading && realtime.notifications.length === 0 ? (
        <Card padding={16}>
          <AppText variant="small" color="secondary">Loading notifications…</AppText>
        </Card>
      ) : null}

      {!realtime.notificationsLoading && visible.length === 0 ? (
        <EmptyState
          icon="notifications-outline"
          title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          message={filter === 'unread' ? 'You are up to date.' : 'SOS updates and operational alerts for your facility will appear here.'}
        />
      ) : null}

      {visible.map(item => {
        const historyValue = history[item.id]
        const unread = item.status !== 'READ' && item.status !== 'FAILED'
        return (
          <Card key={item.id} padding={14} style={unread ? { borderLeftWidth: 3, borderLeftColor: c.primary } : undefined}>
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <StatusBadge status={item.status} />
                <StatusBadge status={item.channel} />
                <AppText variant="caption" color="muted" style={{ marginLeft: 'auto' }}>
                  {timeText(item.createdAt)}
                </AppText>
              </View>
              <AppText variant="smallStrong">{item.title}</AppText>
              <AppText variant="small" color="secondary">
                {item.body}
              </AppText>
              {item.status === 'FAILED' ? (
                <AppText variant="caption" color="critical">
                  Not delivered. Reason code: {item.lastError ?? 'unknown'}. This notification was not sent and no push delivery is simulated.
                </AppText>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {item.status !== 'FAILED' ? (
                  <Button
                    label={item.status === 'READ' ? 'Mark unread' : 'Mark read'}
                    size="sm"
                    variant="secondary"
                    loading={busyId === item.id}
                    onPress={() => void toggleRead(item.id, item.status !== 'READ')}
                  />
                ) : null}
                <Button
                  label={historyValue && historyValue !== 'error' ? 'Hide history' : 'Delivery history'}
                  size="sm"
                  variant="secondary"
                  onPress={() => void toggleHistory(item.id)}
                />
              </View>
              {historyValue === 'loading' ? (
                <AppText variant="caption" color="muted">Loading delivery history…</AppText>
              ) : null}
              {historyValue === 'error' ? (
                <AppText variant="caption" color="critical">Could not load delivery history. Try again.</AppText>
              ) : null}
              {historyValue && historyValue !== 'loading' && historyValue !== 'error' ? (
                <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingTop: 8, gap: 4 }}>
                  <AppText variant="caption" color="secondary">
                    Delivery: {historyValue.delivery.status} · attempts {historyValue.delivery.attemptCount} · queued {timeText(historyValue.delivery.queuedAt)} · sent {timeText(historyValue.delivery.sentAt)} · delivered {timeText(historyValue.delivery.deliveredAt)} · read {timeText(historyValue.delivery.readAt)}
                  </AppText>
                  <AppText variant="caption" color="secondary">
                    Push provider: {historyValue.delivery.pushProvider.status}. {historyValue.delivery.pushProvider.message}
                  </AppText>
                  {historyValue.attempts.length === 0 ? (
                    <AppText variant="caption" color="muted">No background delivery attempts are recorded yet.</AppText>
                  ) : (
                    historyValue.attempts.map(attempt => (
                      <AppText key={attempt.id} variant="caption" color="muted">
                        Attempt {attempt.attempts}/{attempt.maxAttempts}: {attempt.status}
                        {attempt.lastError ? ` · ${attempt.lastError}` : ''} · {timeText(attempt.updatedAt)}
                      </AppText>
                    ))
                  )}
                  <AppText variant="caption" color="muted">{historyValue.notice}</AppText>
                </View>
              ) : null}
            </View>
          </Card>
        )
      })}

      <Card padding={14}>
        <View style={{ gap: 10 }}>
          <AppText variant="section">Notification preferences</AppText>
          <AppText variant="caption" color="secondary">
            In-app notifications and operational alerts are supported. Push, email and SMS stay NOT_CONFIGURED until a real provider is approved and tested.
          </AppText>
          <Pressable
            onPress={() => setInAppEnabled(value => !value)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: inAppEnabled }}
            style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 10, borderRadius: theme.radius.md, borderWidth: 1, borderColor: c.border }}
          >
            <Ionicons name={inAppEnabled ? 'checkbox' : 'square-outline'} size={20} color={inAppEnabled ? c.primary : c.textMuted} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="smallStrong">In-app notifications</AppText>
              <AppText variant="caption" color="secondary">Stored in your notification centre and sent over the live connection while the app is open.</AppText>
            </View>
          </Pressable>
          <Pressable
            onPress={() => setOperationalAlerts(value => !value)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: operationalAlerts }}
            style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 10, borderRadius: theme.radius.md, borderWidth: 1, borderColor: c.border }}
          >
            <Ionicons name={operationalAlerts ? 'checkbox' : 'square-outline'} size={20} color={operationalAlerts ? c.primary : c.textMuted} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="smallStrong">Operational alerts</AppText>
              <AppText variant="caption" color="secondary">Daily inventory, low-stock and near-expiry alerts for your linked facility.</AppText>
            </View>
          </Pressable>
          <AppText variant="caption" color="muted">
            Push notifications: NOT_CONFIGURED · Email and SMS: NOT_CONFIGURED. No push delivery is simulated.
          </AppText>
          <Button label={savingPrefs ? 'Saving…' : 'Save preferences'} loading={savingPrefs} onPress={() => void savePreferences()} />
          {prefsNotice ? <AppText variant="caption" color="secondary">{prefsNotice}</AppText> : null}
          {realtime.preferencesError ? <AppText variant="caption" color="critical">{realtime.preferencesError}</AppText> : null}
        </View>
      </Card>
    </Screen>
  )
}
