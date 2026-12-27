import { useMemo, useState, type ComponentProps } from 'react'
import { Platform, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { ApiError, apiFetch } from '../../api/client'
import type { RequestMatchSummary, SosRequest, TimelineEntry } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useRealtime } from '../../realtime/RealtimeContext'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet, PromptSheet } from '../../components/ui/ConfirmSheet'
import { Sheet } from '../../components/ui/Sheet'
import { Stepper } from '../../components/ui/SelectChips'
import { Divider, InfoRow, PageHeader, ProgressSteps, SectionHeader, IconButton } from '../../components/ui/Screen'
import {
  bloodGroupLabel,
  componentLabel,
  errorText,
  formatDateTime,
  isSynthetic,
  label,
  relativeTime,
} from '../../utils/format'

type IoniconName = ComponentProps<typeof Ionicons>['name']
type ConfirmAction = 'verify' | 'matching' | 'escalate' | 'confirm' | 'expire' | 'cancel'

interface ConfirmConfig {
  action: ConfirmAction
  title: string
  message: string
  confirmLabel: string
  tone: 'primary' | 'danger'
}

const LIFECYCLE_STEPS = ['Pending', 'Verified', 'Matching', 'Matched', 'In progress', 'Fulfilled']
const CLOSED = ['FULFILLED', 'CANCELLED', 'EXPIRED']

const CONFIRM_COPY: Record<ConfirmAction, Omit<ConfirmConfig, 'action'>> = {
  verify: {
    title: 'Verify this request?',
    message: 'Confirm that the request details are correct. Verification allows hospital staff to start matching. It does not guarantee blood availability.',
    confirmLabel: 'Verify request',
    tone: 'primary',
  },
  matching: {
    title: 'Start donor matching?',
    message: 'The system will find operational candidates who are verified, available and consenting nearby. Matching notes are candidates only. Qualified staff confirm eligibility and compatibility.',
    confirmLabel: 'Start matching',
    tone: 'primary',
  },
  escalate: {
    title: 'Escalate to backup candidates?',
    message: 'Backup donor candidates held for this request will be notified now. Use this when the first wave needs more support or has no open donors left.',
    confirmLabel: 'Escalate request',
    tone: 'primary',
  },
  confirm: {
    title: 'Mark coordination in progress?',
    message: 'A donor accepted this request. Marking it in progress tells the requester that hospital staff are coordinating next steps. Blood-bank staff still confirm donor eligibility and compatibility.',
    confirmLabel: 'Mark in progress',
    tone: 'primary',
  },
  expire: {
    title: 'Expire this request?',
    message: 'The request closes as expired without a recorded fulfilment. Open donor invitations are cancelled. This cannot be undone.',
    confirmLabel: 'Expire request',
    tone: 'danger',
  },
  cancel: {
    title: 'Cancel this request?',
    message: 'The request closes and open donor invitations are cancelled. Add a short reason so staff understand why. This cannot be undone.',
    confirmLabel: 'Cancel request',
    tone: 'danger',
  },
}

function progressIndex(request: SosRequest): number {
  switch (request.status) {
    case 'PENDING':
      return 0
    case 'VERIFIED':
      return 1
    case 'MATCHING':
      return 2
    case 'MATCHED':
      return 3
    case 'IN_PROGRESS':
      return 4
    case 'FULFILLED':
      return 5
    default:
      return 0
  }
}

export default function RequestDetailScreen() {
  const params = useLocalSearchParams<{ id?: string }>()
  const id = typeof params.id === 'string' ? params.id : ''
  const router = useRouter()
  const { user, hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const realtime = useRealtime()
  const requestApi = useApi(() => apiFetch<{ request: SosRequest }>(`/requests/${id}`), [id, realtime.revision], Boolean(id))
  const request = requestApi.data?.request ?? null

  const [confirmConfig, setConfirmConfig] = useState<ConfirmConfig | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [fulfillOpen, setFulfillOpen] = useState(false)
  const [fulfillUnits, setFulfillUnits] = useState(1)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  const canVerify = hasPermission('requests.verify')
  const canCoordinate = hasPermission('requests.coordinate')
  const canCancelOwn = hasPermission('requests.cancel.own')
  const isAdmin = hasPermission('requests.read.any')
  const isRequester = Boolean(request && user && request.patientName && user.roles.includes('PATIENT') && !isAdmin)

  const timeline = useMemo<TimelineEntry[]>(() => request?.timeline ?? [], [request])
  const matches = useMemo<RequestMatchSummary[]>(() => request?.matches ?? [], [request])

  async function perform(action: ConfirmAction, body?: Record<string, unknown>) {
    if (!request) return
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      if (action === 'cancel') {
        const result = await apiFetch<{ request: SosRequest }>(`/requests/${request.id}/cancel`, { method: 'POST', body: body ?? {} })
        requestApi.setData({ request: result.request })
        setNotice('Request cancelled. Open donor invitations were cancelled.')
      } else if (action === 'verify' || action === 'matching' || action === 'escalate' || action === 'confirm' || action === 'expire') {
        const path = action === 'verify' ? 'verify' : action === 'matching' ? 'matching' : action === 'escalate' ? 'escalate' : action === 'confirm' ? 'confirm' : 'expire'
        const result = await apiFetch<{ request: SosRequest }>(`/requests/${request.id}/${path}`, { method: 'POST', body: {} })
        requestApi.setData({ request: result.request })
        setNotice(
          action === 'verify'
            ? 'Request verified. You can start donor matching when ready.'
            : action === 'matching'
              ? 'Matching started. Check the donor candidate list and timeline for details.'
              : action === 'escalate'
                ? 'Backup candidates were activated. Check the timeline for the result.'
                : action === 'confirm'
                  ? 'Request marked in progress. Blood-bank staff must still confirm donor eligibility and compatibility.'
                  : 'Request expired. Open donor invitations were cancelled.',
        )
      }
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setConfirmConfig(null)
      setCancelOpen(false)
    } catch (err) {
      setActionError(errorText(err))
      setConfirmConfig(null)
      setCancelOpen(false)
    } finally {
      setBusy(false)
    }
  }

  async function fulfill() {
    if (!request) return
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      const result = await apiFetch<{ request: SosRequest }>(`/requests/${request.id}/fulfill`, {
        method: 'POST',
        body: { unitsFulfilled: fulfillUnits },
      })
      requestApi.setData({ request: result.request })
      setFulfillOpen(false)
      setNotice('Fulfilment recorded. The request is now closed as fulfilled.')
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
    } catch (err) {
      setActionError(errorText(err))
      setFulfillOpen(false)
    } finally {
      setBusy(false)
    }
  }

  function openConfirm(action: ConfirmAction) {
    setActionError('')
    setNotice('')
    if (action === 'cancel') {
      setCancelOpen(true)
      return
    }
    setConfirmConfig({ action, ...CONFIRM_COPY[action] })
  }

  const back = (
    <IconButton
      icon="arrow-back"
      label="Back to requests"
      onPress={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/app/requests' as never)
      }}
    />
  )

  if (!id) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Request details" title="Request not found" />
        <EmptyState icon="document-text-outline" title="Missing request id" message="Open a request from the requests list." actionLabel="Open requests" onAction={() => router.replace('/app/requests' as never)} />
      </View>
    )
  }

  if (requestApi.loading && !request) {
    return (
      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{back}</View>
        <PageHeader eyebrow="Request details" title="Loading request..." />
        <LoadingState labelText="Loading request, timeline and donor candidates..." />
      </View>
    )
  }

  if (requestApi.error && !request) {
    const notFound = requestApi.error instanceof ApiError && requestApi.error.status === 404
    return (
      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{back}</View>
        <PageHeader eyebrow="Request details" title={notFound ? 'Request not found' : 'Could not load request'} />
        {notFound ? (
          <EmptyState
            icon="lock-closed-outline"
            title="This request is not available"
            message="The request does not exist, or your account does not have access to view it."
            actionLabel="Back to requests"
            onAction={() => router.replace('/app/requests' as never)}
          />
        ) : (
          <ErrorState message={errorText(requestApi.error)} onRetry={requestApi.reload} />
        )}
      </View>
    )
  }

  if (!request) return null

  const closed = CLOSED.includes(request.status)
  const synthetic = isSynthetic(request.patientName, request.hospital.name, request.code)
  const current = progressIndex(request)
  const showActions = !closed
  const canVerifyNow = showActions && request.status === 'PENDING' && canVerify
  const canMatchNow = showActions && request.status === 'VERIFIED' && canCoordinate
  const canEscalateNow = showActions && request.status === 'MATCHING' && canCoordinate
  const canConfirmNow = showActions && request.status === 'MATCHED' && canCoordinate
  const canFulfillNow = showActions && request.status === 'IN_PROGRESS' && canCoordinate
  const canExpireNow = showActions && canCoordinate
  const canCancelNow = showActions && (isAdmin || canCoordinate || (canCancelOwn && isRequester))
  const hasAnyAction = canVerifyNow || canMatchNow || canEscalateNow || canConfirmNow || canFulfillNow || canExpireNow || canCancelNow

  const actions: Array<{ label: string; icon: IoniconName; variant: 'primary' | 'navy' | 'secondary' | 'danger' | 'dangerOutline'; onPress: () => void }> = []
  if (canVerifyNow) actions.push({ label: 'Verify request', icon: 'shield-checkmark-outline', variant: 'primary', onPress: () => openConfirm('verify') })
  if (canMatchNow) actions.push({ label: 'Start matching', icon: 'search-outline', variant: 'primary', onPress: () => openConfirm('matching') })
  if (canEscalateNow) actions.push({ label: 'Escalate to backup', icon: 'trending-up-outline', variant: 'secondary', onPress: () => openConfirm('escalate') })
  if (canConfirmNow) actions.push({ label: 'Mark in progress', icon: 'play-circle-outline', variant: 'primary', onPress: () => openConfirm('confirm') })
  if (canFulfillNow)
    actions.push({
      label: 'Record fulfilment',
      icon: 'checkmark-done-outline',
      variant: 'navy',
      onPress: () => {
        setActionError('')
        setNotice('')
        setFulfillUnits(Math.max(1, Math.min(request.unitsRequired, request.unitsFulfilled || request.unitsRequired)))
        setFulfillOpen(true)
      },
    })
  if (canExpireNow) actions.push({ label: 'Expire request', icon: 'close-circle-outline', variant: 'dangerOutline', onPress: () => openConfirm('expire') })
  if (canCancelNow) actions.push({ label: 'Cancel request', icon: 'ban-outline', variant: 'dangerOutline', onPress: () => openConfirm('cancel') })

  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ paddingTop: 2 }}>{back}</View>
        <View style={{ flex: 1 }}>
          <PageHeader
            eyebrow={isAdmin && !canCoordinate ? 'Request details · admin view' : 'Request details'}
            title={request.code}
            subtitle={`${request.hospital.name} · ${request.district}, ${request.state}`}
            right={
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                {synthetic ? <SyntheticBadge /> : null}
                <StatusBadge status={request.priority} />
                <StatusBadge status={request.status} />
              </View>
            }
          />
        </View>
      </View>

      {notice ? (
        <Banner tone="success" title="Action recorded">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Action failed">{actionError}</Banner> : null}
      {requestApi.error ? (
        <Banner tone="warning" title="Could not refresh request" onRetry={() => void requestApi.refresh()}>
          Showing the last loaded request status, which may be out of date. Do not treat it as current until refresh works. {errorText(requestApi.error)}
        </Banner>
      ) : null}

      {closed ? (
        <Banner tone={request.status === 'CANCELLED' ? 'warning' : request.status === 'EXPIRED' ? 'warning' : 'success'} title={`Request ${label(request.status).toLowerCase()}`}>
          {request.status === 'CANCELLED'
            ? `Closed ${formatDateTime(request.closedAt)}${request.cancelledReason ? ` · Reason: ${request.cancelledReason}` : ''}`
            : request.status === 'EXPIRED'
              ? `Expired ${formatDateTime(request.closedAt)} without a recorded fulfilment. Open donor invitations were cancelled.`
              : `Fulfilled ${formatDateTime(request.closedAt)} · ${request.unitsFulfilled} of ${request.unitsRequired} unit(s) recorded.`}
        </Banner>
      ) : (
        <Card padding={14}>
          <ProgressSteps steps={LIFECYCLE_STEPS} current={current} />
        </Card>
      )}

      {request.isDuplicateSuspect ? (
        <Banner tone="warning" title="Similar active request detected">
          A similar active request from the same account was found in the last 30 minutes. Staff should check for a duplicate before matching. The requester can cancel one request if it was a mistake.
        </Banner>
      ) : null}
      {request.escalated ? (
        <Banner tone="info" title="Escalated request">
          Backup donor candidates were activated. Hospital staff should continue coordinating alternatives if no donor accepts.
        </Banner>
      ) : null}

      <Card padding={16}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <View
            style={{
              minWidth: 64,
              paddingHorizontal: 10,
              paddingVertical: 10,
              borderRadius: theme.radius.md,
              backgroundColor: request.priority === 'CRITICAL' ? c.criticalSoft : c.primarySoft,
              alignItems: 'center',
            }}
          >
            <AppText variant="title" color={request.priority === 'CRITICAL' ? 'critical' : 'primary'}>
              {bloodGroupLabel(request.bloodGroup)}
            </AppText>
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="section">
              {componentLabel(request.component)} · {request.unitsRequired} unit{request.unitsRequired === 1 ? '' : 's'}
            </AppText>
            <AppText variant="small" color="secondary" style={{ marginTop: 2 }}>
              Fulfilled: {request.unitsFulfilled} of {request.unitsRequired} · Search radius {request.searchRadiusKm} km
            </AppText>
          </View>
        </View>
        <Divider />
        <View style={{ marginTop: 8 }}>
          <InfoRow label="Patient" value={`${request.patientName}${request.patientAge !== null ? `, age ${request.patientAge}` : ''}${request.patientGender ? ` · ${label(request.patientGender).toLowerCase()}` : ''}`} />
          <InfoRow label="Hospital" value={request.hospital.name} />
          <InfoRow label="Location" value={[request.area, request.city, request.district, request.state].filter(Boolean).join(', ')} />
          <InfoRow label="Needed by" value={request.neededBy ? formatDateTime(request.neededBy) : 'No deadline set'} />
          <InfoRow label="Created" value={`${formatDateTime(request.createdAt)} (${relativeTime(request.createdAt)})`} />
          <InfoRow label="Contact phone" value={request.hasContactPhone ? 'Provided · encrypted' : 'Not provided'} />
        </View>
      </Card>

      {hasAnyAction ? (
        <Card padding={16}>
          <SectionHeader
            title="Staff actions"
            subtitle="Each step needs confirmation and is written to the audit log. You only see actions allowed for your role."
          />
          <View style={{ gap: 9, marginTop: 12 }}>
            {actions.map(action => (
              <Button key={action.label} label={action.label} icon={action.icon} variant={action.variant} onPress={action.onPress} fullWidth disabled={busy} />
            ))}
          </View>
          {canCoordinate && request.status === 'MATCHING' ? (
            <AppText variant="caption" color="muted" style={{ marginTop: 9 }}>
              Escalation works only when backup candidates exist. If no backup candidates remain, the API tells you.
            </AppText>
          ) : null}
          {isAdmin && !canCoordinate ? (
            <AppText variant="caption" color="muted" style={{ marginTop: 9 }}>
              Your account can view requests. Facility staff with coordination permission verify and coordinate clinical steps.
            </AppText>
          ) : null}
        </Card>
      ) : null}

      <Card padding={16}>
        <SectionHeader
          title="Donor candidates"
          subtitle="Operational candidates only. Donor identities stay private. Final eligibility and compatibility decisions stay with qualified staff."
        />
        {matches.length === 0 ? (
          <AppText variant="small" color="secondary" style={{ marginTop: 10, lineHeight: 19 }}>
            {request.status === 'PENDING'
              ? 'No candidates yet. Hospital staff verify the request first, then start matching.'
              : request.status === 'VERIFIED'
                ? 'No candidates yet. Hospital staff can start matching now.'
                : 'No donor candidates were created for this request. Hospital staff should coordinate alternatives.'}
          </AppText>
        ) : (
          <View style={{ gap: 9, marginTop: 10 }}>
            {matches.map(match => (
              <View key={match.id} style={{ borderWidth: 1, borderColor: c.border, borderRadius: theme.radius.md, padding: 11, gap: 5 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <AppText variant="bodyStrong">
                    {match.donorLabel} · Wave {match.wave}
                  </AppText>
                  <StatusBadge status={match.status} />
                </View>
                <AppText variant="caption" color="secondary">
                  {match.distanceBand ? `${match.distanceBand}` : 'Distance band not available'}
                  {match.respondedAt ? ` · Responded ${formatDateTime(match.respondedAt)}` : ''}
                  {match.expiresAt ? ` · Invite expires ${formatDateTime(match.expiresAt)}` : ''}
                </AppText>
                {match.compatibilityNote ? (
                  <AppText variant="caption" color="muted" style={{ lineHeight: 16 }}>
                    {match.compatibilityNote}
                  </AppText>
                ) : null}
                {match.response ? (
                  <AppText variant="caption" color={match.response.type === 'ACCEPT' ? 'success' : 'critical'}>
                    Response: {match.response.type === 'ACCEPT' ? 'Accepted' : 'Declined'}
                    {match.response.reason ? ` · ${match.response.reason}` : ''}
                  </AppText>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </Card>

      <Card padding={16}>
        <SectionHeader title="Timeline" subtitle="Newest events appear at the bottom. Times come from the live API." />
        {timeline.length === 0 ? (
          <AppText variant="small" color="secondary" style={{ marginTop: 8 }}>
            No timeline entries yet.
          </AppText>
        ) : (
          <View style={{ marginTop: 12, gap: 0 }}>
            {timeline.map((entry, index) => (
              <View key={entry.id} style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ alignItems: 'center', width: 16 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: index === timeline.length - 1 ? c.primary : c.borderStrong, marginTop: 4 }} />
                  {index < timeline.length - 1 ? <View style={{ width: 2, flex: 1, backgroundColor: c.border, marginVertical: 2 }} /> : null}
                </View>
                <View style={{ flex: 1, paddingBottom: 14 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <AppText variant="smallStrong">{label(entry.type).toLowerCase()}</AppText>
                    <AppText variant="caption" color="muted">
                      {formatDateTime(entry.createdAt)}
                    </AppText>
                  </View>
                  <AppText variant="small" color="secondary" style={{ marginTop: 2, lineHeight: 18 }}>
                    {entry.message}
                  </AppText>
                  {entry.actorRole ? (
                    <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                      By {label(entry.actorRole).toLowerCase()}
                    </AppText>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        )}
      </Card>

      <SafetyNote>
        PULSE CONNECT supports coordination only. Final ABO/Rh compatibility, cross-match, donor eligibility and transfusion decisions stay with qualified hospital and blood-bank staff. Request status never guarantees blood availability.
      </SafetyNote>

      <ConfirmSheet
        visible={confirmConfig !== null}
        title={confirmConfig?.title ?? ''}
        message={confirmConfig?.message}
        confirmLabel={confirmConfig?.confirmLabel}
        tone={confirmConfig?.tone ?? 'primary'}
        loading={busy}
        onCancel={() => setConfirmConfig(null)}
        onConfirm={() => {
          if (confirmConfig) void perform(confirmConfig.action)
        }}
      >
        <Card variant="muted" shadow="none" padding={12}>
          <AppText variant="smallStrong">
            {request.code} · {bloodGroupLabel(request.bloodGroup)} · {componentLabel(request.component)} · {request.unitsRequired} unit(s)
          </AppText>
          <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
            {request.hospital.name} · {request.district}, {request.state}
          </AppText>
        </Card>
      </ConfirmSheet>

      <PromptSheet
        visible={cancelOpen}
        title="Cancel this request?"
        message="The request closes and open donor invitations are cancelled. This cannot be undone."
        label="Reason (optional)"
        placeholder="Tell staff why this request is cancelled"
        suggestions={['Request created by mistake', 'Patient condition changed', 'Blood arranged elsewhere']}
        required={false}
        confirmLabel="Cancel request"
        tone="danger"
        loading={busy}
        onCancel={() => setCancelOpen(false)}
        onConfirm={value => {
          void perform('cancel', value ? { reason: value } : {})
        }}
      />

      <Sheet
        visible={fulfillOpen}
        onClose={busy ? () => undefined : () => setFulfillOpen(false)}
        title="Record fulfilment"
        subtitle={`How many units were fulfilled for ${request.code}? Qualified staff must confirm this matches the clinical record.`}
        footer={
          <View style={{ flexDirection: 'row', gap: 10, paddingTop: 4 }}>
            <Button label="Cancel" variant="secondary" onPress={() => setFulfillOpen(false)} disabled={busy} style={{ flex: 1 }} />
            <Button label="Mark fulfilled" variant="navy" onPress={() => void fulfill()} loading={busy} style={{ flex: 1 }} />
          </View>
        }
      >
        <Card variant="muted" shadow="none" padding={12}>
          <AppText variant="small" color="secondary">
            Requested units: {request.unitsRequired}. Recording fulfilment closes the request and cancels open donor invitations.
          </AppText>
        </Card>
        <Stepper label="Units fulfilled" value={fulfillUnits} min={1} max={Math.max(1, request.unitsRequired)} suffix="unit(s)" onChange={setFulfillUnits} />
      </Sheet>
    </View>
  )
}
