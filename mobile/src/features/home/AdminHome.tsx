import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useTheme } from '../../theme/ThemeProvider'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import type { BloodBankOwner, HospitalOwner, SosRequest } from '../../api/types'
import { useApi } from '../../hooks/useApi'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { RequestCard } from '../requests/RequestCard'
import { CLOSED_REQUEST_STATUSES, errorText } from '../../utils/format'

export default function AdminHome() {
  const router = useRouter()
  const { hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const overviewApi = useApi(async () => {
    const [hospitals, banks, requests] = await Promise.all([
      apiFetch<{ items: HospitalOwner[] }>('/admin/hospitals?verificationStatus=PENDING&limit=25'),
      apiFetch<{ items: BloodBankOwner[] }>('/admin/blood-banks?verificationStatus=PENDING&limit=25'),
      apiFetch<{ items: SosRequest[] }>('/requests?limit=10'),
    ])
    return { hospitals: hospitals.items, banks: banks.items, requests: requests.items }
  }, [])
  const data = overviewApi.data
  const openRequests = (data?.requests ?? []).filter(item => !CLOSED_REQUEST_STATUSES.includes(item.status))
  const pendingCount = (data?.hospitals.length ?? 0) + (data?.banks.length ?? 0)

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Platform admin workspace"
        title="Platform overview"
        subtitle="Review pending facility verifications and keep an eye on live SOS requests."
      />

      {overviewApi.error && !data ? <ErrorState message={errorText(overviewApi.error)} onRetry={overviewApi.reload} /> : null}
      {overviewApi.error && data ? (
        <Banner tone="warning" title="Could not refresh overview" onRetry={() => void overviewApi.refresh()}>
          Showing earlier loaded counts, which may be out of date. {errorText(overviewApi.error)}
        </Banner>
      ) : null}
      {overviewApi.loading && !data ? <LoadingState labelText="Loading platform overview..." /> : null}

      {data ? (
        <>
          <StatGrid>
            <StatCard label="Pending hospitals" value={data.hospitals.length} detail="Waiting for verification review" icon="business-outline" tone={data.hospitals.length > 0 ? 'warning' : 'success'} />
            <StatCard label="Pending blood banks" value={data.banks.length} detail="Waiting for verification review" icon="water-outline" tone={data.banks.length > 0 ? 'warning' : 'success'} />
            <StatCard label="Recent requests" value={data.requests.length} detail="Latest records visible to admins" icon="pulse-outline" tone="primary" />
            <StatCard label="Open requests" value={openRequests.length} detail="Not yet closed in recent list" icon="time-outline" tone="navy" />
          </StatGrid>

          <View style={{ gap: 10 }}>
            <SectionHeader
              title="Verification queue"
              subtitle="Verify or reject facility registrations. Rejections need a short reason."
              actionLabel="Open verify"
              onAction={() => router.push('/app/verify')}
            />
            {pendingCount === 0 ? (
              <EmptyState
                icon="shield-checkmark-outline"
                title="No pending verifications"
                message="New hospital and blood-bank registrations that wait for review will appear here."
                actionLabel="Refresh"
                onAction={() => void overviewApi.refresh()}
              />
            ) : (
              <Card padding={14}>
                <View style={{ gap: 10 }}>
                  <AppText variant="small" color="secondary">
                    {data.hospitals.length} hospital(s) and {data.banks.length} blood bank(s) are waiting for review.
                  </AppText>
                  <View style={{ flexDirection: 'row' }}>
                    <Button label="Review queue" icon="shield-checkmark-outline" size="sm" onPress={() => router.push('/app/verify')} />
                  </View>
                </View>
              </Card>
            )}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader title="Administrative tools" subtitle="Account management and access control." />
            <Card onPress={() => router.push('/app/users')} padding={14} accessibilityLabel="Open user management">
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="people-outline" size={19} color={c.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyStrong">User management</AppText>
                  <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                    Activate pending accounts, change status and edit roles.
                  </AppText>
                </View>
                <Ionicons name="chevron-forward" size={17} color={c.textMuted} />
              </View>
            </Card>
            {hasPermission('analytics.read') ? (
              <Card onPress={() => router.push('/app/predictive')} padding={14} accessibilityLabel="Open predictive intelligence overview">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                  <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="analytics-outline" size={19} color={c.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyStrong">Predictive intelligence</AppText>
                    <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                      Advisory demand, depletion and shortage forecasts. Unvalidated; no automatic action.
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={22} color={c.textMuted} />
                </View>
              </Card>
            ) : null}
            {hasPermission('documents.read') ? (
              <Card onPress={() => router.push('/app/documents')} padding={14} accessibilityLabel="Open document intelligence">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                  <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="document-text-outline" size={19} color={c.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyStrong">Document intelligence</AppText>
                    <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                      Review own documents and documents shared by explicit consent. Access is logged.
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={17} color={c.textMuted} />
                </View>
              </Card>
            ) : null}
            {hasPermission('flags.review') ? (
              <Card onPress={() => router.push('/app/trustguard')} padding={14} accessibilityLabel="Open TrustGuard AI review queue">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                  <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.warningSoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="shield-checkmark-outline" size={19} color={c.warning} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyStrong">TrustGuard AI</AppText>
                    <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                      Review advisory security flags. Human decisions only; never auto-bans or rejects SOS.
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={17} color={c.textMuted} />
                </View>
              </Card>
            ) : null}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader
              title="Recent SOS requests"
              subtitle="Admin access is read-only for clinical evidence. Facility staff verify and coordinate."
              actionLabel="View all"
              onAction={() => router.push('/app/requests')}
            />
            {data.requests.length === 0 ? (
              <EmptyState icon="document-text-outline" title="No requests yet" message="SOS requests created by patients will appear here." />
            ) : (
              data.requests.slice(0, 3).map(request => (
                <RequestCard key={request.id} request={request} onPress={() => router.push(`/app/request/${request.id}`)} />
              ))
            )}
          </View>
        </>
      ) : null}

      <SafetyNote>
        Platform admins review facilities and accounts. Clinical decisions stay with qualified hospital and blood-bank staff. Synthetic demo records stay labelled everywhere in the app.
      </SafetyNote>
    </View>
  )
}
