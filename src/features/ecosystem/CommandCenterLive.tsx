import { useEffect, useState } from 'react'
import { AlertTriangle, Radar, RefreshCw, ShieldAlert } from 'lucide-react'
import { getCommandCenterSummaryApi, type CommandCenterSummary } from './api.ts'

export default function CommandCenterLive() {
  const [data, setData] = useState<CommandCenterSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      setData(await getCommandCenterSummaryApi(7))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Command Center summary.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  return (
    <section className="live-page" aria-label="Healthcare Command Center">
      <div className="live-head">
        <div>
          <span className="data-pill live">AGGREGATE ONLY · NO PII</span>
          <h1>Healthcare Command Center</h1>
          <p>Permission-scoped network operations overview integrating inventory, SOS, campaigns, Predictive Intelligence and TrustGuard advisories.</p>
        </div>
        <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {error && <div className="state-box error" role="alert"><AlertTriangle size={16} /> <span>{error}</span></div>}

      {loading ? (
        <div className="state-box" role="status"><strong>Loading Command Center</strong>Aggregating authorized operational status...</div>
      ) : data && (
        <>
          <div className="live-card">
            <div className="live-card-head">
              <strong><Radar size={16} /> Scope: {data.scope}</strong>
              <span className={`data-pill ${data.realtime.freshness === 'LIVE' ? 'live' : 'stale'}`}>
                Realtime: {data.realtime.freshness}
              </span>
            </div>
            <p className="live-muted">{data.privacyNotice}</p>
            <div className="metric-grid" style={{ marginTop: 12 }}>
              <div className="metric-box"><small>Hospitals</small><strong>{data.hospitals.total}</strong></div>
              <div className="metric-box"><small>Blood banks</small><strong>{data.bloodBanks.total}</strong></div>
              <div className="metric-box"><small>Available units</small><strong>{data.bloodBanks.inventory.availableUnits}</strong></div>
              <div className="metric-box"><small>Near expiry (7d)</small><strong>{data.bloodBanks.inventory.nearExpiryUnits}</strong></div>
              <div className="metric-box"><small>Open SOS</small><strong>{data.sos.openCount}</strong></div>
              <div className="metric-box"><small>Transfers</small><strong>{data.networkActivity.transfersTotal}</strong></div>
              <div className="metric-box"><small>Campaigns</small><strong>{data.campaigns.total}</strong></div>
              <div className="metric-box"><small>Confirmed donations</small><strong>{data.campaigns.confirmedDonations}</strong></div>
            </div>
          </div>

          <div className="live-card">
            <strong><ShieldAlert size={16} /> Advisory Intelligence Status</strong>
            <div className="metric-grid" style={{ marginTop: 12 }}>
              <div className="metric-box">
                <small>Shortage indicator</small>
                <strong>{data.bloodBanks.inventory.lowStockIndicator ? 'ATTENTION' : 'NORMAL'}</strong>
              </div>
              <div className="metric-box">
                <small>Predictive Intelligence</small>
                <strong>{data.predictive?.available ? 'UNVALIDATED' : 'UNAVAILABLE'}</strong>
              </div>
              <div className="metric-box">
                <small>TrustGuard Advisory</small>
                <strong>{data.trustGuard.restricted ? 'RESTRICTED' : data.trustGuard.available ? 'INCLUDED' : 'UNAVAILABLE'}</strong>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
