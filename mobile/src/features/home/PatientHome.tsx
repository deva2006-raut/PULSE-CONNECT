import { View } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import type { SosRequest } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { RequestCard } from '../requests/RequestCard'
import { CLOSED_REQUEST_STATUSES, errorText } from '../../utils/format'

const STEPS = [
  { title: 'Describe the need', text: 'Blood group, component, units and hospital. Review every field before sending.', icon: 'create-outline' as const },
  { title: 'Hospital staff verify', text: 'A coordinator checks the request before matching starts.', icon: 'shield-checkmark-outline' as const },
  { title: 'Donors are invited', text: 'Eligible, available donors nearby see a privacy-safe request card.', icon: 'notifications-outline' as const },
  { title: 'Staff coordinate', text: 'Hospital and blood-bank staff confirm responses and fulfilment.', icon: 'people-outline' as const },
]

export default function PatientHome() {
  const { user } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const canList = Boolean(user?.permissions.includes('requests.create') || user?.permissions.includes('requests.read.any'))
  const requestsApi = useApi(() => apiFetch<{ items: SosRequest[] }>('/requests?limit=25'), [], canList)
  const requests = requestsApi.data?.items ?? []
  const openRequests = requests.filter(item => !CLOSED_REQUEST_STATUSES.includes(item.status))
  const firstName = (user?.fullName ?? '').replace(/\[DEMO\]/g, '').trim().split(/\s+/)[0] || 'there'
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Patient & attendant workspace"
        title={`${greeting}, ${firstName}`}
        subtitle="Start an emergency request and follow every step of coordination from one place."
      />

      {requestsApi.error && !requestsApi.data ? <ErrorState message={errorText(requestsApi.error)} onRetry={requestsApi.reload} /> : null}
      {requestsApi.error && requestsApi.data ? (
                  <Banner tone="warning" title="Could not refresh requests" onRetry={() => void requestsApi.refresh()}>
            Showing earlier loaded requests, which may be out of date. {errorText(requestsApi.error)}
          </Banner>
      ) : null}

      <LinearGradient
        colors={[theme.palette.navy[950], theme.palette.navy[800], theme.palette.teal[800]]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ borderRadius: theme.radius.xl, padding: 20, gap: 14 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.palette.red[500] }} />
          <AppText variant="eyebrow" color="white" style={{ opacity: 0.85 }}>
            Emergency blood request
          </AppText>
        </View>
        <View style={{ gap: 5 }}>
          <AppText variant="display" color="white" style={{ fontSize: 28, lineHeight: 34 }}>
            Need blood urgently?
          </AppText>
          <AppText variant="small" color="white" style={{ opacity: 0.82, lineHeight: 19, maxWidth: 520 }}>
            Start a PULSE SOS. You will review every detail and press-and-hold to confirm before anything is sent to the network.
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button
            label="Start PULSE SOS"
            icon="radio-button-on"
            variant="danger"
            size="lg"
            onPress={() => router.push('/app/sos')}
            accessibilityHint="Opens a step-by-step emergency request form with a final hold-to-confirm step."
          />
          <Button label="My requests" icon="list-outline" variant="secondary" size="lg" onPress={() => router.push('/app/requests')} />
        </View>
        <View style={{ flexDirection: 'row', gap: 7, alignItems: 'flex-start', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)', paddingTop: 12 }}>
          <Ionicons name="information-circle-outline" size={15} color="rgba(255,255,255,0.75)" style={{ marginTop: 1 }} />
          <AppText variant="caption" color="white" style={{ opacity: 0.78, flex: 1, lineHeight: 16 }}>
            A request does not guarantee blood availability. A qualified hospital team verifies the request and blood-bank staff confirm compatibility and eligibility.
          </AppText>
        </View>
      </LinearGradient>

      <StatGrid>
        <StatCard label="Active requests" value={requestsApi.loading && !requestsApi.data ? '—' : openRequests.length} detail="Not yet fulfilled, cancelled or expired" icon="pulse-outline" tone="primary" />
        <StatCard label="All requests" value={requestsApi.loading && !requestsApi.data ? '—' : requests.length} detail="Visible to your account" icon="albums-outline" tone="navy" />
        <StatCard label="Account status" value={user?.status === 'ACTIVE' ? 'Active' : (user?.status ?? '—')} detail="Roles: patient access" icon="shield-checkmark-outline" tone="success" />
      </StatGrid>

      <View style={{ gap: 10 }}>
        <SectionHeader title="Your active requests" subtitle="Tap a request to see its live timeline." actionLabel="View all" onAction={() => router.push('/app/requests')} />
        {requestsApi.loading && !requestsApi.data ? <LoadingState labelText="Loading your requests..." /> : null}
        {requestsApi.data && openRequests.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title="No active requests"
            message="When you create a PULSE SOS, its status and timeline will appear here. Emergency? Use the PULSE SOS button above."
            actionLabel="Create a request"
            onAction={() => router.push('/app/sos')}
          />
        ) : null}
        {openRequests.slice(0, 2).map(request => (
          <RequestCard key={request.id} request={request} onPress={() => router.push(`/app/request/${request.id}`)} />
        ))}
      </View>

      <View style={{ gap: 10 }}>
        <SectionHeader title="Quick actions" subtitle="Everything you need during coordination." />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {[
            { label: 'Find hospitals', text: 'Verified hospital directory', icon: 'business-outline' as const, href: '/app/discover' as const, tone: c.primary, soft: c.primarySoft },
            { label: 'Track requests', text: 'Status and timeline', icon: 'git-commit-outline' as const, href: '/app/requests' as const, tone: c.info, soft: c.infoSoft },
            { label: 'My documents', text: 'Upload and share health documents', icon: 'document-text-outline' as const, href: '/app/documents' as const, tone: c.primary, soft: c.primarySoft },
            { label: 'Account & theme', text: 'Profile, appearance, sign out', icon: 'person-circle-outline' as const, href: '/app/account' as const, tone: c.navy, soft: c.navySoft },
          ].map(action => (
            <Card key={action.label} onPress={() => router.push(action.href)} style={{ flex: 1, minWidth: 150 }} padding={14}>
              <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: action.soft, alignItems: 'center', justifyContent: 'center', marginBottom: 9 }}>
                <Ionicons name={action.icon} size={18} color={action.tone} />
              </View>
              <AppText variant="bodyStrong">{action.label}</AppText>
              <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                {action.text}
              </AppText>
            </Card>
          ))}
        </View>
      </View>

      <Card variant="surface" padding={16}>
        <SectionHeader title="How PULSE SOS works" subtitle="Human confirmation at every critical step." />
        <View style={{ gap: 12, marginTop: 12 }}>
          {STEPS.map((step, index) => (
            <View key={step.title} style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={step.icon} size={16} color={c.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText variant="smallStrong">
                  {index + 1}. {step.title}
                </AppText>
                <AppText variant="caption" color="secondary" style={{ marginTop: 2, lineHeight: 16 }}>
                  {step.text}
                </AppText>
              </View>
            </View>
          ))}
        </View>
      </Card>

      <SafetyNote>
        PULSE CONNECT supports coordination only. It never guarantees blood availability, diagnoses, or decides compatibility, donor eligibility or transfusion.
      </SafetyNote>
    </View>
  )
}
