import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { useApi, useNetworkStatus } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { Divider, PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { Card } from '../../components/ui/Card'
import { SelectChips } from '../../components/ui/SelectChips'
import { errorText, formatDate, label } from '../../utils/format'

// Mobile view of the Predictive Intelligence Engine (Milestone G).
// All values come from the server's advisory statistical engine. Nothing here
// changes inventory, requests or donors, and no donor or patient details exist in
// the response. Facility access is enforced by the API; this screen only offers
// facilities the current account may already read.

interface FacilityOption {
  id: string
  kind: 'HOSPITAL' | 'BLOOD_BANK'
  name: string
  city: string
}

interface WarningRow {
  facilityId: string
  facilityName: string
  component: string
  bloodGroup: string | null
  predictedUnits: number | null
  shortageRisk: number | null
  projectedShortfall: number | null
  urgency: string | null
  confidenceLevel: string | null
}

interface AttentionRow {
  facilityId: string
  facilityName: string
  component: string
  bloodGroup: string | null
  usableUnits: number | null
  daysUntilDepletion: number | null
  depletionRisk: number | null
  urgency: string | null
  recommendedReviewUnits: number | null
}

interface Overview {
  generatedAt: string
  horizonDays: number
  modelVersion: string
  algorithmLabel: string
  scope: { kind: string; facilitiesCount: number; truncated: boolean; availableFacilities: FacilityOption[] }
  totals: Record<string, number | null>
  shortageWarnings: WarningRow[]
  inventoryAttention: AttentionRow[]
  increasingDemandFacilities: Array<{ id: string; name: string; trendPercent: number | null; predictedUnits: number | null }>
  emergency: {
    warningLevel: string
    earlyWarning: boolean
    recent7Requests: number
    previous7Requests: number
    sufficient: boolean
    dataStatus: string
    observedDays: number
    requiredHistoryDays: number
  }
  donorAvailability: {
    trend: string | null
    acceptanceRate: number | null
    potentialSupplyGap: boolean | null
    sufficient: boolean
    dataStatus: string
  }
  limitations: string[]
}

interface Item {
  component: string
  componentName: string
  bloodGroup: string | null
  sufficient: boolean
  observedDays: number
  requiredHistoryDays: number
  predictedUnits: number | null
  usableUnits: number | null
  shortageRisk: number | null
  projectedShortfall: number | null
  daysOfSupply: number | null
  daysUntilDepletion: number | null
  depletionRisk: number | null
  expiringWithin7Days: number | null
  recommendedReviewUnits: number | null
  urgency: string
  status: string
  confidence: number
  confidenceLevel: string
}

interface Forecast {
  forecastType: string
  facility?: { name?: string; kind?: string }
  scope?: { label?: string }
  horizonDays: number
  generatedAt: string
  modelVersion: string
  sufficient: boolean
  dataStatus: string
  observedDays: number
  requiredHistoryDays: number
  confidence: number
  confidenceLevel: string
  predictedUnits: number | null
  predictedRequests: number | null
  shortageRisk: number | null
  urgency: string | null
  trendDirection: string | null
  trendPercent: number | null
  warningLevel?: string
  earlyWarning?: boolean
  recent7Requests?: number
  previous7Requests?: number
  potentialSupplyGap?: boolean | null
  acceptanceRate?: number | null
  missingInventoryData?: boolean
  summary?: Record<string, number | null>
  items?: Item[]
  signals?: string[]
  recommendations?: string[]
  limitations?: string[]
}

interface HistoryItem {
  id: string
  forecastType: string
  facility?: { name?: string }
  horizonDays: number
  predictedUnits: number | null
  confidence: number | null
  dataStatus: string
  createdAt: string
  stale: boolean
  staleWarning: string | null
}

const HORIZONS = [
  { label: '7 days', value: '7' },
  { label: '14 days', value: '14' },
  { label: '30 days', value: '30' },
]

const HOSPITAL_TYPES = [
  { label: 'Hospital demand', value: 'HOSPITAL_DEMAND' },
  { label: 'Blood demand', value: 'BLOOD_DEMAND' },
  { label: 'Emergency activity', value: 'EMERGENCY_DEMAND' },
  { label: 'Donor availability', value: 'DONOR_AVAILABILITY' },
]

const BANK_TYPES = [
  { label: 'Inventory depletion', value: 'INVENTORY_DEPLETION' },
  { label: 'Blood demand', value: 'BLOOD_DEMAND' },
  { label: 'Emergency activity', value: 'EMERGENCY_DEMAND' },
  { label: 'Donor availability', value: 'DONOR_AVAILABILITY' },
]

function num(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${Math.round(value * 100)}%`
}

function endpointFor(forecastType: string): string {
  switch (forecastType) {
    case 'INVENTORY_DEPLETION':
      return 'inventory'
    case 'HOSPITAL_DEMAND':
      return 'hospital-demand'
    case 'EMERGENCY_DEMAND':
      return 'emergency-demand'
    case 'DONOR_AVAILABILITY':
      return 'donor-availability'
    default:
      return 'blood-demand'
  }
}

function hoursSince(value: string): number {
  return Math.max(0, (Date.now() - Date.parse(value)) / 3_600_000)
}

export default function PredictiveScreen() {
  const { hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const online = useNetworkStatus()

  const allowed = hasPermission('analytics.read')
  const [horizon, setHorizon] = useState('7')
  const [facilityKey, setFacilityKey] = useState('')
  const [forecastType, setForecastType] = useState('HOSPITAL_DEMAND')

  const overviewApi = useApi(
    () => apiFetch<{ overview: Overview }>(`/analytics/overview?horizonDays=${horizon}`),
    [horizon],
    allowed,
  )
  const overview = overviewApi.data?.overview ?? null

  const facilities: FacilityOption[] = overview?.scope.availableFacilities ?? []
  const selected = useMemo(() => {
    if (!facilityKey) return null
    const [kind, ...rest] = facilityKey.split(':')
    const id = rest.join(':')
    return facilities.find(item => item.id === id && item.kind === kind) ?? null
  }, [facilityKey, facilities])

  const types = selected?.kind === 'BLOOD_BANK' ? BANK_TYPES : HOSPITAL_TYPES
  const effectiveType = types.some(option => option.value === forecastType) ? forecastType : types[0]!.value

  const detailApi = useApi(
    () => {
      const params = new URLSearchParams()
      params.set('horizonDays', horizon)
      if (selected) params.set(selected.kind === 'HOSPITAL' ? 'hospitalId' : 'bloodBankId', selected.id)
      return apiFetch<{ forecast: Forecast }>(`/analytics/${endpointFor(effectiveType)}?${params.toString()}`)
    },
    [horizon, selected?.id, selected?.kind, effectiveType],
    allowed && Boolean(selected),
  )
  const forecast = detailApi.data?.forecast ?? null

  const historyApi = useApi(
    () => apiFetch<{ history: { items: HistoryItem[] } }>('/analytics/history?limit=8'),
    [],
    allowed,
  )
  const history = historyApi.data?.history.items ?? []

  if (!allowed) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Predictive intelligence" title="Forecasts not available" />
        <EmptyState
          icon="lock-closed-outline"
          title="This account cannot read forecast data"
          message="Predictive intelligence needs the analytics.read permission and a linked facility. Ask a facility or Super Admin for access."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  const stale = overview ? hoursSince(overview.generatedAt) > 24 : false
  const items = forecast?.items ?? []

  return (
    <View style={{ gap: 14 }}>
      <PageHeader
        eyebrow="Predictive intelligence"
        title="Forecast overview"
        subtitle="Advisory statistical forecasts from your authorized historical records. Unvalidated: no automatic stock change, no donor selection and no availability guarantee."
      />

      {!online ? (
        <Banner tone="offline" title="You are offline">
          Showing the last response loaded on this device. Forecasts may be out of date; reconnect to refresh.
        </Banner>
      ) : null}

      <Card padding={14}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <View style={{ backgroundColor: c.criticalSoft, borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
            <AppText variant="caption" color="critical">UNVALIDATED FORECAST</AppText>
          </View>
          <View style={{ backgroundColor: c.warningSoft, borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
            <AppText variant="caption" color="warning">ADVISORY ONLY</AppText>
          </View>
        </View>
        <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>
          {overview
            ? `Model ${overview.modelVersion} · ${overview.algorithmLabel} · generated ${formatDate(overview.generatedAt)}`
            : 'Loading model details...'}
        </AppText>
        <View style={{ marginTop: 10 }}>
          <SelectChips label="Forecast horizon" options={HORIZONS} value={horizon} onChange={setHorizon} />
        </View>
      </Card>

      {overviewApi.loading && !overview ? <LoadingState labelText="Calculating authorized forecasts..." /> : null}
      {overviewApi.error && !overview ? <ErrorState message={errorText(overviewApi.error)} onRetry={overviewApi.reload} /> : null}
      {overviewApi.error && overview ? (
        <Banner tone="warning" title="Could not refresh forecasts" onRetry={() => void overviewApi.refresh()}>
          Showing earlier loaded values, which may be out of date. {errorText(overviewApi.error)}
        </Banner>
      ) : null}
      {stale ? (
        <Banner tone="warning" title="Stale forecast data">
          This overview is more than 24 hours old. Refresh before you use it.
        </Banner>
      ) : null}

      {overview ? (
        <>
          <SectionHeader
            title="Authorised scope"
            subtitle={`${num(overview.totals.facilitiesInScope)} facility(ies) · ${overview.scope.kind === 'NETWORK' ? 'platform network' : 'linked facilities only'}${overview.scope.truncated ? ' · capped list' : ''}`}
            actionLabel={overviewApi.refreshing ? 'Refreshing...' : 'Refresh'}
            onAction={() => void overviewApi.refresh()}
          />
          <StatGrid>
            <StatCard label="Forecastable" value={num(overview.totals.facilitiesForecasted)} detail="Facilities with enough history" icon="analytics-outline" tone="primary" />
            <StatCard label="Insufficient data" value={num(overview.totals.facilitiesWithInsufficientData)} detail="No forecast produced" icon="help-circle-outline" tone="warning" />
            <StatCard label="Shortage warnings" value={num(overview.totals.shortageWarningCount)} detail="Advisory signals to review" icon="alert-circle-outline" tone="critical" />
            <StatCard label="Inventory attention" value={num(overview.totals.inventoryAttentionCount)} detail="Depletion or expiry signals" icon="file-tray-stacked-outline" tone="navy" />
            <StatCard label="Increasing demand" value={num(overview.totals.increasingDemandFacilityCount)} detail="Rising unit demand trend" icon="trending-up-outline" tone="info" />
            <StatCard label="Usable units" value={overview.totals.totalUsableUnits === null ? '—' : num(overview.totals.totalUsableUnits)} detail={`${num(overview.totals.expiringWithin7Days)} expire within 7 days`} icon="water-outline" tone="success" />
          </StatGrid>

          <Card padding={14}>
            <SectionHeader title="Emergency activity" subtitle={`${label(overview.emergency.warningLevel)} · ${overview.emergency.recent7Requests} request(s) in the last 7 days`} />
            {overview.emergency.sufficient ? (
              <AppText variant="small" color="secondary" style={{ marginTop: 8 }}>
                Observed {overview.emergency.recent7Requests} request(s) now versus {overview.emergency.previous7Requests} in the prior 7 days.
                {overview.emergency.earlyWarning ? ' Early-warning indicator active; review staffing and stock manually.' : ' No early-warning indicator.'}
              </AppText>
            ) : (
              <AppText variant="small" color="warning" style={{ marginTop: 8 }}>
                Only {overview.emergency.observedDays} of {overview.emergency.requiredHistoryDays} required history days. No emergency trend was estimated.
              </AppText>
            )}
            <AppText variant="caption" color="muted" style={{ marginTop: 6 }}>
              Advisory only. The system never classifies an emergency and never changes request priority.
            </AppText>
          </Card>

          <Card padding={14}>
            <SectionHeader title="Donor availability" subtitle={overview.donorAvailability.sufficient ? `${label(overview.donorAvailability.trend ?? 'UNKNOWN')} · acceptance ${pct(overview.donorAvailability.acceptanceRate)}` : 'Insufficient aggregate history'} />
            <AppText variant="small" color="secondary" style={{ marginTop: 8 }}>
              {overview.donorAvailability.sufficient
                ? `Potential supply gap: ${overview.donorAvailability.potentialSupplyGap ? 'possible' : 'not indicated'}.`
                : 'Aggregate response history is too short for a trend.'}
            </AppText>
            <AppText variant="caption" color="muted" style={{ marginTop: 6 }}>
              Aggregate counts only. No donor identity, contact, location or clinical eligibility is shown or predicted.
            </AppText>
          </Card>

          {overview.shortageWarnings.length > 0 ? (
            <Card padding={14}>
              <SectionHeader title="Blood-component shortage warnings" subtitle="Advisory. Confirm with qualified staff." />
              <View style={{ gap: 10, marginTop: 10 }}>
                {overview.shortageWarnings.slice(0, 6).map((warning, index) => (
                  <View key={`${warning.facilityId}-${warning.component}-${index}`} style={{ gap: 3 }}>
                    <AppText variant="smallStrong">
                      {label(warning.component)}{warning.bloodGroup ? ` · ${label(warning.bloodGroup)}` : ''} · {label(String(warning.urgency ?? 'UNKNOWN'))}
                    </AppText>
                    <AppText variant="caption" color="muted">
                      {warning.facilityName} · predicted {num(warning.predictedUnits)} unit(s) · shortfall {num(warning.projectedShortfall)} · risk {pct(warning.shortageRisk)}
                    </AppText>
                  </View>
                ))}
              </View>
              <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>
                Hospital signals use the hospital's own recorded unmet demand. Blood bank stock is never shown to hospital users.
              </AppText>
            </Card>
          ) : null}

          {overview.inventoryAttention.length > 0 ? (
            <Card padding={14}>
              <SectionHeader title="Inventory depletion attention" subtitle="Advisory review levels only." />
              <View style={{ gap: 10, marginTop: 10 }}>
                {overview.inventoryAttention.slice(0, 6).map((row, index) => (
                  <View key={`${row.facilityId}-${row.component}-${index}`} style={{ gap: 3 }}>
                    <AppText variant="smallStrong">
                      {label(row.component)}{row.bloodGroup ? ` · ${label(row.bloodGroup)}` : ''} · {label(String(row.urgency ?? 'UNKNOWN'))}
                    </AppText>
                    <AppText variant="caption" color="muted">
                      {row.facilityName} · {num(row.usableUnits)} usable · depletion {row.daysUntilDepletion === null ? '—' : `${num(row.daysUntilDepletion)}d`} · review {num(row.recommendedReviewUnits)} unit(s)
                    </AppText>
                  </View>
                ))}
              </View>
              <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>
                The system never purchases, reserves, discards, issues or transfers stock. Authorized staff decide every action.
              </AppText>
            </Card>
          ) : null}

          <Card padding={14}>
            <SectionHeader title="Facility forecast" subtitle="Only facilities your account may already read are listed." />
            <View style={{ marginTop: 10 }}>
              {facilities.length === 0 ? (
                <AppText variant="small" color="warning">
                  No facility is linked to this account. A facility admin must link your account as active staff.
                </AppText>
              ) : (
                <SelectChips
                  label="Facility"
                  options={facilities.map(item => ({ label: `${item.name} · ${item.city}`, value: `${item.kind}:${item.id}` }))}
                  value={facilityKey}
                  onChange={value => {
                    setFacilityKey(value)
                    setForecastType(value.startsWith('BLOOD_BANK:') ? 'INVENTORY_DEPLETION' : 'HOSPITAL_DEMAND')
                  }}
                />
              )}
            </View>
            {selected ? (
              <View style={{ marginTop: 10 }}>
                <SelectChips label="Forecast type" options={types} value={effectiveType} onChange={setForecastType} />
              </View>
            ) : (
              <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>
                Select a facility to load its forecast, confidence and explanation.
              </AppText>
            )}
          </Card>
        </>
      ) : null}

      {selected && detailApi.loading && !forecast ? <LoadingState labelText="Reading historical records..." /> : null}
      {selected && detailApi.error && !forecast ? <ErrorState message={errorText(detailApi.error)} onRetry={detailApi.reload} /> : null}
      {selected && detailApi.error && forecast ? (
        <Banner tone="warning" title="Could not refresh this forecast" onRetry={() => void detailApi.refresh()}>
          Showing the earlier loaded forecast, which may be out of date. {errorText(detailApi.error)}
        </Banner>
      ) : null}

      {selected && forecast ? (
        <Card padding={16}>
          <SectionHeader
            title={forecast.facility?.name ?? forecast.scope?.label ?? selected.name}
            subtitle={`${label(forecast.forecastType)} · ${forecast.horizonDays}-day horizon · generated ${formatDate(forecast.generatedAt)}`}
          />
          <AppText variant="caption" color="muted" style={{ marginTop: 6 }}>
            Model {forecast.modelVersion} · advisory only · human approval required for every action.
          </AppText>

          {!forecast.sufficient || forecast.missingInventoryData ? (
            <View style={{ marginTop: 10 }}>
              <Banner tone="warning" title={forecast.missingInventoryData ? 'Missing inventory records' : 'Insufficient observed history'}>
                {forecast.missingInventoryData
                  ? 'No inventory units are recorded for this blood bank. The system does not invent stock data. Review inventory records manually.'
                  : `Observed ${forecast.observedDays} day(s); at least ${forecast.requiredHistoryDays} are required. No predicted values were generated.`}
              </Banner>
            </View>
          ) : (
            <View style={{ marginTop: 12 }}>
              <StatGrid>
                <StatCard label={`Predicted ${forecast.forecastType === 'EMERGENCY_DEMAND' ? 'requests' : 'units'}`} value={num(forecast.predictedUnits ?? forecast.predictedRequests ?? forecast.summary?.predictedUnits)} detail="Statistical estimate, not a guarantee" icon="analytics-outline" tone="primary" />
                <StatCard
                  label={forecast.forecastType === 'INVENTORY_DEPLETION' ? 'Usable units' : 'Shortage risk'}
                  value={forecast.forecastType === 'INVENTORY_DEPLETION' ? num(forecast.summary?.totalUsableUnits) : pct(forecast.shortageRisk)}
                  detail={`Urgency ${label(String(forecast.urgency ?? 'UNKNOWN'))}`}
                  icon={forecast.forecastType === 'INVENTORY_DEPLETION' ? 'file-tray-stacked-outline' : 'alert-circle-outline'}
                  tone={['HIGH', 'URGENT'].includes(String(forecast.urgency)) ? 'critical' : 'warning'}
                />
                <StatCard label="Confidence" value={pct(forecast.confidence)} detail={`${forecast.confidenceLevel} · ${forecast.trendDirection ? label(forecast.trendDirection) : 'no trend'}`} icon="pulse-outline" tone="navy" />
              </StatGrid>

              {forecast.forecastType === 'EMERGENCY_DEMAND' ? (
                <AppText variant="small" color="secondary" style={{ marginTop: 10 }}>
                  Warning level {label(forecast.warningLevel ?? '—')} · {num(forecast.recent7Requests)} request(s) in the last 7 days versus {num(forecast.previous7Requests)} before. Priority is never changed.
                </AppText>
              ) : null}
              {forecast.forecastType === 'DONOR_AVAILABILITY' ? (
                <AppText variant="small" color="secondary" style={{ marginTop: 10 }}>
                  Acceptance rate {pct(forecast.acceptanceRate)} · potential supply gap {forecast.potentialSupplyGap ? 'possible' : 'not indicated'}. Aggregate data only.
                </AppText>
              ) : null}
              {forecast.forecastType === 'INVENTORY_DEPLETION' ? (
                <AppText variant="small" color="secondary" style={{ marginTop: 10 }}>
                  {num(forecast.summary?.expiringWithin7Days)} unit(s) expire within 7 days. Review levels are advisory; no stock action is automatic.
                </AppText>
              ) : null}

              {items.length > 0 ? (
                <View style={{ marginTop: 12, gap: 8 }}>
                  <Divider />
                  <AppText variant="smallStrong">Component detail</AppText>
                  {items.slice(0, 8).map((item, index) => (
                    <View key={`${item.component}-${item.bloodGroup ?? 'ALL'}-${index}`} style={{ gap: 2 }}>
                      <AppText variant="small">
                        {item.componentName}{item.bloodGroup ? ` · ${label(item.bloodGroup)}` : ' · all groups'} · {label(item.urgency)}
                      </AppText>
                      <AppText variant="caption" color="muted">
                        {item.sufficient
                          ? `Predicted ${num(item.predictedUnits)} · ${item.usableUnits !== null ? `usable ${num(item.usableUnits)} · ` : ''}confidence ${pct(item.confidence)} (${item.confidenceLevel})`
                          : `Insufficient data: ${item.observedDays} of ${item.requiredHistoryDays} day(s)`}
                      </AppText>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          )}

          {forecast.signals && forecast.signals.length > 0 ? (
            <View style={{ marginTop: 12, gap: 5 }}>
              <AppText variant="smallStrong">Prediction signals</AppText>
              {forecast.signals.slice(0, 6).map((signal, index) => (
                <AppText key={index} variant="caption" color="secondary">
                  • {signal}
                </AppText>
              ))}
            </View>
          ) : null}

          {forecast.recommendations && forecast.recommendations.length > 0 ? (
            <View style={{ marginTop: 12, gap: 5 }}>
              <AppText variant="smallStrong">Advisory review suggestions</AppText>
              {forecast.recommendations.slice(0, 4).map((recommendation, index) => (
                <AppText key={index} variant="caption" color="secondary">
                  • {recommendation}
                </AppText>
              ))}
            </View>
          ) : null}

          {forecast.limitations && forecast.limitations.length > 0 ? (
            <View style={{ marginTop: 12, gap: 5 }}>
              <AppText variant="smallStrong">Data limitations</AppText>
              {forecast.limitations.slice(0, 6).map((limitation, index) => (
                <AppText key={index} variant="caption" color="muted">
                  • {limitation}
                </AppText>
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      <Card padding={14}>
        <SectionHeader title="Recorded forecast history" subtitle="Stored advisory snapshots in your scope." actionLabel={historyApi.refreshing ? 'Refreshing...' : 'Refresh'} onAction={() => void historyApi.refresh()} />
        {historyApi.loading && history.length === 0 ? <View style={{ marginTop: 10 }}><LoadingState labelText="Loading forecast history..." /></View> : null}
        {historyApi.error ? (
          <View style={{ marginTop: 10 }}>
            <Banner tone="warning" title="Could not load forecast history" onRetry={() => void historyApi.refresh()}>
              {errorText(historyApi.error)}
            </Banner>
          </View>
        ) : null}
        {!historyApi.loading && !historyApi.error && history.length === 0 ? (
          <AppText variant="caption" color="muted" style={{ marginTop: 8 }}>
            No advisory snapshot is recorded yet. Snapshots are created from the web console and change no operational data.
          </AppText>
        ) : null}
        {history.length > 0 ? (
          <View style={{ gap: 10, marginTop: 10 }}>
            {history.map(item => (
              <View key={item.id} style={{ gap: 2 }}>
                <AppText variant="smallStrong">
                  {label(item.forecastType)} · {item.horizonDays}d · {num(item.predictedUnits)} unit(s)
                </AppText>
                <AppText variant="caption" color={item.stale ? 'warning' : 'muted'}>
                  {item.facility?.name ?? 'Authorized scope'} · {formatDate(item.createdAt)} · confidence {pct(item.confidence)}
                  {item.stale ? ' · STALE' : ''}
                </AppText>
              </View>
            ))}
          </View>
        ) : null}
      </Card>

      <SafetyNote>
        Forecasts are unvalidated statistical estimates from recorded history. They never guarantee blood availability, never select donors,
        never decide clinical eligibility and never change inventory, requests or priority. Qualified staff decide every action.
      </SafetyNote>
    </View>
  )
}
