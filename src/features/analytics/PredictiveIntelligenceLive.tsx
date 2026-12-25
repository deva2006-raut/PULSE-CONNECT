import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertTriangle, BarChart3, Clock3, RefreshCw, ShieldAlert, TrendingUp } from 'lucide-react'
import { apiFetch, type UserPublic } from '../../api/client.ts'
import { errorText, formatDate, label } from '../../api/format.ts'

type Point = { date: string; value: number }
type SeriesBlock = {
  history?: Point[]
  forecast?: Point[]
  predictedUnits?: number | null
  predictedRequests?: number | null
  trendDirection?: string
  trendPercent?: number | null
  confidence?: number | null
  confidenceLevel?: string
  sufficient?: boolean
}

interface AnalyticsItem {
  component?: string
  componentName?: string
  bloodGroup?: string | null
  horizonDays: number
  sufficient: boolean
  dataStatus: string
  observedDays?: number
  requiredHistoryDays?: number
  confidence: number
  confidenceLevel: string
  trendDirection?: string
  trendPercent?: number | null
  predictedUnits?: number | null
  usableUnits?: number | null
  stockDataAvailable?: boolean
  shortageRisk?: number | null
  projectedShortfall?: number | null
  daysOfSupply?: number | null
  reservedUnits?: number
  quarantinedUnits?: number
  expiringWithin3Days?: number | null
  expiringWithin7Days?: number | null
  expiringWithin14Days?: number | null
  predictedDailyUsage?: number | null
  predictedUsageUnits?: number | null
  projectedRemainingUnits?: number | null
  daysUntilDepletion?: number | null
  depletionRisk?: number | null
  depletionUrgency?: string
  expiryUrgency?: string
  recommendedReviewUnits?: number | null
  status?: string
  urgency?: string
  history?: Point[]
  forecast?: Point[]
  signals?: string[]
  limitations?: string[]
}

interface AnalyticsForecast {
  forecastType: string
  metric?: string
  facility?: { id?: string; kind?: string; name?: string; city?: string; district?: string }
  facilityId?: string | null
  facilityName?: string | null
  scope?: { kind?: string; label?: string } | string
  component?: string | null
  bloodGroup?: string | null
  horizonDays: number
  generatedAt?: string
  createdAt?: string
  modelVersion: string
  algorithm?: string
  algorithmLabel?: string
  validationStatus?: string
  advisoryOnly?: boolean
  automaticAction?: string
  humanApprovalRequired?: boolean
  sufficient: boolean
  dataStatus: string
  observedDays?: number
  requiredHistoryDays?: number
  confidence?: number | null
  confidenceLevel?: string
  confidenceBreakdown?: { coverage?: number; volume?: number; stability?: number }
  predictedUnits?: number | null
  predictedRequests?: number | null
  shortageRisk?: number | null
  urgency?: string | null
  trendDirection?: string
  trendPercent?: number | null
  status?: string
  summary?: Record<string, unknown>
  items?: AnalyticsItem[]
  history?: Point[]
  forecast?: Point[]
  requestVolume?: SeriesBlock
  unitDemand?: SeriesBlock
  historical?: { requestCount?: number; requestedUnits?: number; unmetUnits?: number; sosCount?: number }
  increasingDemand?: boolean
  recent7Requests?: number
  previous7Requests?: number
  historicalRequests?: number
  warningLevel?: string
  earlyWarning?: boolean
  percentChange?: number | null
  responseHistory?: Point[]
  responseForecast?: Point[]
  donationHistory?: Point[]
  donationForecast?: Point[]
  predictedResponses?: number | null
  expectedAcceptedResponses?: number | null
  expectedCompletedDonationUnits?: number | null
  potentialSupplyGap?: number | null
  aggregate?: Record<string, number | null>
  acceptanceRate?: number | null
  trend?: string | null
  signals?: string[]
  limitations?: string[]
  recommendations?: string[]
  stale?: boolean
  staleWarning?: string | null
  ageHours?: number
  historyPoints?: Point[]
  forecastPoints?: Point[]
  missingInventoryData?: boolean
}

interface OverviewData {
  generatedAt: string
  horizonDays: number
  modelVersion: string
  algorithm: string
  algorithmLabel: string
  scope: {
    kind: string
    facilitiesCount: number
    truncated: boolean
    availableFacilities: Array<{ id: string; kind: string; name: string; city: string; district: string }>
  }
  labels: Record<string, unknown>
  totals: Record<string, number | null>
  shortageWarnings: Array<Record<string, unknown>>
  inventoryAttention: Array<Record<string, unknown>>
  increasingDemandFacilities: Array<Record<string, unknown>>
  facilitySummaries: Array<Record<string, unknown>>
  emergency: {
    warningLevel: string
    earlyWarning: boolean
    recent7Requests: number
    previous7Requests: number
    percentChange: number | null
    predictedRequests: number | null
    confidence: number
    confidenceLevel: string
    sufficient: boolean
    dataStatus: string
    observedDays: number
    requiredHistoryDays: number
    horizonDays: number
    history: Point[]
    forecast: Point[]
    signals: string[]
  }
  donorAvailability: {
    trend: string | null
    acceptanceRate: number | null
    potentialSupplyGap: number | null
    totalResponses: number
    acceptedResponses: number
    declinedResponses: number
    completedDonationUnits: number
    expectedAcceptedResponses: number | null
    confidence: number
    confidenceLevel: string
    sufficient: boolean
    dataStatus: string
    observedDays: number
    requiredHistoryDays: number
    horizonDays: number
    signals: string[]
  }
  limitations: string[]
  advisoryOnly: boolean
  automaticAction: string
}

interface HistoryItem {
  id: string
  forecastType: string
  metric?: string
  scope?: string
  facility?: { kind?: string; id?: string; name?: string }
  component?: string | null
  bloodGroup?: string | null
  horizonDays: number
  predictedUnits?: number | null
  predictedRequests?: number | null
  shortageRisk?: number | null
  confidence?: number | null
  confidenceLevel?: string
  trendDirection?: string
  urgency?: string | null
  dataStatus: string
  modelVersion: string
  generatedAt?: string
  createdAt: string
  stale: boolean
  ageHours?: number
  staleWarning?: string | null
  signals?: string[]
  limitations?: string[]
  historyPoints?: Point[]
  forecastPoints?: Point[]
}

interface HistoryData {
  generatedAt: string
  items: HistoryItem[]
  count: number
  skippedInvalidCount: number
  staleCount: number
}

const HORIZON_OPTIONS = [7, 14, 30]
const COMPONENTS = ['', 'WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE']
const BLOOD_GROUPS = ['', 'A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN']
const HOSPITAL_TYPES: Array<[string, string]> = [
  ['HOSPITAL_DEMAND', 'Hospital demand'],
  ['BLOOD_DEMAND', 'Blood demand'],
  ['EMERGENCY_DEMAND', 'Emergency activity'],
  ['DONOR_AVAILABILITY', 'Donor availability'],
]
const BANK_TYPES: Array<[string, string]> = [
  ['INVENTORY_DEPLETION', 'Inventory depletion'],
  ['BLOOD_DEMAND', 'Blood demand'],
  ['EMERGENCY_DEMAND', 'Emergency activity'],
  ['DONOR_AVAILABILITY', 'Donor availability'],
]

function facilityTypes(kind: string | undefined): Array<[string, string]> {
  return kind === 'BLOOD_BANK' ? BANK_TYPES : HOSPITAL_TYPES
}

function num(value: unknown): string {
  if (value === null || value === undefined) return '—'
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'
}

function pct(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `${Math.round(value * 100)}%`
}

function signedPct(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`
}

function shortDate(value: string | undefined): string {
  if (!value) return ''
  return value.length >= 10 ? value.slice(5, 10) : value
}

function statusChip(value: unknown): string {
  const text = String(value ?? '')
  if (['URGENT', 'HIGH', 'SHORTAGE_POSSIBLE', 'NO_STOCK_DATA', 'UNUSUAL_INCREASE', 'MISSING_INVENTORY_DATA'].includes(text)) return 'bad'
  if (['MEDIUM', 'ELEVATED', 'WATCH', 'INSUFFICIENT_DATA', 'INCREASING'].includes(text)) return 'warn'
  if (['LOW', 'STABLE', 'ADEQUATE', 'SUFFICIENT', 'DECREASING'].includes(text)) return 'ok'
  return ''
}

function confidenceLevelColor(level: string | undefined): string {
  if (level === 'HIGH') return 'ok'
  if (level === 'MODERATE') return 'warn'
  if (level === 'LOW') return 'bad'
  return ''
}

function hasPermission(user: UserPublic, permission: string): boolean {
  return user.permissions.includes(permission)
}

function ConfidenceBar({ value, level }: { value: number | null | undefined; level?: string }) {
  const width = Math.max(0, Math.min(100, Math.round((typeof value === 'number' ? value : 0) * 100)))
  return (
    <div className="predictive-confidence">
      <div className="predictive-confidence-head">
        <span>Confidence {typeof value === 'number' ? `${width}%` : '—'}</span>
        <span className={`live-chip ${confidenceLevelColor(level)}`}>{level ?? 'NONE'}</span>
      </div>
      <div className="predictive-confidence-track" role="img" aria-label={`Forecast confidence ${width} percent`}>
        <div className={`predictive-confidence-fill level-${(level ?? 'NONE').toLowerCase()}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  )
}

function TrendChart({
  history,
  forecast,
  title,
  historyLabel = 'Observed history',
  forecastLabel = 'Forecast (unvalidated)',
}: {
  history: Point[]
  forecast: Point[]
  title?: string
  historyLabel?: string
  forecastLabel?: string
}) {
  const all = [...history, ...forecast]
  if (all.length === 0) return null
  const width = 560
  const height = 168
  const padX = 28
  const padY = 18
  const max = Math.max(1, ...all.map(point => point.value))
  const count = Math.max(1, all.length)
  const x = (index: number) => padX + (index * (width - padX * 2)) / Math.max(1, count - 1)
  const y = (value: number) => height - padY - (value / max) * (height - padY * 2)
  const line = (points: Point[], offset: number) => points.map((point, index) => `${x(index + offset)},${y(point.value)}`).join(' ')
  const historyLine = history.length > 0 ? line(history, 0) : ''
  const forecastLine = forecast.length > 0 ? line(forecast, history.length) : ''
  const firstDate = all[0]?.date
  const lastDate = all[all.length - 1]?.date
  return (
    <div className="predictive-chart">
      {title && <h4>{title}</h4>}
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title ?? 'Forecast chart'}: ${history.length} historical points and ${forecast.length} forecast points`}>
        <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} className="predictive-axis" />
        <line x1={padX} y1={padY} x2={width - padX} y2={padY} className="predictive-grid" />
        <text x={4} y={padY + 4} className="predictive-axis-label">{num(max)}</text>
        <text x={4} y={height - padY + 4} className="predictive-axis-label">0</text>
        {history.length > 1 && <polyline points={historyLine} className="predictive-line-history" fill="none" />}
        {forecast.length > 0 && history.length > 0 && (
          <line
            x1={x(history.length - 1)}
            y1={y(history[history.length - 1]!.value)}
            x2={x(history.length - 1)}
            y2={height - padY}
            className="predictive-boundary"
          />
        )}
        {forecast.length > 1 && <polyline points={forecastLine} className="predictive-line-forecast" fill="none" />}
        {history.map((point, index) => (
          <circle key={`h-${point.date}`} cx={x(index)} cy={y(point.value)} r={1.8} className="predictive-dot-history" />
        ))}
        {forecast.map((point, index) => (
          <circle key={`f-${point.date}`} cx={x(index + history.length)} cy={y(point.value)} r={2} className="predictive-dot-forecast" />
        ))}
        <text x={padX} y={height - 3} className="predictive-axis-label">{shortDate(firstDate)}</text>
        <text x={width - padX - 28} y={height - 3} className="predictive-axis-label">{shortDate(lastDate)}</text>
      </svg>
      <div className="predictive-chart-legend">
        <span><i className="legend-history" /> {historyLabel} ({history.length} days)</span>
        <span><i className="legend-forecast" /> {forecastLabel} ({forecast.length} days)</span>
      </div>
    </div>
  )
}

function SignalList({ title, items, icon }: { title: string; items: string[] | undefined; icon?: 'warn' | 'info' }) {
  if (!items || items.length === 0) return null
  return (
    <div className={`predictive-signals ${icon === 'warn' ? 'warn' : ''}`}>
      <h4>{title}</h4>
      <ul>
        {items.map((item, index) => <li key={index}>{item}</li>)}
      </ul>
    </div>
  )
}

function InsufficientBox({ forecast }: { forecast: AnalyticsForecast }) {
  const observed = forecast.observedDays
  const required = forecast.requiredHistoryDays ?? 14
  const missingInventory = forecast.dataStatus === 'MISSING_INVENTORY_DATA' || forecast.missingInventoryData
  return (
    <div className="state-box warn">
      <strong>{missingInventory ? 'Missing inventory records — no depletion forecast produced' : 'Insufficient observed history — no forecast produced'}</strong>
      {missingInventory
        ? 'This blood bank has no recorded inventory rows in the authorized scope. The system does not invent stock data. Review inventory records manually.'
        : `Observed history: ${observed ?? '—'} day(s). Required: at least ${required} days of completed UTC history. No predicted values were generated.`}
      <span>The system does not fill missing days with invented data and does not adjust demand for missing records.</span>
    </div>
  )
}

function LiveDetail({
  forecast,
  explanation,
  busy,
  onSnapshot,
}: {
  forecast: AnalyticsForecast
  explanation?: { summary: string; signals: string[]; limitations: string[] }
  busy: boolean
  onSnapshot: () => void
}) {
  const isBloodDemand = forecast.forecastType === 'BLOOD_DEMAND'
  const isInventory = forecast.forecastType === 'INVENTORY_DEPLETION'
  const isHospital = forecast.forecastType === 'HOSPITAL_DEMAND'
  const isEmergency = forecast.forecastType === 'EMERGENCY_DEMAND'
  const isDonor = forecast.forecastType === 'DONOR_AVAILABILITY'
  const items = forecast.items ?? []
  const itemCharts = items.filter(item => item.sufficient).slice(0, 6)
  const facilityName = forecast.facility?.name ?? (typeof forecast.scope === 'object' ? forecast.scope?.label : undefined) ?? 'Authorized scope'

  return (
    <div className="predictive-detail">
      <div className="live-card">
        <div className="live-card-head">
          <div>
            <h2>{facilityName}{forecast.facility?.kind ? ` · ${label(forecast.facility.kind)}` : ''}</h2>
            <p className="live-muted" style={{ marginBottom: 0 }}>
              {label(forecast.forecastType)}{forecast.component ? ` · ${label(forecast.component)}` : ''}{forecast.bloodGroup ? ` · ${label(forecast.bloodGroup)}` : ''} · {forecast.horizonDays}-day horizon
            </p>
          </div>
          <div className="live-head-actions">
            <span className="live-chip">UNVALIDATED FORECAST</span>
            <span className={`live-chip ${statusChip(forecast.dataStatus)}`}>{label(forecast.dataStatus || 'UNKNOWN')}</span>
            <span className="live-chip">{forecast.advisoryOnly ? 'ADVISORY ONLY' : ''}</span>
          </div>
        </div>
        <p className="live-muted">
          Generated {formatDate(forecast.generatedAt)} · model {forecast.modelVersion} · algorithm {forecast.algorithm ?? '—'}
          {forecast.automaticAction ? ` · automatic action: ${forecast.automaticAction}` : ''} · human approval required.
        </p>
        {forecast.staleWarning && <div className="state-box warn" style={{ marginBottom: 10 }}><strong>Stale forecast</strong>{forecast.staleWarning}</div>}
        {!forecast.sufficient && forecast.dataStatus !== 'MISSING_INVENTORY_DATA' && <InsufficientBox forecast={forecast} />}
        {(forecast.dataStatus === 'MISSING_INVENTORY_DATA' || forecast.missingInventoryData) && <InsufficientBox forecast={forecast} />}

        {forecast.sufficient && (
          <>
            <div className="live-grid three" style={{ marginTop: 12 }}>
              {(isHospital || isBloodDemand || isEmergency) && (
                <div className="live-stat">
                  <small>Predicted {isEmergency ? 'requests' : 'units'} ({forecast.horizonDays}d)</small>
                  <strong>{num(forecast.predictedUnits ?? forecast.predictedRequests ?? forecast.summary?.predictedUnits)}</strong>
                  <em>{isBloodDemand ? 'Total requested units across forecast items' : 'Statistical baseline estimate, not a guarantee'}</em>
                </div>
              )}
              {isHospital && (
                <div className="live-stat">
                  <small>Predicted requests ({forecast.horizonDays}d)</small>
                  <strong>{num(forecast.predictedRequests)}</strong>
                  <em>Non-cancelled, non-duplicate hospital requests</em>
                </div>
              )}
              {isInventory && (
                <>
                  <div className="live-stat">
                    <small>Usable units now</small>
                    <strong>{num(forecast.summary?.totalUsableUnits)}</strong>
                    <em>Available and screening-cleared, not expired</em>
                  </div>
                  <div className="live-stat">
                    <small>Expiring within 7 days</small>
                    <strong>{num(forecast.summary?.expiringWithin7Days)}</strong>
                    <em>3-day: {num(forecast.summary?.expiringWithin3Days)} · 14-day: {num(forecast.summary?.expiringWithin14Days)}</em>
                  </div>
                </>
              )}
              {isDonor && (
                <>
                  <div className="live-stat">
                    <small>Expected accepted responses</small>
                    <strong>{num(forecast.expectedAcceptedResponses ?? forecast.predictedResponses)}</strong>
                    <em>Aggregate donor response trend, no donor identities</em>
                  </div>
                  <div className="live-stat">
                    <small>Acceptance rate</small>
                    <strong>{pct(forecast.acceptanceRate)}</strong>
                    <em>{num(forecast.aggregate?.acceptedResponses)} accepted / {num(forecast.aggregate?.totalResponses)} responses</em>
                  </div>
                </>
              )}
              <div className="live-stat">
                <small>Shortage risk / urgency</small>
                <strong>{isDonor || (isInventory && false) ? '—' : pct(forecast.shortageRisk ?? forecast.summary?.highestUrgency === undefined ? null : forecast.shortageRisk)}</strong>
                <em>Urgency: {label(String(forecast.urgency ?? forecast.summary?.highestUrgency ?? forecast.status ?? '—'))}</em>
              </div>
              <div className="live-stat">
                <small>Demand trend</small>
                <strong>{signedPct(forecast.trendPercent ?? forecast.trendDirection)}</strong>
                <em>{label(forecast.trendDirection ?? forecast.trend ?? 'INSUFFICIENT_DATA')}</em>
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              <ConfidenceBar value={forecast.confidence ?? undefined} level={forecast.confidenceLevel} />
              {forecast.confidenceBreakdown && (
                <p className="live-note">
                  Confidence inputs: coverage {pct(forecast.confidenceBreakdown.coverage)} · event volume {pct(forecast.confidenceBreakdown.volume)} · stability {pct(forecast.confidenceBreakdown.stability)}. Values are capped at 90%.
                </p>
              )}
            </div>
            {forecast.increasingDemand && (
              <div className="state-box warn" style={{ marginTop: 10 }}>
                <strong><TrendingUp size={14} /> Increasing demand pattern detected</strong>
                Requested blood units are trending up compared with the previous 7-day period. This is an advisory pattern only.
              </div>
            )}
            {forecast.urgency && ['HIGH', 'URGENT'].includes(forecast.urgency) && (
              <div className="state-box warn" style={{ marginTop: 10 }}>
                <strong><AlertTriangle size={14} /> {label(forecast.urgency)} advisory signal</strong>
                Review stock, staffing and escalation options manually. No reservation, purchase, issue or transfer is automatic.
              </div>
            )}
            {explanation && <p className="live-muted" style={{ marginTop: 10 }}>{explanation.summary}</p>}

            {isHospital && (
              <div className="live-grid two" style={{ marginTop: 10 }}>
                <TrendChart title="Requested blood units" history={forecast.unitDemand?.history ?? []} forecast={forecast.unitDemand?.forecast ?? []} />
                <TrendChart title="Request volume" history={forecast.requestVolume?.history ?? []} forecast={forecast.requestVolume?.forecast ?? []} />
              </div>
            )}
            {isEmergency && (
              <div style={{ marginTop: 10 }}>
                <TrendChart title="Request activity (includes cancelled, excludes duplicates)" history={forecast.history ?? []} forecast={forecast.forecast ?? []} />
                <div className="live-grid three" style={{ marginTop: 10 }}>
                  <div className="live-stat"><small>Recent 7 days</small><strong>{num(forecast.recent7Requests)}</strong><em>Previous 7 days: {num(forecast.previous7Requests)}</em></div>
                  <div className="live-stat"><small>Change</small><strong>{signedPct(forecast.percentChange)}</strong><em>Advisory comparison only</em></div>
                  <div className="live-stat"><small>Warning level</small><strong style={{ fontSize: 20 }}>{label(forecast.warningLevel ?? '—')}</strong><em>{forecast.earlyWarning ? 'Early warning active — review manually' : 'No early warning'}</em></div>
                </div>
              </div>
            )}
            {isDonor && (
              <div style={{ marginTop: 10 }}>
                <TrendChart title="Aggregate donor responses" history={forecast.responseHistory ?? forecast.history ?? []} forecast={forecast.responseForecast ?? forecast.forecast ?? []} />
                <p className="live-note">
                  Completed donation units: {num(forecast.aggregate?.completedDonationUnits)} · expected completed units: {num(forecast.expectedCompletedDonationUnits)} · potential supply gap: {num(forecast.potentialSupplyGap)}. No donor identity, contact, location or clinical eligibility is included.
                </p>
              </div>
            )}
            {(isBloodDemand || isInventory) && items.length > 0 && (
              <>
                <div className="live-table-wrap">
                  <table className="live-table">
                    <thead>
                      <tr>
                        <th>Component / group</th>
                        <th>Observed days</th>
                        <th>Predicted / usage</th>
                        <th>{isInventory ? 'Usable / remaining' : 'Usable / shortfall'}</th>
                        <th>{isInventory ? 'Depletion / expiry' : 'Risk / days supply'}</th>
                        <th>Confidence</th>
                        <th>Urgency / status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.slice(0, 12).map((item, index) => (
                        <tr key={`${item.component}-${item.bloodGroup ?? 'ALL'}-${index}`}>
                          <td><strong>{item.componentName ?? label(item.component ?? '—')}</strong><small>{item.bloodGroup ? label(item.bloodGroup) : 'All blood groups'}</small></td>
                          <td>{item.observedDays ?? '—'} / {item.requiredHistoryDays ?? 14}<small>{item.sufficient ? 'Sufficient' : 'Insufficient data'}</small></td>
                          <td>{item.predictedUnits === null || item.predictedUnits === undefined ? '—' : num(item.predictedUnits)}<small>{isInventory ? `Daily use ${num(item.predictedDailyUsage)}` : `Trend ${signedPct(item.trendPercent)}`}</small></td>
                          <td>{isInventory ? `${num(item.usableUnits)} / ${num(item.projectedRemainingUnits)}` : `${item.usableUnits === null ? 'No stock data' : num(item.usableUnits)} / ${num(item.projectedShortfall)}`}<small>{isInventory ? `Reserved ${num(item.reservedUnits)} · Quarantine ${num(item.quarantinedUnits)}` : item.stockDataAvailable === false ? 'Missing inventory data' : 'Recorded bank stock'}</small></td>
                          <td>{isInventory ? `${item.daysUntilDepletion === null ? '—' : `${num(item.daysUntilDepletion)}d`} / ${num((item.expiringWithin3Days ?? 0) + (item.expiringWithin7Days ?? 0))} in 7d` : `${pct(item.shortageRisk)} / ${item.daysOfSupply === null ? '—' : `${num(item.daysOfSupply)}d`}`}<small>{isInventory ? `Review units ${num(item.recommendedReviewUnits)}` : label(item.status ?? '—')}</small></td>
                          <td><ConfidenceBar value={item.confidence} level={item.confidenceLevel} /><small>{signedPct(item.trendPercent)} trend</small></td>
                          <td><span className={`live-chip ${statusChip(item.urgency)}`}>{label(item.urgency ?? '—')}</span><small>{item.sufficient ? '' : 'No forecast generated'}</small></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {itemCharts.length > 0 && (
                  <div className="live-grid two" style={{ marginTop: 12 }}>
                    {itemCharts.map((item, index) => (
                      <div key={`chart-${item.component}-${item.bloodGroup ?? 'ALL'}-${index}`} className="predictive-item-chart">
                        <TrendChart
                          title={`${item.componentName ?? label(item.component ?? 'Component')}${item.bloodGroup ? ` · ${label(item.bloodGroup)}` : ' · all groups'}`}
                          history={item.history ?? []}
                          forecast={item.forecast ?? []}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {isBloodDemand && items.length === 0 && <div className="state-box warn" style={{ marginTop: 10 }}><strong>No demand rows in scope</strong>No matching reservations or requests exist in the 28-day history window.</div>}
          </>
        )}

        {forecast.recommendations && forecast.recommendations.length > 0 && (
          <SignalList title="Advisory review suggestions (human decision required)" items={forecast.recommendations} />
        )}
        <SignalList title="Signals and explanation" items={explanation?.signals ?? forecast.signals} />
        <SignalList title="Limitations" items={explanation?.limitations ?? forecast.limitations} icon="warn" />
        <div className="live-head-actions" style={{ marginTop: 14 }}>
          <button className="outline" type="button" onClick={onSnapshot} disabled={busy || !forecast.sufficient}>
            <Clock3 size={14} /> {busy ? 'Recording snapshot...' : 'Record advisory snapshot'}
          </button>
          <span className="live-note" style={{ margin: 0 }}>Records one Prediction history row and an audit entry. Never changes stock, requests or donors.</span>
        </div>
      </div>
    </div>
  )
}

function SnapshotDetail({ forecast, onClose }: { forecast: AnalyticsForecast; onClose: () => void }) {
  const history = forecast.historyPoints ?? []
  const points = forecast.forecastPoints ?? []
  return (
    <div className="live-card" style={{ marginTop: 12 }}>
      <div className="live-card-head">
        <div>
          <h3>Recorded snapshot · {label(forecast.forecastType)}</h3>
          <p className="live-muted" style={{ marginBottom: 0 }}>
            {forecast.facility?.name ?? 'Authorized scope'} · stored {formatDate(forecast.createdAt)} · horizon {forecast.horizonDays}d · model {forecast.modelVersion}
          </p>
        </div>
        <div className="live-head-actions">
          <span className="live-chip">HISTORICAL SNAPSHOT</span>
          {forecast.stale && <span className="live-chip bad">STALE · {num(forecast.ageHours)}h old</span>}
          <button className="outline" type="button" onClick={onClose}>Close</button>
        </div>
      </div>
      {forecast.staleWarning && <div className="state-box warn" style={{ marginBottom: 10 }}><strong>Stale snapshot</strong>{forecast.staleWarning}</div>}
      <div className="live-grid three">
        <div className="live-stat"><small>Predicted units / requests</small><strong>{num(forecast.predictedUnits ?? forecast.predictedRequests)}</strong><em>{label(forecast.metric ?? forecast.forecastType)}</em></div>
        <div className="live-stat"><small>Shortage risk</small><strong>{pct(forecast.shortageRisk)}</strong><em>Urgency: {label(forecast.urgency ?? '—')} · data {label(forecast.dataStatus)}</em></div>
        <div className="live-stat"><small>Confidence</small><strong>{pct(forecast.confidence)}</strong><em>{forecast.confidenceLevel ?? 'NONE'} · {label(forecast.trendDirection ?? '—')}</em></div>
      </div>
      <TrendChart title="Recorded history vs forecast" history={history} forecast={points} historyLabel="Observed history at recording" forecastLabel="Recorded forecast" />
      <SignalList title="Stored signals" items={forecast.signals} />
      <SignalList title="Stored limitations" items={forecast.limitations} icon="warn" />
    </div>
  )
}

export default function PredictiveIntelligenceLive({ user }: { user: UserPublic }) {
  const allowed = hasPermission(user, 'analytics.read')
  const [horizon, setHorizon] = useState(7)
  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [facilityKey, setFacilityKey] = useState('')
  const [forecastType, setForecastType] = useState('HOSPITAL_DEMAND')
  const [component, setComponent] = useState('')
  const [bloodGroup, setBloodGroup] = useState('')
  const [detail, setDetail] = useState<{ forecast: AnalyticsForecast; explanation?: { summary: string; signals: string[]; limitations: string[] } } | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailTick, setDetailTick] = useState(0)
  const [snapshotBusy, setSnapshotBusy] = useState(false)
  const [snapshotNotice, setSnapshotNotice] = useState<string | null>(null)
  const [snapshotError, setSnapshotError] = useState<string | null>(null)

  const [history, setHistory] = useState<HistoryData | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [snapshotDetail, setSnapshotDetail] = useState<AnalyticsForecast | null>(null)
  const [snapshotDetailLoading, setSnapshotDetailLoading] = useState(false)
  const defaultedRef = useRef(false)

  const loadHistory = useCallback(async () => {
    if (!allowed) return
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const result = await apiFetch<{ history: HistoryData }>('/analytics/history?limit=15')
      setHistory(result.history)
    } catch (error) {
      setHistoryError(errorText(error))
    } finally {
      setHistoryLoading(false)
    }
  }, [allowed])

  useEffect(() => {
    if (!allowed) return
    let active = true
    setOverviewLoading(true)
    setOverviewError(null)
    apiFetch<{ overview: OverviewData }>(`/analytics/overview?horizonDays=${horizon}`)
      .then(result => {
        if (!active) return
        setOverview(result.overview)
        if (!defaultedRef.current) {
          defaultedRef.current = true
          const first = result.overview.scope.availableFacilities[0]
          if (result.overview.scope.kind !== 'NETWORK' && first) {
            setFacilityKey(`${first.kind}:${first.id}`)
            setForecastType(first.kind === 'BLOOD_BANK' ? 'INVENTORY_DEPLETION' : 'HOSPITAL_DEMAND')
          }
        }
      })
      .catch(error => { if (active) setOverviewError(errorText(error)) })
      .finally(() => { if (active) setOverviewLoading(false) })
    return () => { active = false }
  }, [allowed, horizon, refreshTick])

  useEffect(() => { void loadHistory() }, [loadHistory, refreshTick])

  const facility = useMemo(() => {
    if (!facilityKey || !overview) return null
    const [kind, ...rest] = facilityKey.split(':')
    const id = rest.join(':')
    return overview.scope.availableFacilities.find(item => item.id === id && item.kind === kind) ?? null
  }, [facilityKey, overview])

  const types = facilityTypes(facility?.kind)
  const effectiveType = types.some(([value]) => value === forecastType) ? forecastType : types[0]![0]
  const supportsComponentFilter = effectiveType === 'BLOOD_DEMAND' || effectiveType === 'HOSPITAL_DEMAND'
  const supportsGroupFilter = effectiveType === 'BLOOD_DEMAND' || effectiveType === 'HOSPITAL_DEMAND' || effectiveType === 'INVENTORY_DEPLETION'

  useEffect(() => {
    if (!allowed || !facility) {
      setDetail(null)
      setDetailError(null)
      return
    }
    let active = true
    setDetailLoading(true)
    setDetailError(null)
    const params = new URLSearchParams()
    params.set('horizonDays', String(horizon))
    if (facility.kind === 'HOSPITAL') params.set('hospitalId', facility.id)
    else params.set('bloodBankId', facility.id)
    if (supportsComponentFilter && component) params.set('component', component)
    if (supportsGroupFilter && bloodGroup) params.set('bloodGroup', bloodGroup)
    const endpoint = effectiveType === 'INVENTORY_DEPLETION' ? 'inventory'
      : effectiveType === 'HOSPITAL_DEMAND' ? 'hospital-demand'
        : effectiveType === 'EMERGENCY_DEMAND' ? 'emergency-demand'
          : effectiveType === 'DONOR_AVAILABILITY' ? 'donor-availability'
            : 'blood-demand'
    apiFetch<{ forecast: AnalyticsForecast }>(`/analytics/${endpoint}?${params.toString()}`)
      .then(result => { if (active) setDetail({ forecast: result.forecast }) })
      .catch(error => { if (active) { setDetail(null); setDetailError(errorText(error)) } })
      .finally(() => { if (active) setDetailLoading(false) })
    return () => { active = false }
  }, [allowed, facility, effectiveType, horizon, component, bloodGroup, supportsComponentFilter, supportsGroupFilter, detailTick])

  const selectFacility = (key: string) => {
    setFacilityKey(key)
    setDetail(null)
    setDetailError(null)
    setSnapshotError(null)
    setSnapshotNotice(null)
    if (!key || !overview) return
    const [kind, ...rest] = key.split(':')
    const id = rest.join(':')
    const target = overview.scope.availableFacilities.find(item => item.id === id && item.kind === kind)
    const nextTypes = facilityTypes(target?.kind)
    if (!nextTypes.some(([value]) => value === forecastType)) setForecastType(nextTypes[0]![0])
  }

  const recordSnapshot = async () => {
    if (!detail || !facility) return
    setSnapshotBusy(true)
    setSnapshotError(null)
    setSnapshotNotice(null)
    const body: Record<string, unknown> = { forecastType: effectiveType, horizonDays: horizon }
    if (facility.kind === 'HOSPITAL') body.hospitalId = facility.id
    else body.bloodBankId = facility.id
    if (supportsComponentFilter && component) body.component = component
    if (supportsGroupFilter && bloodGroup) body.bloodGroup = bloodGroup
    try {
      const result = await apiFetch<{ forecast: AnalyticsForecast }>('/analytics/forecasts', { method: 'POST', body })
      setSnapshotNotice(`Advisory snapshot recorded at ${formatDate(result.forecast.createdAt)}. It is stored as unvalidated history and changes no operational data.`)
      setSnapshotDetail(result.forecast)
      await loadHistory()
    } catch (error) {
      setSnapshotError(errorText(error))
    } finally {
      setSnapshotBusy(false)
    }
  }

  const openSnapshot = async (id: string) => {
    setSnapshotDetailLoading(true)
    setHistoryError(null)
    try {
      const result = await apiFetch<{ forecast: AnalyticsForecast; explanation: { summary: string; signals: string[]; limitations: string[] } }>(`/analytics/forecasts/${id}`)
      setSnapshotDetail(result.forecast)
    } catch (error) {
      setHistoryError(errorText(error))
    } finally {
      setSnapshotDetailLoading(false)
    }
  }

  if (!allowed) {
    return (
      <div className="state-box">
        <strong>Predictive intelligence is not available for this account</strong>
        Your role needs the analytics.read permission. Ask an administrator to grant it or open a linked facility account.
      </div>
    )
  }

  return (
    <div className="predictive-live" style={{ display: 'grid', gap: 14 }}>
      <div className="live-card">
        <div className="live-card-head">
          <div>
            <small style={{ fontSize: 10, letterSpacing: 1.3, fontWeight: 700, color: 'var(--pc-text-muted)' }}>MILESTONE G · PREDICTIVE INTELLIGENCE</small>
            <h2 style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8 }}><BarChart3 size={20} /> Predictive intelligence</h2>
            <p className="live-muted" style={{ marginBottom: 0 }}>
              Deterministic statistical forecasts built only from authorized historical records. Advisory and unvalidated: no automatic stock changes, donor selection, clinical judgement or availability guarantees.
            </p>
          </div>
          <div className="live-head-actions">
            <span className="live-chip bad">UNVALIDATED FORECAST</span>
            <span className="live-chip warn">ADVISORY ONLY · NO AUTOMATIC ACTION</span>
            <button className="outline" type="button" onClick={() => { setRefreshTick(value => value + 1); setDetailTick(value => value + 1) }} disabled={overviewLoading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        </div>
        <div className="segmented" aria-label="Forecast horizon">
          {HORIZON_OPTIONS.map(days => (
            <button key={days} type="button" className={horizon === days ? 'selected' : ''} onClick={() => setHorizon(days)}>{days}-day horizon</button>
          ))}
        </div>
        {overview && (
          <p className="live-note">
            Model {overview.modelVersion} · {overview.algorithmLabel} · generated {formatDate(overview.generatedAt)} · data origin observed records only · confidence, horizon and model version are stored with each forecast.
          </p>
        )}
      </div>

      {overviewLoading && !overview && <div className="state-box" role="status"><strong>Loading predictive overview</strong>Calculating authorized facility forecasts...</div>}
      {overviewError && (
        <div className="state-box error">
          <strong><ShieldAlert size={14} /> Could not load predictive overview</strong>
          {overviewError}
          <button className="outline" type="button" onClick={() => setRefreshTick(value => value + 1)}>Retry</button>
        </div>
      )}

      {overview && (
        <>
          <div className="live-grid">
            <div className="live-stat"><small>Facilities in scope</small><strong>{num(overview.totals.facilitiesInScope)}</strong><em>{overview.scope.kind === 'NETWORK' ? 'Platform network' : 'Linked facilities only'}{overview.scope.truncated ? ' · capped overview' : ''}</em></div>
            <div className="live-stat"><small>Facilities forecasted</small><strong>{num(overview.totals.facilitiesForecasted)}</strong><em>{num(overview.totals.facilitiesWithInsufficientData)} facility(ies) have insufficient history</em></div>
            <div className="live-stat"><small>Shortage warnings</small><strong>{num(overview.totals.shortageWarningCount)}</strong><em>{num(overview.totals.facilitiesWithShortageSignal)} facility(ies) with an advisory signal</em></div>
            <div className="live-stat"><small>Inventory attention</small><strong>{num(overview.totals.inventoryAttentionCount)}</strong><em>{num(overview.totals.facilitiesWithInventoryAttention)} blood bank(s) to review</em></div>
            <div className="live-stat"><small>Increasing demand</small><strong>{num(overview.totals.increasingDemandFacilityCount)}</strong><em>Hospital(s) with rising unit demand trend</em></div>
            <div className="live-stat"><small>Usable units tracked</small><strong>{overview.totals.totalUsableUnits === null ? '—' : num(overview.totals.totalUsableUnits)}</strong><em>{num(overview.totals.expiringWithin7Days)} unit(s) expire within 7 days</em></div>
          </div>

          <div className="live-grid two">
            <div className="live-card">
              <div className="live-card-head"><h3><AlertTriangle size={14} /> Advisory shortage signals</h3><span className="live-chip bad">UNVALIDATED</span></div>
              {overview.shortageWarnings.length === 0 ? <p className="live-muted">No advisory shortage warning was found in the authorized scope for this horizon.</p> : (
                <div className="live-table-wrap">
                  <table className="live-table" style={{ minWidth: 520 }}>
                    <thead><tr><th>Facility</th><th>Component / group</th><th>Predicted units</th><th>Shortfall</th><th>Risk</th><th>Urgency</th></tr></thead>
                    <tbody>
                      {overview.shortageWarnings.map((warning, index) => (
                        <tr key={`${String(warning.facilityId)}-${index}`}>
                          <td><strong>{String(warning.facilityName ?? '—')}</strong><small>{label(String(warning.facilityKind ?? ''))}</small></td>
                          <td>{label(String(warning.component ?? '—'))}<small>{warning.bloodGroup ? label(String(warning.bloodGroup)) : 'All blood groups'}</small></td>
                          <td>{num(warning.predictedUnits)}</td>
                          <td>{num(warning.projectedShortfall)}</td>
                          <td>{pct(warning.shortageRisk)}</td>
                          <td><span className={`live-chip ${statusChip(warning.urgency)}`}>{label(String(warning.urgency ?? '—'))}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="live-note">Hospital signals use own recorded unmet demand only. No blood bank stock is exposed to hospital users.</p>
            </div>

            <div className="live-card">
              <div className="live-card-head"><h3><Activity size={14} /> Inventory depletion and expiry attention</h3><span className="live-chip">ADVISORY ONLY</span></div>
              {overview.inventoryAttention.length === 0 ? <p className="live-muted">No high-urgency depletion or expiry signal is present for the authorized blood banks.</p> : (
                <div className="live-table-wrap">
                  <table className="live-table" style={{ minWidth: 520 }}>
                    <thead><tr><th>Blood bank</th><th>Component / group</th><th>Usable / remaining</th><th>Days to depletion</th><th>Depletion risk</th><th>Review units</th><th>Urgency</th></tr></thead>
                    <tbody>
                      {overview.inventoryAttention.map((item, index) => (
                        <tr key={`${String(item.facilityId)}-${index}`}>
                          <td><strong>{String(item.facilityName ?? '—')}</strong></td>
                          <td>{label(String(item.component ?? '—'))}<small>{item.bloodGroup ? label(String(item.bloodGroup)) : 'All groups'}</small></td>
                          <td>{num(item.usableUnits)} / {num(item.projectedRemainingUnits)}</td>
                          <td>{item.daysUntilDepletion === null || item.daysUntilDepletion === undefined ? '—' : `${num(item.daysUntilDepletion)}d`}</td>
                          <td>{pct(item.depletionRisk)}</td>
                          <td>{num(item.recommendedReviewUnits)}</td>
                          <td><span className={`live-chip ${statusChip(item.urgency)}`}>{label(String(item.urgency ?? '—'))}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="live-note">Review levels are advisory. The system never purchases, reserves, discards, issues or transfers stock.</p>
            </div>
          </div>

          {overview.increasingDemandFacilities.length > 0 && (
            <div className="live-card">
              <div className="live-card-head"><h3><TrendingUp size={14} /> Increasing demand facilities</h3><span className="live-chip warn">TREND SIGNAL</span></div>
              <div className="live-grid three">
                {overview.increasingDemandFacilities.map(item => (
                  <div key={String(item.id)} className="live-stat">
                    <small>{String(item.name ?? 'Facility')}</small>
                    <strong>{signedPct(item.trendPercent)}</strong>
                    <em>Predicted {num(item.predictedUnits)} units · {num(item.predictedRequests)} requests · confidence {num(item.confidence)} ({String(item.confidenceLevel ?? '—')})</em>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="live-card">
            <div className="live-card-head">
              <div>
                <h3>Facility forecast explorer</h3>
                <p className="live-muted" style={{ marginBottom: 0 }}>Select an authorized facility and forecast type. Admin users use the network overview above; facility staff only see linked facilities.</p>
              </div>
              <span className="live-chip">HUMAN DECISION REQUIRED</span>
            </div>
            <div className="live-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
              <label>
                <small className="live-muted">Authorized facility</small>
                <select className="select" value={facilityKey} onChange={event => selectFacility(event.target.value)} aria-label="Authorized facility">
                  <option value="">Select a facility for detailed forecasts</option>
                  {overview.scope.availableFacilities.map(item => (
                    <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>{item.name} · {label(item.kind)} · {item.city}</option>
                  ))}
                </select>
              </label>
              {facility && (
                <label>
                  <small className="live-muted">Forecast type</small>
                  <select className="select" value={effectiveType} onChange={event => setForecastType(event.target.value)} aria-label="Forecast type">
                    {types.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </label>
              )}
            </div>
            {facility && (supportsComponentFilter || supportsGroupFilter) && (
              <div className="segmented" style={{ marginTop: 6 }}>
                {effectiveType === 'INVENTORY_DEPLETION' && (
                  <select className="select" value={component} onChange={event => setComponent(event.target.value)} aria-label="Component filter">
                    {COMPONENTS.map(value => <option key={value} value={value}>{value ? label(value) : 'All components'}</option>)}
                  </select>
                )}
                <select className="select" value={bloodGroup} onChange={event => setBloodGroup(event.target.value)} aria-label="Blood group filter">
                  {BLOOD_GROUPS.map(value => <option key={value} value={value}>{value ? label(value) : 'All blood groups'}</option>)}
                </select>
                <span className="live-note" style={{ margin: 0 }}>Filters apply server-side; empty result sets are labelled insufficient instead of filled with invented data.</span>
              </div>
            )}
            {!facility && <p className="live-muted" style={{ marginTop: 10 }}>Select a facility to load a detailed forecast, explanation and snapshot control.</p>}
            {facility && detailLoading && <div className="state-box" role="status" style={{ marginTop: 10 }}><strong>Loading facility forecast</strong>Reading authorized historical records and calculating the forecast...</div>}
            {facility && detailError && (
              <div className="state-box error" style={{ marginTop: 10 }}>
                <strong>Could not load this forecast</strong>
                {detailError}
                <button className="outline" type="button" onClick={() => setDetailTick(value => value + 1)}>Retry</button>
              </div>
            )}
            {snapshotNotice && <div className="state-box" role="status" style={{ marginTop: 10 }}><strong>Snapshot recorded</strong>{snapshotNotice}</div>}
            {snapshotError && <div className="state-box error" style={{ marginTop: 10 }}><strong>Snapshot not recorded</strong>{snapshotError}</div>}
            {facility && detail && !detailLoading && (
              <div style={{ marginTop: 12 }}>
                <LiveDetail forecast={detail.forecast} explanation={detail.explanation} busy={snapshotBusy} onSnapshot={() => { void recordSnapshot() }} />
              </div>
            )}
          </div>

          <div className="live-grid two">
            <div className="live-card">
              <div className="live-card-head">
                <h3><AlertTriangle size={14} /> Emergency activity early warning</h3>
                <span className={`live-chip ${statusChip(overview.emergency.warningLevel)}`}>{label(overview.emergency.warningLevel)}</span>
              </div>
              <p className="live-muted">Advisory SOS and request activity trend. It never classifies a medical emergency and never changes request priority.</p>
              {!overview.emergency.sufficient ? (
                <div className="state-box warn"><strong>Insufficient history for emergency trend</strong>Observed {overview.emergency.observedDays} of {overview.emergency.requiredHistoryDays} required days. No forecast generated.</div>
              ) : (
                <>
                  <div className="live-grid three">
                    <div className="live-stat"><small>Recent 7-day activity</small><strong>{num(overview.emergency.recent7Requests)}</strong><em>Previous 7 days: {num(overview.emergency.previous7Requests)}</em></div>
                    <div className="live-stat"><small>Change</small><strong>{signedPct(overview.emergency.percentChange)}</strong><em>{overview.emergency.earlyWarning ? 'Early warning active' : 'No early warning'}</em></div>
                    <div className="live-stat"><small>Predicted requests ({overview.emergency.horizonDays}d)</small><strong>{num(overview.emergency.predictedRequests)}</strong><em>Confidence {pct(overview.emergency.confidence)} ({overview.emergency.confidenceLevel})</em></div>
                  </div>
                  <TrendChart title="Request activity history vs forecast" history={overview.emergency.history} forecast={overview.emergency.forecast} />
                </>
              )}
              <SignalList title="Signals" items={overview.emergency.signals} />
            </div>

            <div className="live-card">
              <div className="live-card-head">
                <h3><Activity size={14} /> Donor network availability</h3>
                <span className={`live-chip ${statusChip(overview.donorAvailability.trend)}`}>{label(overview.donorAvailability.trend ?? 'NO TREND')}</span>
              </div>
              <p className="live-muted">Aggregate response and donation counts only. No donor identity, contact, location or clinical eligibility is returned or predicted.</p>
              {!overview.donorAvailability.sufficient ? (
                <div className="state-box warn"><strong>Insufficient donor history</strong>Observed {overview.donorAvailability.observedDays} of {overview.donorAvailability.requiredHistoryDays} required days. No forecast generated.</div>
              ) : (
                <div className="live-grid three">
                  <div className="live-stat"><small>Acceptance rate</small><strong>{pct(overview.donorAvailability.acceptanceRate)}</strong><em>{num(overview.donorAvailability.acceptedResponses)} accepted / {num(overview.donorAvailability.totalResponses)} responses</em></div>
                  <div className="live-stat"><small>Expected accepted responses</small><strong>{num(overview.donorAvailability.expectedAcceptedResponses)}</strong><em>Completed donation units: {num(overview.donorAvailability.completedDonationUnits)}</em></div>
                  <div className="live-stat"><small>Potential supply gap</small><strong>{num(overview.donorAvailability.potentialSupplyGap)}</strong><em>Confidence {pct(overview.donorAvailability.confidence)} ({overview.donorAvailability.confidenceLevel})</em></div>
                </div>
              )}
              <SignalList title="Signals" items={overview.donorAvailability.signals} />
            </div>
          </div>

          <div className="live-card">
            <div className="live-card-head">
              <div>
                <h3><Clock3 size={14} /> Recorded forecast history</h3>
                <p className="live-muted" style={{ marginBottom: 0 }}>Historical snapshots are kept separate from live forecasts and labelled stale after 24 hours. They are never shown as current guidance.</p>
              </div>
              <div className="live-head-actions">
                {history && <span className="live-chip">{history.count} recorded</span>}
                {history && history.staleCount > 0 && <span className="live-chip warn">{history.staleCount} stale</span>}
                {history && history.skippedInvalidCount > 0 && <span className="live-chip bad">{history.skippedInvalidCount} invalid skipped</span>}
                <button className="outline" type="button" onClick={() => { void loadHistory() }} disabled={historyLoading}><RefreshCw size={14} /> Reload history</button>
              </div>
            </div>
            {historyLoading && !history && <div className="state-box" role="status">Loading recorded forecast history...</div>}
            {historyError && <div className="state-box error" style={{ marginBottom: 8 }}><strong>History unavailable</strong>{historyError}</div>}
            {history && history.items.length === 0 && <p className="live-muted">No valid recorded forecast snapshots are available in your authorized scope.</p>}
            {history && history.items.length > 0 && (
              <div className="live-table-wrap">
                <table className="live-table">
                  <thead>
                    <tr><th>Recorded</th><th>Type / facility</th><th>Horizon</th><th>Predicted</th><th>Risk / urgency</th><th>Confidence</th><th>State</th><th></th></tr>
                  </thead>
                  <tbody>
                    {history.items.map(item => (
                      <tr key={item.id}>
                        <td>{formatDate(item.createdAt)}<small>{num(item.ageHours)}h ago</small></td>
                        <td><strong>{label(item.forecastType)}</strong><small>{item.facility?.name ?? 'Authorized scope'}</small></td>
                        <td>{item.horizonDays}d</td>
                        <td>{num(item.predictedUnits ?? item.predictedRequests)}</td>
                        <td>{pct(item.shortageRisk)}<small>{label(item.urgency ?? '—')}</small></td>
                        <td>{pct(item.confidence)}<small>{item.confidenceLevel ?? 'NONE'}</small></td>
                        <td>{item.stale ? <span className="live-chip bad">STALE</span> : <span className="live-chip ok">HISTORICAL</span>}<small>{label(item.dataStatus)}</small></td>
                        <td><button className="outline" type="button" onClick={() => { void openSnapshot(item.id) }} disabled={snapshotDetailLoading}>View</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {snapshotDetail && <SnapshotDetail forecast={snapshotDetail} onClose={() => setSnapshotDetail(null)} />}
          </div>

          <div className="live-card">
            <h3><ShieldAlert size={14} /> Limits of this intelligence</h3>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: 'var(--pc-text-secondary)', fontSize: 12, lineHeight: 1.7 }}>
              {overview.limitations.map((item, index) => <li key={index}>{item}</li>)}
            </ul>
            <p className="live-note">
              Every forecast is an unvalidated advisory statistical estimate with model version, horizon, confidence and generation time. It is not a clinical diagnosis, treatment recommendation or availability guarantee. Staff review and approve every consequential action outside this page.
            </p>
          </div>
        </>
      )}
    </div>
  )
}
