import { useState, type ComponentProps } from 'react'
import { Platform, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { DonorConsent, DonorProfile } from '../../api/types'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, ErrorState, LoadingState, SafetyNote, StatusBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { PageHeader, SectionHeader } from '../../components/ui/Screen'
import { errorText, formatDateTime, label } from '../../utils/format'

type IoniconName = ComponentProps<typeof Ionicons>['name']

const CONSENT_ORDER = ['DATA_PROCESSING', 'LOCATION_SHARING', 'NOTIFICATIONS', 'EMERGENCY_CONTACT'] as const
type ConsentType = (typeof CONSENT_ORDER)[number]

const CONSENT_META: Record<ConsentType, { title: string; description: string; grantNote: string; revokeNote: string; icon: IoniconName; matching: boolean }> = {
  DATA_PROCESSING: {
    title: 'Data processing',
    description: 'Lets PULSE CONNECT process your donor profile, blood group and verified status to coordinate emergency requests.',
    grantNote: 'You allow PULSE CONNECT to process your donor profile for emergency coordination.',
    revokeNote: 'Revoking this consent sets your availability to UNAVAILABLE and stops matching until you grant it again. Your account and donation history stay intact.',
    icon: 'server-outline',
    matching: true,
  },
  LOCATION_SHARING: {
    title: 'Location sharing',
    description: 'Lets matching use your approximate area and coarse map position to find nearby requests. Your exact address is never shown to requesters or donors.',
    grantNote: 'You allow matching to use your approximate area. Exact coordinates and addresses are never shown to requesters.',
    revokeNote: 'Revoking this consent sets your availability to UNAVAILABLE and stops matching until you grant it again. Requesters never see your exact location.',
    icon: 'navigate-outline',
    matching: true,
  },
  NOTIFICATIONS: {
    title: 'Notifications',
    description: 'Allows PULSE CONNECT to send in-app alerts about emergency requests, responses and account activity.',
    grantNote: 'You allow PULSE CONNECT to send you in-app notifications about relevant requests and account activity.',
    revokeNote: 'You will stop receiving in-app notifications about new requests. You can still open the app and check requests manually.',
    icon: 'notifications-outline',
    matching: false,
  },
  EMERGENCY_CONTACT: {
    title: 'Emergency contact',
    description: 'Allows authorized hospital staff to contact your emergency contact only during an active coordination that involves you.',
    grantNote: 'You allow authorized hospital staff to contact your emergency contact during active coordination. They never see it in public views.',
    revokeNote: 'Authorized hospital staff will not use an emergency contact for coordination. Your availability for matching is not changed by this consent.',
    icon: 'call-outline',
    matching: false,
  },
}

function emptyConsent(type: string): DonorConsent {
  return { type, granted: false, version: null, grantedAt: null, revokedAt: null }
}

export default function PrivacyScreen() {
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const consentsApi = useApi(() => apiFetch<{ items: DonorConsent[] }>('/donors/me/consents'), [])
  const donorApi = useApi(() => apiFetch<{ donor: DonorProfile }>('/donors/me'), [])
  const [target, setTarget] = useState<{ type: ConsentType; grant: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')

  const donor = donorApi.data?.donor ?? null
  const rawItems = consentsApi.data?.items ?? []
  const merged = CONSENT_ORDER.map(type => ({
    type,
    meta: CONSENT_META[type],
    consent: rawItems.find(item => item.type === type) ?? emptyConsent(type),
  }))
  const dataConsent = merged.find(item => item.type === 'DATA_PROCESSING')?.consent.granted ?? false
  const locationConsent = merged.find(item => item.type === 'LOCATION_SHARING')?.consent.granted ?? false
  const matchingConsentsOk = dataConsent && locationConsent
  const availability = donor?.availability ?? null
  const verification = donor?.verificationStatus ?? null

  async function apply() {
    if (!target) return
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      await apiFetch('/donors/me/consents', {
        method: 'POST',
        body: { type: target.type, granted: target.grant },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      const meta = CONSENT_META[target.type]
      const wasGrant = target.grant
      const type = target.type
      setTarget(null)
      await Promise.all([consentsApi.refresh(), donorApi.refresh()])
      if (!wasGrant && meta.matching) {
        setNotice(`${meta.title} consent revoked. Your availability is now UNAVAILABLE and matching stops until you grant both matching consents again. Donation history and your account stay intact.`)
      } else if (wasGrant && type === 'DATA_PROCESSING' || wasGrant && type === 'LOCATION_SHARING') {
        setNotice(`${meta.title} consent granted. When both data processing and location sharing consents are on, you can become available for matching in Home.`)
      } else {
        setNotice(`${meta.title} consent ${wasGrant ? 'granted' : 'revoked'}.`)
      }
    } catch (err) {
      setActionError(errorText(err))
      setTarget(null)
    } finally {
      setBusy(false)
    }
  }

  if (consentsApi.loading && !consentsApi.data && !donorApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title="Privacy & consent" subtitle="Loading your consent records from the live API." />
        <LoadingState labelText="Loading consents and donor profile..." />
      </View>
    )
  }
  if (consentsApi.error && !consentsApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title="Privacy & consent" />
        <ErrorState message={errorText(consentsApi.error)} onRetry={consentsApi.reload} />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Donor workspace"
        title="Privacy & consent"
        subtitle="You control how PULSE CONNECT uses your donor profile. Every change is recorded in the audit log."
      />

      {notice ? (
        <Banner tone="success" title="Consent updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Could not update consent">{actionError}</Banner> : null}
      {consentsApi.error || donorApi.error ? (
        <Banner
          tone="warning"
          title="Could not refresh consent data"
          onRetry={() => {
            void consentsApi.refresh()
            void donorApi.refresh()
          }}
        >
          {errorText(consentsApi.error ?? donorApi.error)}
        </Banner>
      ) : null}

      <Card padding={16} variant={matchingConsentsOk ? 'surface' : 'warning'}>
        <SectionHeader title="Matching readiness" subtitle="Matching needs both data processing and location sharing consent, plus a verified donor profile and AVAILABLE status." />
        <View style={{ gap: 9, marginTop: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <AppText variant="small" color="secondary">
              Matching consents
            </AppText>
            <StatusBadge status={matchingConsentsOk ? 'VERIFIED' : 'PENDING'} labelText={matchingConsentsOk ? 'Both granted' : 'Action needed'} />
          </View>
          {availability ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <AppText variant="small" color="secondary">
                Availability
              </AppText>
              <StatusBadge status={availability} />
            </View>
          ) : null}
          {verification ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <AppText variant="small" color="secondary">
                Verification
              </AppText>
              <StatusBadge status={verification} />
            </View>
          ) : null}
          {!matchingConsentsOk ? (
            <AppText variant="caption" color="warning" style={{ lineHeight: 16 }}>
              Grant both Data processing and Location sharing below, then set your availability to Available in Home.
            </AppText>
          ) : availability !== 'AVAILABLE' ? (
            <AppText variant="caption" color="secondary" style={{ lineHeight: 16 }}>
              Matching consents are on. You are currently {label(availability ?? 'UNAVAILABLE').toLowerCase()}. Set availability to Available in Home to receive requests.
            </AppText>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 4 }}>
            <Button label="Go to Home" icon="home-outline" size="sm" variant="secondary" onPress={() => router.replace('/app' as never)} />
            <Button label="Digital donor card" icon="card-outline" size="sm" variant="ghost" onPress={() => router.push('/app/card')} />
          </View>
        </View>
      </Card>

      <View style={{ gap: 10 }}>
        <SectionHeader title="Your consents" subtitle="Grant or revoke each consent at any time. Revoking a matching consent also sets you unavailable." />
        {merged.map(({ type, meta, consent }) => (
          <Card key={type} padding={15}>
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
                <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: consent.granted ? c.successSoft : c.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name={meta.icon} size={18} color={consent.granted ? c.success : c.textSecondary} />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <AppText variant="section">{meta.title}</AppText>
                    <StatusBadge status={consent.granted ? 'VERIFIED' : 'CANCELLED'} labelText={consent.granted ? 'Granted' : 'Not granted'} />
                  </View>
                  <AppText variant="small" color="secondary" style={{ lineHeight: 18 }}>
                    {meta.description}
                  </AppText>
                </View>
              </View>
              <View style={{ backgroundColor: c.surfaceMuted, borderRadius: theme.radius.sm + 2, padding: 10, gap: 2 }}>
                <AppText variant="caption" color="secondary">
                  {consent.granted && consent.grantedAt ? `Granted ${formatDateTime(consent.grantedAt)}` : consent.revokedAt ? `Revoked ${formatDateTime(consent.revokedAt)}` : 'No active consent record'}
                  {consent.version ? ` · Version ${consent.version}` : ''}
                </AppText>
                {meta.matching ? (
                  <AppText variant="caption" color="muted">
                    Required for matching. Revoking sets availability to UNAVAILABLE.
                  </AppText>
                ) : null}
              </View>
              <View style={{ flexDirection: 'row' }}>
                {consent.granted ? (
                  <Button
                    label="Revoke consent"
                    icon="close-circle-outline"
                    variant="dangerOutline"
                    size="sm"
                    onPress={() => {
                      setActionError('')
                      setNotice('')
                      setTarget({ type, grant: false })
                    }}
                  />
                ) : (
                  <Button
                    label="Grant consent"
                    icon="checkmark-circle-outline"
                    variant="primary"
                    size="sm"
                    onPress={() => {
                      setActionError('')
                      setNotice('')
                      setTarget({ type, grant: true })
                    }}
                  />
                )}
              </View>
            </View>
          </Card>
        ))}
      </View>

      <SafetyNote>
        PULSE CONNECT uses your donor data only for emergency coordination. Requesters and donors never see your exact address, contact details or full identity. Final eligibility and compatibility decisions stay with qualified blood-bank staff.
      </SafetyNote>

      <ConfirmSheet
        visible={target !== null}
        title={target ? `${target.grant ? 'Grant' : 'Revoke'} ${CONSENT_META[target.type].title.toLowerCase()} consent?` : ''}
        message={target ? (target.grant ? CONSENT_META[target.type].grantNote : CONSENT_META[target.type].revokeNote) : undefined}
        confirmLabel={target ? (target.grant ? 'Grant consent' : 'Revoke consent') : 'Confirm'}
        tone={target?.grant ? 'primary' : 'danger'}
        loading={busy}
        onCancel={() => setTarget(null)}
        onConfirm={() => void apply()}
      >
        {target ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="small" color="secondary">
              {CONSENT_META[target.type].description}
            </AppText>
            {!target.grant && CONSENT_META[target.type].matching ? (
              <AppText variant="caption" color="warning" style={{ marginTop: 6 }}>
                This also sets your availability to UNAVAILABLE.
              </AppText>
            ) : null}
          </Card>
        ) : null}
      </ConfirmSheet>
    </View>
  )
}
