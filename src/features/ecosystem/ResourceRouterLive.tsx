import { useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, CheckCircle2, Compass, RefreshCw, ShieldAlert } from 'lucide-react'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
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
    <section className="pc-page" aria-label="Resource Router Intelligence">
      <PageHeader
        badge={<StatusBadge tone="warning" icon={<ShieldAlert size={11} />}>ADVISORY ONLY · HUMAN APPROVAL REQUIRED</StatusBadge>}
        title="Resource Router Intelligence"
        subtitle="Compare verified blood bank availability, screening clearance, data freshness, and optional coordinate distance. Never transfers stock or dispatches ambulances automatically."
        actions={
          <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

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
        <button className="primary" type="submit" disabled={loading}>
          <Compass size={15} /> Evaluate options
        </button>
      </form>

      {error && (
        <div className="state-box error" role="alert"><AlertTriangle size={16} /> <span>{error}</span></div>
      )}

      {loading ? (
        <LoadingSkeleton label="Evaluating verified blood banks" cards={3} />
      ) : data && (
        <>
          <div className="live-card">
            <div className="live-card-head">
              <h3>Target: {data.targetFacility.name}</h3>
              <StatusBadge
                tone={data.gapDetected ? 'critical' : 'success'}
                icon={data.gapDetected ? <AlertTriangle size={11} /> : <CheckCircle2 size={11} />}
              >
                {data.gapDetected ? 'RESOURCE GAP DETECTED' : 'OPTIONS AVAILABLE'}
              </StatusBadge>
            </div>
            {data.missingOrStaleData.length > 0 && (
              <ul className="live-muted" style={{ paddingLeft: 18, marginBottom: 0 }}>
                {data.missingOrStaleData.map(item => <li key={item}>{item}</li>)}
              </ul>
            )}
          </div>

          <div className="live-card">
            <h3>Primary & Alternative Recommendations ({data.recommendations.length + data.alternatives.length})</h3>
            {[...data.recommendations, ...data.alternatives].length === 0 ? (
              <EmptyState
                icon={<Compass size={22} />}
                title="No verified options found"
                description="No verified blood banks matched the current blood group, component, and quantity filter."
              />
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                {[...data.recommendations, ...data.alternatives].map(item => (
                  <article key={item.bloodBankId} className="pc-list-card">
                    <div className="live-card-head" style={{ marginBottom: 2 }}>
                      <strong>#{item.rank} {item.name} · {item.city}</strong>
                      <StatusBadge tone={item.tier === 'PRIMARY' ? 'success' : item.tier === 'ALTERNATIVE' ? 'info' : 'warning'}>
                        {item.tier} · Score {item.score}
                      </StatusBadge>
                    </div>
                    <p className="live-muted" style={{ marginBottom: 2 }}>
                      Available: <strong>{item.availableUnits}</strong> · Screened: <strong>{item.screenedUnits}</strong> · Distance:{' '}
                      <strong>{item.distanceKm !== null ? `${item.distanceKm} km` : 'Unavailable'}</strong> · Freshness: <strong>{item.dataFreshness}</strong>
                    </p>
                    {item.reasons.length > 0 && (
                      <span className="live-note" style={{ marginTop: 0 }}>Reasons: {item.reasons.join(' ')}</span>
                    )}
                    {item.dataGaps.length > 0 && (
                      <span className="live-note" style={{ marginTop: 0 }}>Data gaps: {item.dataGaps.join(' ')}</span>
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
