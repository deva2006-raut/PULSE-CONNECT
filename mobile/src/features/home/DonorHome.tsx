import { useEffect, useState } from 'react'
import { Platform, Pressable, Switch, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { DonorCard, DonorProfile } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import MatchesPanel from '../donor/MatchesPanel'
import { bloodGroupLabel, errorText, formatDate, isSynthetic } from '../../utils/format'

type AvailabilityValue = 'AVAILABLE' | 'UNAVAILABLE' | 'DO_NOT_DISTURB'

export default function DonorHome() {
  const { user } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const donorApi = useApi(
    async () => {
      const [profileResponse, cardResponse] = await Promise.all([
        apiFetch<{ donor: DonorProfile }>('/donors/me'),
        apiFetch<{ card: DonorCard; donor: DonorProfile }>('/donors/me/card'),
      ])
      return { profile: profileResponse.donor, card: cardResponse.card }
    },
    [],
  )
  const [pending, setPending] = useState<AvailabilityValue | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [blockedConsent, setBlockedConsent] = useState(false)

  const profile = donorApi.data?.profile ?? null
  const card = donorApi.data?.card ?? null
  const firstName = (user?.fullName ?? '').replace(/\[DEMO\]/g, '').trim().split(/\s+/)[0] || 'donor'

  useEffect(() => {
    if (profile) {
      setNotice('')
      setActionError('')
    }
  }, [profile?.availability])

  function requestChange(next: AvailabilityValue) {
    setActionError('')
    setNotice('')
    setBlockedConsent(false)
    if (!profile || profile.availability === next) return
    if (next === 'AVAILABLE') {
      const hasData = profile.consents.some(item => item.type === 'DATA_PROCESSING' && item.granted)
      const hasLocation = profile.consents.some(item => item.type === 'LOCATION_SHARING' && item.granted)
      if (!hasData || !hasLocation) {
        setBlockedConsent(true)
        return
      }
    }
    setPending(next)
  }

  async function applyAvailability(next: AvailabilityValue) {
    setBusy(true)
    setActionError('')
    try {
      await apiFetch<{ donor: DonorProfile }>('/donors/me/availability', {
        method: 'PATCH',
        body: { availability: next },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setPending(null)
      await donorApi.refresh()
      setNotice(
        next === 'AVAILABLE'
          ? 'You are marked available. Hospital and blood-bank staff still confirm eligibility and compatibility for every request.'
          : next === 'DO_NOT_DISTURB'
            ? 'Do not disturb is on. You will not be invited to new requests until you become available again.'
            : 'You are marked unavailable. You will not be invited to new requests.',
      )
    } catch (err) {
      setActionError(errorText(err))
      setPending(null)
    } finally {
      setBusy(false)
    }
  }

  if (donorApi.loading && !donorApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title={`Welcome, ${firstName}`} subtitle="Loading your donor profile from the live API." />
        <LoadingState labelText="Loading donor profile, card and consents..." />
      </View>
    )
  }

  if (donorApi.error && !donorApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title={`Welcome, ${firstName}`} subtitle="Your donor dashboard could not load." />
        <ErrorState message={errorText(donorApi.error)} onRetry={donorApi.reload} />
      </View>
    )
  }

  if (donorApi.data && !profile) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title={`Welcome, ${firstName}`} />
        <EmptyState icon="person-add-outline" title="No donor profile found" message="This account has the donor role but no donor profile. Register as a donor or contact a Super Admin." />
      </View>
    )
  }

  if (!profile || !card) return null

  const available = profile.availability === 'AVAILABLE'
  const dataConsent = profile.consents.find(item => item.type === 'DATA_PROCESSING')?.granted ?? false
  const locationConsent = profile.consents.find(item => item.type === 'LOCATION_SHARING')?.granted ?? false
  const missingConsent = !dataConsent || !locationConsent
  const syntheticDonor = isSynthetic(profile.fullName)

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Donor workspace"
        title={`${available ? 'Ready to help' : 'Thank you'}, ${firstName}`}
        subtitle="Your availability, incoming requests, donation card and privacy controls are all here."
        right={syntheticDonor ? <SyntheticBadge /> : null}
      />

      {notice ? (
        <Banner tone="success" title="Availability updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error">{actionError}</Banner> : null}
      {blockedConsent ? (
        <Banner tone="warning" title="Consent needed before becoming available">
          Grant both data processing and location sharing consent. Matching uses your coarse area only, never your exact address.
          <View style={{ flexDirection: 'row', marginTop: 8 }}>
            <Button label="Open privacy controls" size="sm" variant="secondary" icon="lock-closed-outline" onPress={() => router.push('/app/privacy')} />
          </View>
        </Banner>
      ) : null}
      {donorApi.error ? (
        <Banner tone="warning" title="Could not refresh donor data" onRetry={() => void donorApi.refresh()}>
          Showing earlier loaded donor data, which may be out of date. {errorText(donorApi.error)}
        </Banner>
      ) : null}

      <Card padding={16} shadow="sm">
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
              style={{
                width: 58,
                height: 58,
                borderRadius: 18,
                backgroundColor: c.primarySoft,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: c.border,
              }}
            >
              <AppText variant="title" color="primary">
                {bloodGroupLabel(profile.bloodGroup)}
              </AppText>
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <AppText variant="section">{profile.fullName}</AppText>
              <AppText variant="small" color="secondary">
                {profile.approxArea ? `${profile.approxArea} · ` : ''}
                {profile.district ?? 'District not set'}, {profile.state ?? 'State not set'}
              </AppText>
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
                <StatusBadge status={profile.verificationStatus} />
                <StatusBadge status={profile.availability} />
              </View>
            </View>
          </View>

          <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingTop: 13, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">Available for emergency requests</AppText>
                <AppText variant="caption" color="muted" style={{ marginTop: 2, lineHeight: 16 }}>
                  When on, verified available donors can be invited to nearby requests. You can change this at any time.
                </AppText>
              </View>
              <Switch
                value={available}
                onValueChange={value => requestChange(value ? 'AVAILABLE' : 'UNAVAILABLE')}
                trackColor={{ false: c.borderStrong, true: theme.palette.teal[500] }}
                thumbColor={available ? c.surface : c.surface}
                accessibilityLabel="Toggle donor availability"
                accessibilityHint="Asks for confirmation before changing your availability."
              />
            </View>
            {profile.availability === 'DO_NOT_DISTURB' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppText variant="caption" color="warning" style={{ flex: 1 }}>
                  Do not disturb is on. You will not be invited to new requests.
                </AppText>
                <Button label="Set unavailable" size="sm" variant="secondary" onPress={() => requestChange('UNAVAILABLE')} />
              </View>
            ) : available ? (
              <Pressable onPress={() => requestChange('DO_NOT_DISTURB')} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
                <AppText variant="caption" color="secondary" style={{ textDecorationLine: 'underline' }}>
                  Pause all invites (do not disturb)
                </AppText>
              </Pressable>
            ) : null}
            {missingConsent ? (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: c.warningSoft, borderRadius: theme.radius.sm + 2, padding: 10 }}>
                <Ionicons name="warning-outline" size={15} color={c.warning} style={{ marginTop: 1 }} />
                <AppText variant="caption" color="warning" style={{ flex: 1, lineHeight: 16 }}>
                  Matching needs data processing and location sharing consent. Review privacy controls to turn them on.
                </AppText>
              </View>
            ) : null}
          </View>
        </View>
      </Card>

      <StatGrid>
        <StatCard label="Completed donations" value={card.completedDonations} detail="Recorded by blood banks" icon="heart-outline" tone="success" />
        <StatCard label="Units donated" value={card.totalUnits} detail="From completed records" icon="water-outline" tone="primary" />
        <StatCard label="Last donation" value={card.lastDonationDate ? formatDate(card.lastDonationDate) : 'None yet'} detail="Staff confirm eligibility" icon="calendar-outline" tone="navy" />
      </StatGrid>

      <MatchesPanel title="Incoming emergency requests" maxItems={2} showViewAll />

      <View style={{ gap: 10 }}>
        <SectionHeader title="Donor tools" subtitle="Your card, privacy controls and verified hospitals." />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {[
            { label: 'Digital donor card', text: 'Share your blood group and status', icon: 'card-outline' as const, href: '/app/card' as const },
            { label: 'Privacy & consent', text: 'Control matching and notifications', icon: 'lock-closed-outline' as const, href: '/app/privacy' as const },
            { label: 'My documents', text: 'Upload and share health documents', icon: 'document-text-outline' as const, href: '/app/documents' as const },
            { label: 'Verified hospitals', text: 'Discovery directory', icon: 'business-outline' as const, href: '/app/discover' as const },
          ].map(item => (
            <Card key={item.label} onPress={() => router.push(item.href)} style={{ flex: 1, minWidth: 150 }} padding={14}>
              <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 9 }}>
                <Ionicons name={item.icon} size={18} color={c.primary} />
              </View>
              <AppText variant="bodyStrong">{item.label}</AppText>
              <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                {item.text}
              </AppText>
            </Card>
          ))}
        </View>
      </View>

      <SafetyNote>
        Donor eligibility, health checks and compatibility are decided by qualified blood-bank staff. PULSE CONNECT only coordinates willingness and approximate location.
      </SafetyNote>

      <ConfirmSheet
        visible={pending !== null}
        title={pending === 'AVAILABLE' ? 'Become available?' : pending === 'DO_NOT_DISTURB' ? 'Pause all invites?' : 'Become unavailable?'}
        message={
          pending === 'AVAILABLE'
            ? 'Verified available donors can be invited to nearby emergency requests. Your exact address is never shared. Staff still confirm eligibility and compatibility.'
            : pending === 'DO_NOT_DISTURB'
              ? 'You will not be invited to new requests until you become available again. Existing matches are not changed.'
              : 'You will not be invited to new emergency requests. Existing matches are not changed.'
        }
        confirmLabel={pending === 'AVAILABLE' ? 'Become available' : pending === 'DO_NOT_DISTURB' ? 'Pause invites' : 'Become unavailable'}
        tone={pending === 'AVAILABLE' ? 'primary' : 'danger'}
        loading={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) void applyAvailability(pending)
        }}
      >
        <Card variant="muted" shadow="none" padding={12}>
          <AppText variant="small" color="secondary">
            Current status: {profile.availability.replaceAll('_', ' ')} · Verification: {profile.verificationStatus}
          </AppText>
        </Card>
      </ConfirmSheet>
    </View>
  )
}
