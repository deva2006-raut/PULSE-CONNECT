import { useEffect, useState, type FormEvent } from 'react'
import { Activity, AlertTriangle, CheckCircle2, FlaskConical, GitCompare, RefreshCw, Sliders } from 'lucide-react'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton.tsx'
import { MetricCard } from '../../components/ui/MetricCard.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
import {
  compareDigitalTwinSimulations,
  getDigitalTwinOverview,
  listDigitalTwinSimulations,
  runDigitalTwinSimulation,
  type DigitalTwinOverviewResponse,
  type RunSimulationResponse,
  type SimulationListItem,
} from './api.ts'

function riskTone(level: string): 'success' | 'warning' | 'critical' | 'info' {
  if (level === 'CRITICAL') return 'critical'
  if (level === 'HIGH' || level === 'MODERATE') return 'warning'
  return 'success'
}

export default function DigitalTwinLive() {
  const [overview, setOverview] = useState<DigitalTwinOverviewResponse | null>(null)
  const [history, setHistory] = useState<SimulationListItem[]>([])
  const [latest, setLatest] = useState<RunSimulationResponse | null>(null)
  const [selectedCompare, setSelectedCompare] = useState<string[]>([])
  const [compared, setCompared] = useState<SimulationListItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [name, setName] = useState('Surge scenario (+30% demand)')
  const [dataMode, setDataMode] = useState<'HISTORICAL' | 'SYNTHETIC'>('SYNTHETIC')
  const [horizonDays, setHorizonDays] = useState(7)
  const [demandMultiplier, setDemandMultiplier] = useState(1.3)
  const [dailyInflowUnits, setDailyInflowUnits] = useState(2)
  const [expiryShockPercent, setExpiryShockPercent] = useState(10)
  const [syntheticBaseUnits, setSyntheticBaseUnits] = useState(24)
  const [syntheticDailyDemand, setSyntheticDailyDemand] = useState(4)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const [ov, list] = await Promise.all([getDigitalTwinOverview(), listDigitalTwinSimulations()])
      setOverview(ov)
      setHistory(list.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Digital Twin overview.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const handleRun = async (event: FormEvent) => {
    event.preventDefault()
    setRunning(true)
    setError(null)
    try {
      const res = await runDigitalTwinSimulation({
        name: name.trim() || 'Untitled scenario',
        dataMode,
        horizonDays,
        demandMultiplier,
        dailyInflowUnits,
        expiryShockPercent,
        ...(dataMode === 'SYNTHETIC' ? { syntheticBaseUnits, syntheticDailyDemand } : {}),
        save: true,
      })
      setLatest(res)
      const list = await listDigitalTwinSimulations()
      setHistory(list.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not run simulation.')
    } finally {
      setRunning(false)
    }
  }

  const toggleCompare = (id: string) => {
    setSelectedCompare(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : prev.length < 4 ? [...prev, id] : prev,
    )
  }

  const handleCompare = async () => {
    if (selectedCompare.length < 2) return
    setError(null)
    try {
      const res = await compareDigitalTwinSimulations(selectedCompare)
      setCompared(res.compared)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not compare simulations.')
    }
  }

  const maxChartStock = latest
    ? Math.max(1, ...latest.simulation.daily.map(d => Math.max(d.projectedStock, d.projectedDemand)))
    : 1

  return (
    <section className="pc-page" aria-label="Healthcare Digital Twin">
      <PageHeader
        badge={<StatusBadge tone="warning" icon={<FlaskConical size={11} />}>SIMULATED vs LIVE/HISTORICAL</StatusBadge>}
        title="Healthcare Digital Twin"
        subtitle="Model demand surges, supply inflows, and expiry shocks deterministically without modifying live hospital or blood bank records."
        actions={
          <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Refresh baseline
          </button>
        }
      />

      {error && (
        <div className="state-box error" role="alert">
          <AlertTriangle size={16} /> <span>{error}</span>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton label="Loading Digital Twin baseline" cards={5} />
      ) : overview && (
        <>
          <div className="live-card">
            <div className="live-card-head">
              <h3><Activity size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />{overview.facility.name}</h3>
              <StatusBadge tone="success" icon={<CheckCircle2 size={11} />}>LIVE / HISTORICAL BASELINE</StatusBadge>
            </div>
            <div className="pc-metric-grid">
              <MetricCard label="Available units" value={overview.baseline.availableUnits} tone="info" />
              <MetricCard label="Reserved units" value={overview.baseline.reservedUnits} />
              <MetricCard label="Quarantined" value={overview.baseline.quarantinedUnits} />
              <MetricCard
                label="Near expiry (7d)"
                value={overview.baseline.nearExpiryUnits}
                tone={overview.baseline.nearExpiryUnits > 0 ? 'warning' : 'neutral'}
              />
              <MetricCard label="Baseline daily demand" value={overview.baseline.baselineDailyDemand} hint="14-day rolling average" />
            </div>
            <p className="live-note">Advisory simulation only — no automated inventory, reservation, transfer, or dispatch action is executed.</p>
          </div>

          <form className="live-card" onSubmit={handleRun}>
            <div className="live-card-head">
              <h3><Sliders size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Run what-if simulation</h3>
              <StatusBadge tone="warning" icon={<FlaskConical size={11} />}>SIMULATED OUTPUT</StatusBadge>
            </div>
            <div className="live-form-grid">
              <label>
                Scenario name
                <input value={name} onChange={e => setName(e.target.value)} required minLength={3} maxLength={140} />
              </label>
              <label>
                Data mode
                <select value={dataMode} onChange={e => setDataMode(e.target.value as 'HISTORICAL' | 'SYNTHETIC')}>
                  <option value="SYNTHETIC">Synthetic scenario (labelled)</option>
                  <option value="HISTORICAL">Authorized historical baseline</option>
                </select>
              </label>
              <label>
                Horizon (days)
                <input type="number" min={1} max={30} value={horizonDays} onChange={e => setHorizonDays(Number(e.target.value))} />
              </label>
              <label>
                Demand multiplier
                <input type="number" step="0.1" min={0.25} max={5} value={demandMultiplier} onChange={e => setDemandMultiplier(Number(e.target.value))} />
              </label>
              <label>
                Daily inflow (units)
                <input type="number" min={0} max={500} value={dailyInflowUnits} onChange={e => setDailyInflowUnits(Number(e.target.value))} />
              </label>
              <label>
                Expiry shock (%)
                <input type="number" min={0} max={80} value={expiryShockPercent} onChange={e => setExpiryShockPercent(Number(e.target.value))} />
              </label>
              {dataMode === 'SYNTHETIC' && (
                <>
                  <label>
                    Synthetic starting units
                    <input type="number" min={0} max={5000} value={syntheticBaseUnits} onChange={e => setSyntheticBaseUnits(Number(e.target.value))} />
                  </label>
                  <label>
                    Synthetic daily demand
                    <input type="number" step="0.5" min={0} max={500} value={syntheticDailyDemand} onChange={e => setSyntheticDailyDemand(Number(e.target.value))} />
                  </label>
                </>
              )}
            </div>
            <button className="primary" type="submit" disabled={running}>
              {running ? 'Running simulation...' : 'Run & save simulation'}
            </button>
          </form>

          {latest && (
            <div className="live-card">
              <div className="live-card-head">
                <h3>Result: {latest.name}</h3>
                <StatusBadge tone={riskTone(latest.simulation.summary.riskLevel)}>
                  SIMULATED · {latest.simulation.dataMode} · {latest.simulation.summary.riskLevel}
                </StatusBadge>
              </div>
              <div className="pc-metric-grid">
                <MetricCard label="Risk level" value={latest.simulation.summary.riskLevel} tone={riskTone(latest.simulation.summary.riskLevel)} />
                <MetricCard label="Start → End" value={`${latest.simulation.summary.startingUnits} → ${latest.simulation.summary.endingUnits}`} hint="units" />
                <MetricCard label="Peak shortage" value={latest.simulation.summary.peakShortageUnits} tone={latest.simulation.summary.peakShortageUnits > 0 ? 'critical' : 'success'} />
                <MetricCard label="Days to depletion" value={latest.simulation.summary.daysUntilDepletion ?? 'None'} />
                <MetricCard label="Utilization peak" value={`${latest.simulation.summary.utilizationPeakPercent}%`} />
              </div>

              <div className="pc-chart-wrap" aria-label="Simulated daily projected stock chart">
                <p className="live-note" style={{ marginBottom: 6 }}>
                  Projected daily stock (teal = stock remaining, red = shortage day). Values are strictly SIMULATED.
                </p>
                <div className="pc-chart-bars">
                  {latest.simulation.daily.slice(0, 14).map(point => {
                    const heightPct = Math.max(6, Math.round((point.projectedStock / maxChartStock) * 100))
                    const hasShortage = point.shortageUnits > 0
                    return (
                      <div className="pc-chart-col" key={point.day} title={`Day ${point.day} (${point.date}): stock ${point.projectedStock}, demand ${point.projectedDemand}, shortage ${point.shortageUnits}`}>
                        <span className="pc-chart-val">{point.projectedStock}</span>
                        <div
                          className={`pc-chart-bar ${hasShortage ? 'shortage' : ''}`.trim()}
                          style={{ height: `${heightPct}px` }}
                        />
                        <span className="pc-chart-label">D{point.day}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="live-card">
            <div className="live-card-head">
              <h3>Simulation history ({history.length})</h3>
              <button className="outline" type="button" disabled={selectedCompare.length < 2} onClick={() => void handleCompare()}>
                <GitCompare size={14} /> Compare selected ({selectedCompare.length})
              </button>
            </div>
            {history.length === 0 ? (
              <EmptyState
                icon={<FlaskConical size={22} />}
                title="No saved simulations yet"
                description="Run a scenario above to store and compare simulated inventory trajectories."
              />
            ) : (
              <div className="live-table-wrap">
                <table className="live-table">
                  <thead>
                    <tr>
                      <th>Compare</th>
                      <th>Scenario</th>
                      <th>Mode</th>
                      <th>Horizon</th>
                      <th>Risk</th>
                      <th>End units</th>
                      <th>Shortage peak</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map(sim => (
                      <tr key={sim.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selectedCompare.includes(sim.id)}
                            onChange={() => toggleCompare(sim.id)}
                            aria-label={`Select ${sim.name} for comparison`}
                          />
                        </td>
                        <td><strong>{sim.name}</strong><small>{new Date(sim.createdAt).toLocaleString()}</small></td>
                        <td><StatusBadge tone="warning">SIMULATED · {sim.dataMode}</StatusBadge></td>
                        <td>{sim.horizonDays}d</td>
                        <td><StatusBadge tone={riskTone(sim.summary.riskLevel)}>{sim.summary.riskLevel}</StatusBadge></td>
                        <td>{sim.summary.endingUnits}</td>
                        <td>{sim.summary.peakShortageUnits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {compared && (
            <div className="live-card">
              <div className="live-card-head">
                <h3>What-if comparison</h3>
                <StatusBadge tone="warning">SIMULATED ONLY</StatusBadge>
              </div>
              <div className="pc-metric-grid">
                {compared.map(item => (
                  <MetricCard
                    key={item.id}
                    label={`${item.name} (${item.dataMode})`}
                    value={`${item.summary.endingUnits}u`}
                    hint={`Risk: ${item.summary.riskLevel} · Peak shortage: ${item.summary.peakShortageUnits} · Depletion: ${item.summary.daysUntilDepletion ?? 'None'}`}
                    tone={riskTone(item.summary.riskLevel)}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
