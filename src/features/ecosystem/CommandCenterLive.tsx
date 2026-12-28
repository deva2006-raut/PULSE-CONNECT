import { useEffect, useState } from 'react'
import { AlertTriangle, Radar, Radio, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton.tsx'
import { MetricCard } from '../../components/ui/MetricCard.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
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
    <section className="pc-page" aria-label="Healthcare Command Center">
      <PageHeader
        badge={<StatusBadge tone="info" icon={<ShieldCheck size={11} />}>AGGREGATE ONLY · NO PII</StatusBadge>}
        title="Healthcare Command Center"
        subtitle="Permission-scoped network operations overview integrating inventory, SOS activity, campaigns, Predictive Intelligence, and TrustGuard advisories."
        actions={
          <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      {error && <div className="state-box error" role="alert"><AlertTriangle size={16} /> <span>{error}</span></div>}

      {loading ? (
        <LoadingSkeleton label="Loading Command Center summary" cards={4} />
      ) : data && (
        <>
          <div className="live-card">
            <div className="live-card-head">
              <h3><Radar size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Scope: {data.scope}</h3>
              <StatusBadge
                tone={data.realtime.freshness === 'LIVE' ? 'success' : 'warning'}
                icon={<Radio size={11} />}
              >
                Realtime: {data.realtime.freshness}
              </StatusBadge>
            </div>
            <p className="live-muted">{data.privacyNotice}</p>
            <div className="pc-metric-grid">
              <MetricCard label="Hospitals" value={data.hospitals.total} />
              <MetricCard label="Blood banks" value={data.bloodBanks.total} />
              <MetricCard label="Available units" value={data.bloodBanks.inventory.availableUnits} tone="info" />
              <MetricCard
                label="Near expiry (7d)"
                value={data.bloodBanks.inventory.nearExpiryUnits}
                tone={data.bloodBanks.inventory.nearExpiryUnits > 0 ? 'warning' : 'neutral'}
              />
              <MetricCard
                label="Open SOS"
                value={data.sos.openCount}
                tone={data.sos.openCount > 0 ? 'critical' : 'success'}
              />
              <MetricCard label="Transfers" value={data.networkActivity.transfersTotal} />
              <MetricCard label="Campaigns" value={data.campaigns.total} />
              <MetricCard label="Confirmed donations" value={data.campaigns.confirmedDonations} hint="Verified attended only" />
            </div>
          </div>

          <div className="live-card">
            <div className="live-card-head">
              <h3><ShieldAlert size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Advisory Intelligence Status</h3>
              <StatusBadge tone="neutral">Human approval required</StatusBadge>
            </div>
            <div className="pc-metric-grid">
              <MetricCard
                label="Shortage indicator"
                value={data.bloodBanks.inventory.lowStockIndicator ? 'ATTENTION' : 'NORMAL'}
                tone={data.bloodBanks.inventory.lowStockIndicator ? 'warning' : 'success'}
              />
              <MetricCard
                label="Predictive Intelligence"
                value={data.predictive?.available ? 'UNVALIDATED' : 'UNAVAILABLE'}
                hint="Deterministic statistical estimate"
                tone={data.predictive?.available ? 'warning' : 'neutral'}
              />
              <MetricCard
                label="TrustGuard Advisory"
                value={data.trustGuard.restricted ? 'RESTRICTED' : data.trustGuard.available ? 'INCLUDED' : 'UNAVAILABLE'}
                hint={data.trustGuard.restricted ? 'Requires flags.review' : undefined}
              />
            </div>
          </div>
        </>
      )}
    </section>
  )
}
