import { View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import type { DonationItem, DonorCard, DonorProfile } from '../../api/types'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Divider, InfoRow, PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { bloodGroupLabel, componentLabel, errorText, formatDate, formatDateTime, isSynthetic, label } from '../../utils/format'

interface CardData {
  card: DonorCard
  donor: DonorProfile
  donations: DonationItem[]
}

export default function DonorCardScreen() {
  const { theme } = useTheme()
  const router = useRouter()
  const dataApi = useApi<CardData>(async () => {
    const [cardResponse, donationsResponse] = await Promise.all([
      apiFetch<{ card: DonorCard; donor: DonorProfile }>('/donors/me/card'),
      apiFetch<{ items: DonationItem[] }>('/donors/me/donations?limit=25'),
    ])
    return { card: cardResponse.card, donor: cardResponse.donor, donations: donationsResponse.items }
  }, [])
  const data = dataApi.data

  if (dataApi.loading && !data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title="Digital donor card" subtitle="Loading your card and donation history from the live API." />
        <LoadingState labelText="Loading donor card and donation history..." />
      </View>
    )
  }
  if (dataApi.error && !data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Donor workspace" title="Digital donor card" />
        <ErrorState message={errorText(dataApi.error)} onRetry={dataApi.reload} />
      </View>
    )
  }
  if (!data) return null

  const { card, donations } = data
  const synthetic = isSynthetic(card.fullName)
  const area = [card.approxArea, card.district, card.state].filter(Boolean).join(', ') || 'Area not set'

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Donor workspace"
        title="Digital donor card"
        subtitle="Show this card at a participating blood bank. Staff confirm your identity and eligibility at each visit."
        right={synthetic ? <SyntheticBadge /> : null}
      />

      {dataApi.error ? (
        <Banner tone="warning" title="Could not refresh card and history" onRetry={() => void dataApi.refresh()}>
          {errorText(dataApi.error)}
        </Banner>
      ) : null}

      <LinearGradient
        colors={[theme.palette.navy[950], theme.palette.navy[800], theme.palette.teal[800]]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ borderRadius: theme.radius.xl, padding: 20, gap: 16, overflow: 'hidden' }}
      >
        <View pointerEvents="none" style={{ position: 'absolute', right: -46, top: -52, width: 170, height: 170, borderRadius: 85, borderWidth: 26, borderColor: 'rgba(255,255,255,0.06)' }} />
        <View pointerEvents="none" style={{ position: 'absolute', right: 20, bottom: -70, width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(20,184,166,0.12)' }} />

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 30, height: 30, borderRadius: 9, backgroundColor: theme.palette.teal[500], alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="pulse" size={17} color="#FFFFFF" />
            </View>
            <View>
              <AppText variant="eyebrow" color="white" style={{ opacity: 0.92 }}>
                PULSE CONNECT
              </AppText>
              <AppText variant="caption" color="white" style={{ opacity: 0.65 }}>
                Donor card
              </AppText>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.08)' }}>
            <Ionicons name="shield-checkmark-outline" size={13} color="#FFFFFF" />
            <AppText variant="caption" color="white" style={{ fontFamily: 'DMSans_600SemiBold' }}>
              Digital · not a government ID
            </AppText>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <View
            style={{
              minWidth: 86,
              paddingHorizontal: 12,
              paddingVertical: 12,
              borderRadius: theme.radius.lg,
              backgroundColor: 'rgba(255,255,255,0.1)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.18)',
              alignItems: 'center',
            }}
          >
            <AppText color="white" style={{ fontFamily: 'Manrope_800ExtraBold', fontSize: 34, lineHeight: 38 }}>
              {bloodGroupLabel(card.bloodGroup)}
            </AppText>
            <AppText variant="caption" color="white" style={{ opacity: 0.7 }}>
              Blood group
            </AppText>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <AppText variant="caption" color="white" style={{ opacity: 0.65 }}>
              Donor
            </AppText>
            <AppText variant="title" color="white" style={{ fontSize: 21, lineHeight: 26 }} numberOfLines={2}>
              {card.fullName}
            </AppText>
            <AppText variant="small" color="white" style={{ opacity: 0.78 }} numberOfLines={1}>
              {area}
            </AppText>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
              <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)' }}>
                <AppText variant="caption" color="white" style={{ fontFamily: 'DMSans_600SemiBold' }}>
                  {label(card.availability).toLowerCase()}
                </AppText>
              </View>
              <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)' }}>
                <AppText variant="caption" color="white" style={{ fontFamily: 'DMSans_600SemiBold' }}>
                  {label(card.verificationStatus).toLowerCase()}
                </AppText>
              </View>
            </View>
          </View>
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)', paddingTop: 12, flexWrap: 'wrap' }}>
          <View>
            <AppText variant="caption" color="white" style={{ opacity: 0.6 }}>
              Card ID
            </AppText>
            <AppText variant="mono" color="white" style={{ fontSize: 13 }}>
              {card.cardId}
            </AppText>
          </View>
          <View>
            <AppText variant="caption" color="white" style={{ opacity: 0.6 }}>
              Member since
            </AppText>
            <AppText variant="smallStrong" color="white">
              {formatDate(card.memberSince)}
            </AppText>
          </View>
          <View>
            <AppText variant="caption" color="white" style={{ opacity: 0.6 }}>
              Completed donations
            </AppText>
            <AppText variant="smallStrong" color="white">
              {card.completedDonations} · {card.totalUnits} unit(s)
            </AppText>
          </View>
        </View>

        <AppText variant="caption" color="white" style={{ opacity: 0.7, lineHeight: 16 }}>
          {card.note}
        </AppText>
      </LinearGradient>

      <StatGrid>
        <StatCard label="Completed donations" value={card.completedDonations} detail="Recorded by blood banks" icon="heart-outline" tone="success" />
        <StatCard label="Units donated" value={card.totalUnits} detail="From completed records" icon="water-outline" tone="primary" />
        <StatCard label="Last donation" value={card.lastDonationDate ? formatDate(card.lastDonationDate) : 'None yet'} detail="Staff confirm eligibility" icon="calendar-outline" tone="navy" />
      </StatGrid>

      <Card padding={16}>
        <SectionHeader title="Card details" subtitle="Only privacy-safe fields appear on this card." />
        <View style={{ marginTop: 8 }}>
          <InfoRow label="Card ID" value={card.cardId} mono />
          <InfoRow label="Blood group" value={bloodGroupLabel(card.bloodGroup)} />
          <InfoRow label="Availability" value={label(card.availability).toLowerCase()} />
          <InfoRow label="Verification" value={label(card.verificationStatus).toLowerCase()} />
          <InfoRow label="Approximate area" value={area} />
          <InfoRow label="Matching readiness" value={card.matchingReady ? 'Ready for matching' : 'Not ready — check privacy consents'} />
          <InfoRow label="Member since" value={formatDate(card.memberSince)} />
          <InfoRow label="Last donation" value={card.lastDonationDate ? formatDate(card.lastDonationDate) : 'None recorded'} />
        </View>
        <Divider />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
          <Button label="Privacy & consent" icon="lock-closed-outline" variant="secondary" size="sm" onPress={() => router.push('/app/privacy')} />
          <Button label="Refresh" icon="refresh" variant="ghost" size="sm" onPress={() => void dataApi.refresh()} />
        </View>
      </Card>

      <View style={{ gap: 10 }}>
        <SectionHeader title="Donation history" subtitle="Records are shown only when a blood bank or hospital records them. Staff confirm every donation and deferral." />
        {donations.length === 0 ? (
          <EmptyState
            icon="time-outline"
            title="No donation records yet"
            message="After a participating blood bank completes and records a donation, it will appear here with its status, facility and certificate code. PULSE CONNECT does not invent donation records."
            actionLabel="Refresh history"
            onAction={() => void dataApi.refresh()}
          />
        ) : (
          donations.map(item => (
            <Card key={item.id} padding={14} variant="surface">
              <View style={{ gap: 7 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <AppText variant="bodyStrong">
                    {bloodGroupLabel(item.bloodGroup)} · {item.component ? componentLabel(item.component.code) : 'Blood component'} · {item.units} unit(s)
                  </AppText>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {isSynthetic(item.bloodBank?.name, item.hospital?.name, item.certificateCode) ? <SyntheticBadge /> : null}
                    <StatusBadge status={item.status} />
                  </View>
                </View>
                <AppText variant="small" color="secondary">
                  {item.bloodBank?.name ?? item.hospital?.name ?? 'Facility not recorded'}
                  {item.bloodBank && item.hospital ? ` · ${item.hospital.name}` : ''}
                </AppText>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <AppText variant="caption" color="muted">
                    {item.donatedAt ? `Donated ${formatDateTime(item.donatedAt)}` : item.scheduledAt ? `Scheduled ${formatDateTime(item.scheduledAt)}` : `Recorded ${formatDate(item.createdAt)}`}
                  </AppText>
                  {item.certificateCode ? (
                    <AppText variant="caption" color="secondary">
                      Certificate {item.certificateCode}
                    </AppText>
                  ) : null}
                </View>
                {item.deferralReason ? (
                  <AppText variant="caption" color="warning" style={{ lineHeight: 16 }}>
                    Deferral note: {item.deferralReason}
                  </AppText>
                ) : null}
              </View>
            </Card>
          ))
        )}
      </View>

      <SafetyNote>
        Blood-bank staff confirm your identity and eligibility at each visit. This digital card is for coordination only. It is not a government ID, a medical certificate or proof of eligibility to donate.
      </SafetyNote>
    </View>
  )
}
