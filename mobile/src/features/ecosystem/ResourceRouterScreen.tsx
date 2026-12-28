import { View } from 'react-native'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi, useNetworkStatus } from '../../hooks/useApi'
import { AppText } from '../../components/ui/AppText'
import { Card } from '../../components/ui/Card'
import { PageHeader, SectionHeader } from '../../components/ui/Screen'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { errorText } from '../../utils/format'

interface RecItem {
  bloodBankId: string
  name: string
  city: string
  availableUnits: number
  screenedUnits: number
  distanceKm: number | null
  dataFreshness: string
  score: number
  rank: number
  tier: string
  reasons: string[]
  dataGaps: string[]
}

interface ResourcePayload {
  targetFacility: { name: string }
  gapDetected: boolean
  recommendations: RecItem[]
  alternatives: RecItem[]
  missingOrStaleData: string[]
}

export default function ResourceRouterScreen() {
  const { user } = useAuth()
  const online = useNetworkStatus()
  const allowed = Boolean(user?.permissions?.includes('transfers.manage'))
  const { data, error, loading, reload } = useApi<ResourcePayload>(
    () => apiFetch<ResourcePayload>('/resource-router/recommendations?requiredUnits=4'),
    [allowed],
    allowed,
  )

  if (!allowed) {
    return (
      <View style={{ gap: 12 }}>
        <PageHeader eyebrow="Resource Router" title="Access restricted" subtitle="Requires transfers.manage permission." />
        <EmptyState title="Permission required" message="Only authorized hospital, blood bank or admin accounts can view Resource Router advisories." />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="ADVISORY ONLY"
        title="Resource Router"
        subtitle="Compare verified blood bank availability and data freshness. Requires human approval."
      />
      {!online && (
        <Banner tone="warning" title="Offline">
          Reconnect to refresh live verified availability.
        </Banner>
      )}
      <SafetyNote>Never automatically transfers stock, reserves blood or dispatches ambulances.</SafetyNote>

      {loading && <LoadingState labelText="Evaluating verified blood banks..." />}
      {error != null && <ErrorState message={errorText(error)} onRetry={() => void reload()} />}

      {data && (
        <>
          <Banner
            tone={data.gapDetected ? 'warning' : 'success'}
            title={data.gapDetected ? 'Resource gap detected' : 'Options available'}
          >
            Target: {data.targetFacility.name}
          </Banner>
          {data.missingOrStaleData.length > 0 && (
            <Card padding={12}>
              <AppText variant="bodyStrong">Missing or stale data notices</AppText>
              {data.missingOrStaleData.map(note => (
                <AppText key={note} variant="caption" color="secondary" style={{ marginTop: 4 }}>• {note}</AppText>
              ))}
            </Card>
          )}
          <SectionHeader title="Recommendations & alternatives" />
          {[...data.recommendations, ...data.alternatives].length === 0 ? (
            <EmptyState title="No verified options" message="No verified blood banks were returned for this query." />
          ) : (
            [...data.recommendations, ...data.alternatives].map(item => (
              <Card key={item.bloodBankId} padding={14}>
                <AppText variant="label" color="primary">#{item.rank} {item.tier} · score {item.score}</AppText>
                <AppText variant="bodyStrong" style={{ marginTop: 2 }}>{item.name} ({item.city})</AppText>
                <AppText variant="caption" color="secondary" style={{ marginTop: 4 }}>
                  Available: {item.availableUnits} · Screened: {item.screenedUnits} · Distance: {item.distanceKm !== null ? `${item.distanceKm} km` : 'Unavailable'} · Data: {item.dataFreshness}
                </AppText>
                {item.reasons.length > 0 && (
                  <AppText variant="caption" color="secondary" style={{ marginTop: 4 }}>{item.reasons.join(' ')}</AppText>
                )}
              </Card>
            ))
          )}
        </>
      )}
    </View>
  )
}
