import { useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, Compass, RefreshCw } from 'lucide-react'
import { getResourceRouterRecommendations, type ResourceRouterResponse } from './api.ts'

const BLOOD_GROUPS = ['', 'A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG']
const COMPONENTS = ['', 'WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE']

export default function ResourceRouterLive() {
  const [bloodGroup, setBloodGroup] = useState('O_POS')
  const [component, setComponent] = useState('PACKED_RBC')
  const [requiredUnits, setRequiredUnits] = useState(4)
  const [data, setData] = useState<ResourceRouterResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async (e?: FormEvent) => {
    e?.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const res = await getResourceRouterRecommendations({
        ...(bloodGroup ? { bloodGroup } : {}),
        ...(component ? { component } : {}),
        requiredUnits,
      })
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Resource Router recommendations.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <section className="live-page" aria-label="Resource Router Intelligence">
      <div className="live-head">
        <div>
          <span className="data-pill stale">ADVISORY ONLY · HUMAN APPROVAL REQUIRED</span>
          <h1>Resource Router Intelligence</h1>
          <p>Compare verified blood bank availability, data freshness and optional coordinate distance. Never transfers stock or dispatches ambulances automatically.</p>
        </div>
        <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      <form className="live-card" onSubmit={load}>
        <div className="live-form-grid">
          <label>
            Blood group
            <select value={bloodGroup} onChange={e => setBloodGroup(e.target.value)}>
              {BLOOD_GROUPS.map(g => <option key={g || 'any'} value={g}>{g ? g.replace('_', ' ') : 'Any'}</option>)}
            </select>
          </label>
          <label>
            Component
            <select value={component} onChange={e => setComponent(e.target.value)}>
              {COMPONENTS.map(c => <option key={c || 'any'} value={c}>{c ? c.replaceAll('_', ' ') : 'Any'}</option>)}
            </select>
          </label>
          <label>
            Required units
            <input type="number" min={1} max={500} value={requiredUnits} onChange={e => setRequiredUnits(Number(e.target.value))} />
          </label>
        </div>
        <div style={{ marginTop: 12 }}>
          <button className="primary" type="submit" disabled={loading}>
            <Compass size={15} /> Evaluate options
          </button>
        </div>
      </form>

      {error && (
        <div className="state-box error" role="alert"><AlertTriangle size={16} /> <span>{error}</span></div>
      )}

      {loading ? (
        <div className="state-box" role="status"><strong>Evaluating resource options</strong>Checking verified facility availability...</div>
      ) : data && (
        <>
          <div className="live-card">
            <div className="live-card-head">
              <strong>Target: {data.targetFacility.name}</strong>
              <span className={`data-pill ${data.gapDetected ? 'demo' : 'live'}`}>
                {data.gapDetected ? 'RESOURCE GAP DETECTED' : 'OPTIONS AVAILABLE'}
              </span>
            </div>
            {data.missingOrStaleData.length > 0 && (
              <ul className="live-muted" style={{ marginTop: 8, paddingLeft: 18 }}>
                {data.missingOrStaleData.map(item => <li key={item}>{item}</li>)}
              </ul>
            )}
          </div>

          <div className="live-card">
            <strong>Primary & Alternative Recommendations ({data.recommendations.length + data.alternatives.length})</strong>
            {[...data.recommendations, ...data.alternatives].length === 0 ? (
              <p className="live-muted" style={{ marginTop: 10 }}>No verified blood banks returned for this query.</p>
            ) : (
              <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
                {[...data.recommendations, ...data.alternatives].map(item => (
                  <article key={item.bloodBankId} className="metric-box" style={{ textAlign: 'left' }}>
                    <div className="live-card-head">
                      <strong>#{item.rank} {item.name} ({item.city})</strong>
                      <span className={`data-pill ${item.tier === 'PRIMARY' ? 'live' : 'stale'}`}>
                        {item.tier} · score {item.score}
                      </span>
                    </div>
                    <p style={{ margin: '6px 0' }}>
                      Available: <strong>{item.availableUnits}</strong> · Screened: <strong>{item.screenedUnits}</strong> · Distance:{' '}
                      <strong>{item.distanceKm !== null ? `${item.distanceKm} km` : 'Unavailable'}</strong> · Data: <strong>{item.dataFreshness}</strong>
                    </p>
                    {item.reasons.length > 0 && (
                      <small style={{ display: 'block' }}>Reasons: {item.reasons.join(' ')}</small>
                    )}
                    {item.dataGaps.length > 0 && (
                      <small style={{ display: 'block', marginTop: 4 }}>Data gaps: {item.dataGaps.join(' ')}</small>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
