import { useEffect, useState, type FormEvent } from 'react'
import { Activity, AlertTriangle, GitCompare, RefreshCw, Sliders } from 'lucide-react'
import {
  compareDigitalTwinSimulations,
  getDigitalTwinOverview,
  listDigitalTwinSimulations,
  runDigitalTwinSimulation,
  type DigitalTwinOverviewResponse,
  type RunSimulationResponse,
  type SimulationListItem,
} from './api.ts'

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

  return (
    <section className="live-page" aria-label="Healthcare Digital Twin">
      <div className="live-head">
        <div>
          <span className="data-pill stale">SIMULATED vs LIVE/HISTORICAL</span>
          <h1>Healthcare Digital Twin</h1>
          <p>Run deterministic what-if demand, inflow and expiry scenarios without changing live hospital or blood bank records.</p>
        </div>
        <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> Refresh baseline
        </button>
      </div>

      {error && (
        <div className="state-box error" role="alert">
          <AlertTriangle size={16} /> <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="state-box" role="status"><strong>Loading Digital Twin</strong>Fetching authorized facility baseline...</div>
      ) : overview && (
        <>
          <div className="live-card">
            <div className="live-card-head">
              <strong><Activity size={16} /> {overview.facility.name}</strong>
              <span className="data-pill live">LIVE / HISTORICAL BASELINE</span>
            </div>
            <div className="metric-grid" style={{ marginTop: 12 }}>
              <div className="metric-box"><small>Available units</small><strong>{overview.baseline.availableUnits}</strong></div>
              <div className="metric-box"><small>Reserved units</small><strong>{overview.baseline.reservedUnits}</strong></div>
              <div className="metric-box"><small>Quarantined</small><strong>{overview.baseline.quarantinedUnits}</strong></div>
              <div className="metric-box"><small>Near expiry (7d)</small><strong>{overview.baseline.nearExpiryUnits}</strong></div>
              <div className="metric-box"><small>Baseline daily demand</small><strong>{overview.baseline.baselineDailyDemand}</strong></div>
            </div>
            <p className="live-muted" style={{ marginTop: 8 }}>
              Advisory only — no automated inventory, reservation, transfer or dispatch action is executed.
            </p>
          </div>

          <form className="live-card" onSubmit={handleRun}>
            <div className="live-card-head">
              <strong><Sliders size={16} /> Run what-if simulation</strong>
              <span className="data-pill demo">SIMULATED OUTPUT</span>
            </div>
            <div className="live-form-grid" style={{ marginTop: 12 }}>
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
            <div style={{ marginTop: 14 }}>
              <button className="primary" type="submit" disabled={running}>
                {running ? 'Running simulation...' : 'Run & save simulation'}
              </button>
            </div>
          </form>

          {latest && (
            <div className="live-card">
              <div className="live-card-head">
                <strong>Latest result: {latest.name}</strong>
                <span className="data-pill stale">SIMULATED · {latest.simulation.dataMode}</span>
              </div>
              <div className="metric-grid" style={{ marginTop: 12 }}>
                <div className="metric-box"><small>Risk level</small><strong>{latest.simulation.summary.riskLevel}</strong></div>
                <div className="metric-box"><small>Start → End units</small><strong>{latest.simulation.summary.startingUnits} → {latest.simulation.summary.endingUnits}</strong></div>
                <div className="metric-box"><small>Peak shortage</small><strong>{latest.simulation.summary.peakShortageUnits}</strong></div>
                <div className="metric-box"><small>Days to depletion</small><strong>{latest.simulation.summary.daysUntilDepletion ?? 'None'}</strong></div>
                <div className="metric-box"><small>Utilization peak</small><strong>{latest.simulation.summary.utilizationPeakPercent}%</strong></div>
              </div>
            </div>
          )}

          <div className="live-card">
            <div className="live-card-head">
              <strong>Simulation history ({history.length})</strong>
              <button className="outline" type="button" disabled={selectedCompare.length < 2} onClick={() => void handleCompare()}>
                <GitCompare size={14} /> Compare selected ({selectedCompare.length})
              </button>
            </div>
            {history.length === 0 ? (
              <p className="live-muted" style={{ marginTop: 10 }}>No saved simulations yet. Run a scenario above to compare options.</p>
            ) : (
              <div className="live-table-wrap" style={{ marginTop: 10 }}>
                <table className="live-table">
                  <thead>
                    <tr>
                      <th>Select</th>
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
                        <td><strong>{sim.name}</strong><br /><small>{new Date(sim.createdAt).toLocaleString()}</small></td>
                        <td><span className="data-pill stale">SIMULATED · {sim.dataMode}</span></td>
                        <td>{sim.horizonDays}d</td>
                        <td>{sim.summary.riskLevel}</td>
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
                <strong>What-if comparison</strong>
                <span className="data-pill stale">SIMULATED ONLY</span>
              </div>
              <div className="metric-grid" style={{ marginTop: 12 }}>
                {compared.map(item => (
                  <div className="metric-box" key={item.id}>
                    <small>{item.name} ({item.dataMode})</small>
                    <strong>{item.summary.riskLevel} · {item.summary.endingUnits}u</strong>
                    <small>Peak shortage: {item.summary.peakShortageUnits} · Depletion: {item.summary.daysUntilDepletion ?? 'None'}</small>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
