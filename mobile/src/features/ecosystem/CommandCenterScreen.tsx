import { View } from 'react-native'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi, useNetworkStatus } from '../../hooks/useApi'
import { AppText } from '../../components/ui/AppText'
import { Card } from '../../components/ui/Card'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { errorText } from '../../utils/format'

interface CommandCenterPayload {
  scope: string
  privacyNotice: string
  hospitals: { total: number }
  bloodBanks: { total: number; inventory: { availableUnits: number; nearExpiryUnits: number; lowStockIndicator: boolean } }
  sos: { total: number; openCount: number }
  networkActivity: { transfersTotal: number }
  campaigns: { total: number; confirmedDonations: number }
  trustGuard: { restricted?: boolean; available?: boolean }
  realtime: { freshness: string }
}

export default function CommandCenterScreen() {
  const { user } = useAuth()
  const online = useNetworkStatus()
  const allowed = Boolean(user?.permissions?.includes('analytics.read'))
  const { data, error, loading, reload } = useApi<CommandCenterPayload>(
    () => apiFetch<CommandCenterPayload>('/command-center/summary?horizonDays=7'),
    [allowed],
    allowed,
  )

  if (!allowed) {
    return (
      <View style={{ gap: 12 }}>
        <PageHeader eyebrow="Command Center" title="Access restricted" subtitle="Requires analytics.read permission." />
        <EmptyState title="Permission required" message="Ask a platform administrator if you need access to aggregate network operations." />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="AGGREGATE ONLY · NO PII"
        title="Command Center"
        subtitle="Permission-scoped operational overview of facilities, inventory, SOS and campaigns."
      />
      {!online && (
        <Banner tone="warning" title="Offline">
          Reconnect to refresh live aggregate counts.
        </Banner>
      )}
      <SafetyNote>No patient or donor personal information is exposed in this aggregate view.</SafetyNote>

      {loading && <LoadingState labelText="Loading command center..." />}
      {error != null && <ErrorState message={errorText(error)} onRetry={() => void reload()} />}

      {data && (
        <>
          <SectionHeader title={`Scope: ${data.scope} · Realtime: ${data.realtime.freshness}`} />
          <StatGrid>
            <StatCard label="Hospitals" value={String(data.hospitals.total)} />
            <StatCard label="Blood banks" value={String(data.bloodBanks.total)} />
            <StatCard label="Available units" value={String(data.bloodBanks.inventory.availableUnits)} />
            <StatCard label="Open SOS" value={String(data.sos.openCount)} />
            <StatCard label="Transfers" value={String(data.networkActivity.transfersTotal)} />
            <StatCard label="Confirmed donations" value={String(data.campaigns.confirmedDonations)} />
          </StatGrid>
          <Card padding={14}>
            <AppText variant="bodyStrong">Advisory intelligence</AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 4 }}>
              Stock indicator: {data.bloodBanks.inventory.lowStockIndicator ? 'ATTENTION' : 'NORMAL'} · TrustGuard: {data.trustGuard.restricted ? 'RESTRICTED' : data.trustGuard.available ? 'INCLUDED' : 'UNAVAILABLE'}
            </AppText>
          </Card>
          <Card padding={14} variant="primarySoft">
            <AppText variant="bodyStrong">Interactive 3D view</AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 4 }}>
              The full WebGL 3D Healthcare Network and 3-floor Hospital Campus run on the Web Command Center to keep Android responsive and battery-friendly.
            </AppText>
          </Card>
        </>
      )}
    </View>
  )
}
