import { useState } from 'react'
import { Platform, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { DonorMatchItem } from '../../api/types'
import { useApi } from '../../hooks/useApi'
import { useRealtime } from '../../realtime/RealtimeContext'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet, PromptSheet } from '../../components/ui/ConfirmSheet'
import { SectionHeader } from '../../components/ui/Screen'
import { bloodGroupLabel, componentLabel, errorText, formatDateTime, isSynthetic } from '../../utils/format'

const DECLINE_REASONS = ['Not available today', 'Too far from my area', 'Health or travel reason', 'Other reason']

interface MatchesPanelProps {
  maxItems?: number
  title?: string
  showViewAll?: boolean
}

export default function MatchesPanel({ maxItems, title = 'Incoming emergency requests', showViewAll = false }: MatchesPanelProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const realtime = useRealtime()
  const matchesApi = useApi(() => apiFetch<{ items: DonorMatchItem[] }>('/matches'), [realtime.revision])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [acceptTarget, setAcceptTarget] = useState<DonorMatchItem | null>(null)
  const [declineTarget, setDeclineTarget] = useState<DonorMatchItem | null>(null)

  const items = matchesApi.data?.items ?? []
  const sorted = [...items].sort((a, b) => {
    const rank = (status: string) => (status === 'NOTIFIED' ? 0 : status === 'BACKUP_QUEUED' ? 1 : 2)
    return rank(a.status) - rank(b.status)
  })
  const visible = maxItems ? sorted.slice(0, maxItems) : sorted

  async function respond(match: DonorMatchItem, response: 'accept' | 'decline', reason?: string) {
    setBusyId(match.id)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`/matches/${match.id}/${response}`, {
        method: 'POST',
        body: response === 'decline' && reason ? { reason } : {},
      })
      setAcceptTarget(null)
      setDeclineTarget(null)
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setNotice(
        response === 'accept'
          ? `Thank you. You accepted ${match.request.code}. A hospital coordinator may contact you. Qualified staff still confirm eligibility and compatibility.`
          : `You declined ${match.request.code}. Thank you for responding.`,
      )
      await matchesApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      setAcceptTarget(null)
      setDeclineTarget(null)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <SectionHeader
        title={title}
        subtitle="Patient identity and exact addresses are hidden. Compatibility notes are candidates only."
        actionLabel={showViewAll ? 'View all' : undefined}
        onAction={showViewAll ? () => router.push('/app/requests') : undefined}
      />
      {notice ? (
        <Banner tone="success" title="Response recorded">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error">{actionError}</Banner> : null}
      {matchesApi.loading && !matchesApi.data ? <LoadingState labelText="Loading your emergency requests..." /> : null}
      {matchesApi.error && !matchesApi.data ? <ErrorState message={errorText(matchesApi.error)} onRetry={matchesApi.reload} /> : null}
      {matchesApi.data && visible.length === 0 ? (
        <EmptyState
          icon="notifications-off-outline"
          title="No emergency requests right now"
          message="You receive a request only when your donor profile is verified, available, and both data processing and location sharing consents are active."
          actionLabel="Review privacy controls"
          onAction={() => router.push('/app/privacy')}
        />
      ) : null}
      {visible.map(match => {
        const synthetic = isSynthetic(match.request.hospitalName, match.request.code)
        const open = match.status === 'NOTIFIED'
        const isBusy = busyId === match.id
        return (
          <Card
            key={match.id}
            padding={15}
            shadow="sm"
            variant={match.request.priority === 'CRITICAL' && open ? 'critical' : 'surface'}
            accessibilityLabel={`Emergency request ${match.request.code} from ${match.request.hospitalName}`}
          >
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: theme.radius.md,
                      backgroundColor: c.surface,
                      borderWidth: 1,
                      borderColor: c.criticalBorder,
                    }}
                  >
                    <AppText variant="section" color="critical">
                      {bloodGroupLabel(match.request.bloodGroup)}
                    </AppText>
                  </View>
                  <View>
                    <AppText variant="bodyStrong">
                      {match.request.code} · {componentLabel(match.request.component)}
                    </AppText>
                    <AppText variant="caption" color="muted">
                      {match.request.unitsRequired} unit{match.request.unitsRequired === 1 ? '' : 's'} needed
                    </AppText>
                  </View>
                </View>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  <StatusBadge status={match.request.priority} />
                  {synthetic ? <SyntheticBadge /> : null}
                </View>
              </View>

              <View style={{ gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons name="business-outline" size={14} color={c.textMuted} />
                  <AppText variant="small" color="secondary" style={{ flex: 1 }}>
                    {match.request.hospitalName} · {match.request.district}, {match.request.state}
                  </AppText>
                </View>
                {match.distanceBand ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Ionicons name="navigate-outline" size={14} color={c.textMuted} />
                    <AppText variant="small" color="secondary">
                      Approximate distance band: {match.distanceBand}
                    </AppText>
                  </View>
                ) : null}
                {match.request.neededBy ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Ionicons name="time-outline" size={14} color={c.textMuted} />
                    <AppText variant="small" color="secondary">
                      Needed by {formatDateTime(match.request.neededBy)}
                    </AppText>
                  </View>
                ) : null}
                {match.expiresAt ? (
                  <AppText variant="caption" color="muted">
                    Respond by {formatDateTime(match.expiresAt)} · Wave {match.wave}
                  </AppText>
                ) : null}
              </View>

              {match.compatibilityNote ? (
                <View style={{ backgroundColor: c.surface, borderRadius: theme.radius.sm + 2, padding: 9 }}>
                  <AppText variant="caption" color="secondary" style={{ lineHeight: 16 }}>
                    {match.compatibilityNote}
                  </AppText>
                </View>
              ) : null}

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <StatusBadge status={match.status} />
                {match.response ? (
                  <AppText variant="caption" color="muted">
                    Responded {formatDateTime(match.response.createdAt)}
                  </AppText>
                ) : null}
              </View>

              {open ? (
                <View style={{ flexDirection: 'row', gap: 9 }}>
                  <Button
                    label="Decline"
                    variant="secondary"
                    onPress={() => {
                      setActionError('')
                      setDeclineTarget(match)
                    }}
                    disabled={isBusy}
                    style={{ flex: 1 }}
                  />
                  <Button
                    label="Accept request"
                    icon="checkmark-circle-outline"
                    onPress={() => {
                      setActionError('')
                      setAcceptTarget(match)
                    }}
                    loading={isBusy && acceptTarget?.id === match.id}
                    disabled={isBusy}
                    style={{ flex: 1.2 }}
                  />
                </View>
              ) : null}
            </View>
          </Card>
        )
      })}

      {matchesApi.error && matchesApi.data ? (
        <Banner tone="warning" title="Could not refresh invitations" onRetry={() => void matchesApi.refresh()}>
          Showing earlier loaded invitations, which may be out of date. {errorText(matchesApi.error)}
        </Banner>
      ) : null}

      <ConfirmSheet
        visible={Boolean(acceptTarget)}
        title="Accept this emergency request?"
        message="Accepting shows the hospital coordinator that you are willing to help. It is not a guarantee of donation or transfusion. Qualified hospital and blood-bank staff confirm compatibility and eligibility."
        confirmLabel="Accept request"
        loading={busyId !== null}
        onCancel={() => setAcceptTarget(null)}
        onConfirm={() => {
          if (acceptTarget) void respond(acceptTarget, 'accept')
        }}
      >
        {acceptTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="bodyStrong">
              {acceptTarget.request.code} · {bloodGroupLabel(acceptTarget.request.bloodGroup)} · {componentLabel(acceptTarget.request.component)}
            </AppText>
            <AppText variant="small" color="secondary" style={{ marginTop: 3 }}>
              {acceptTarget.request.hospitalName} · {acceptTarget.request.district}, {acceptTarget.request.state}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <PromptSheet
        visible={Boolean(declineTarget)}
        title="Decline this request?"
        message="The coordinator will see that you cannot help this time. You can still receive future requests when you are available."
        label="Reason (optional)"
        placeholder="Add a short reason for the coordinator"
        suggestions={DECLINE_REASONS}
        required={false}
        confirmLabel="Decline request"
        tone="danger"
        loading={busyId !== null}
        onCancel={() => setDeclineTarget(null)}
        onConfirm={value => {
          if (declineTarget) void respond(declineTarget, 'decline', value || undefined)
        }}
      />
    </View>
  )
}
