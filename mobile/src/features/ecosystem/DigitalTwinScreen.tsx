import { useState } from 'react'
import { View } from 'react-native'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi, useNetworkStatus } from '../../hooks/useApi'
import { AppText } from '../../components/ui/AppText'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { errorText } from '../../utils/format'

interface Baseline {
  availableUnits: number
  reservedUnits: number
  quarantinedUnits: number
  nearExpiryUnits: number
  baselineDailyDemand: number
}

interface SimSummary {
  startingUnits: number
  endingUnits: number
  peakShortageUnits: number
  daysUntilDepletion: number | null
  riskLevel: string
  utilizationPeakPercent: number
}

interface SimItem {
  id: string
  name: string
  dataMode: string
  dataLabel: string
  horizonDays: number
  summary: SimSummary
  createdAt: string
}

interface OverviewPayload {
  facility: { id: string; kind: string; name: string; city: string }
  baseline: Baseline
  recentSimulations: SimItem[]
}

export default function DigitalTwinScreen() {
  const { user } = useAuth()
  const online = useNetworkStatus()
  const allowed = Boolean(user?.permissions?.includes('analytics.read'))
  const { data, error, loading, reload } = useApi<OverviewPayload>(
    () => apiFetch<OverviewPayload>('/digital-twin/overview'),
    [allowed],
    allowed,
  )
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [latest, setLatest] = useState<{ name: string; summary: SimSummary } | null>(null)

  if (!allowed) {
    return (
      <View style={{ gap: 12 }}>
        <PageHeader eyebrow="Digital Twin" title="Access restricted" subtitle="Your account does not have analytics.read permission." />
        <EmptyState title="Permission required" message="Ask a platform administrator if you need access to Digital Twin simulations." />
      </View>
    )
  }

  const runQuickScenario = async () => {
    setRunning(true)
    setRunError(null)
    try {
      const res = await apiFetch<{ name: string; simulation: { summary: SimSummary } }>('/digital-twin/simulations', {
        method: 'POST',
        body: {
          name: 'Mobile synthetic surge (+30% demand)',
          dataMode: 'SYNTHETIC',
          horizonDays: 7,
          demandMultiplier: 1.3,
          dailyInflowUnits: 2,
          expiryShockPercent: 10,
          syntheticBaseUnits: 24,
          syntheticDailyDemand: 4,
          save: true,
        },
      })
      setLatest({ name: res.name, summary: res.simulation.summary })
      await reload()
    } catch (err) {
      setRunError(errorText(err))
    } finally {
      setRunning(false)
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="SIMULATED vs LIVE/HISTORICAL"
        title="Digital Twin"
        subtitle="Deterministic what-if scenarios separated clearly from live facility records."
      />
      {!online && (
        <Banner tone="warning" title="Offline">
          Showing last loaded state. Reconnect to run new simulations.
        </Banner>
      )}
      <SafetyNote>
        Advisory simulation only. Never modifies live inventory, reservations, transfers or hospital operations.
      </SafetyNote>

      {loading && <LoadingState labelText="Loading facility baseline..." />}
      {error != null && <ErrorState message={errorText(error)} onRetry={() => void reload()} />}
      {runError && <Banner tone="error" title="Simulation failed">{runError}</Banner>}

      {data && (
        <>
          <SectionHeader title={`${data.facility.name} · LIVE/HISTORICAL`} />
          <StatGrid>
            <StatCard label="Available" value={String(data.baseline.availableUnits)} />
            <StatCard label="Reserved" value={String(data.baseline.reservedUnits)} />
            <StatCard label="Near expiry" value={String(data.baseline.nearExpiryUnits)} />
            <StatCard label="Daily demand" value={String(data.baseline.baselineDailyDemand)} />
          </StatGrid>

          <Button
            label={running ? 'Running simulation...' : 'Run synthetic surge scenario (7d)'}
            onPress={() => void runQuickScenario()}
            disabled={!online || running}
            loading={running}
          />

          {latest && (
            <Card variant="primarySoft" padding={14}>
              <AppText variant="label" color="primary">SIMULATED · LATEST RESULT</AppText>
              <AppText variant="bodyStrong" style={{ marginTop: 4 }}>{latest.name}</AppText>
              <AppText variant="body" color="secondary" style={{ marginTop: 4 }}>
                Risk: {latest.summary.riskLevel} · Start → End: {latest.summary.startingUnits} → {latest.summary.endingUnits} units · Peak shortage: {latest.summary.peakShortageUnits}
              </AppText>
            </Card>
          )}

          <SectionHeader title={`Simulation history (${data.recentSimulations.length})`} />
          {data.recentSimulations.length === 0 ? (
            <EmptyState title="No saved simulations" message="Run a scenario above to store and review simulated outcomes." />
          ) : (
            data.recentSimulations.map(sim => (
              <Card key={sim.id} padding={14}>
                <AppText variant="label" color="secondary">SIMULATED · {sim.dataMode} · {sim.horizonDays}d</AppText>
                <AppText variant="bodyStrong" style={{ marginTop: 2 }}>{sim.name}</AppText>
                <AppText variant="caption" color="secondary" style={{ marginTop: 4 }}>
                  Risk: {sim.summary.riskLevel} · End: {sim.summary.endingUnits} units · Peak shortage: {sim.summary.peakShortageUnits}
                </AppText>
              </Card>
            ))
          )}
        </>
      )}
    </View>
  )
}
