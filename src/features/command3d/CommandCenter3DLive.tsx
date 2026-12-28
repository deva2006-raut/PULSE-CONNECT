import { useEffect, useState } from 'react'
import { Box, Building2, Globe, MapPin, RefreshCw, ShieldAlert } from 'lucide-react'
import { MetricCard } from '../../components/ui/MetricCard.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
import { getCommandCenterSummaryApi, getResourceRouterRecommendations, type CommandCenterSummary } from '../ecosystem/api.ts'
import { SYNTHETIC_NETWORK_EDGES, SYNTHETIC_NETWORK_NODES } from './demoData.ts'
import HealthcareNetwork3D from './HealthcareNetwork3D.tsx'
import HospitalCampus3D from './HospitalCampus3D.tsx'
import NetworkMapFallback from './NetworkMapFallback.tsx'
import type { DataOrigin, NetworkEdge3D, NetworkNode3D } from './types.ts'
import { WebGLErrorBoundary } from './WebGLErrorBoundary.tsx'

type Tab = 'network' | 'campus' | 'map'

export default function CommandCenter3DLive({ darkMode = false }: { darkMode?: boolean }) {
  const [tab, setTab] = useState<Tab>('network')
  const [summary, setSummary] = useState<CommandCenterSummary | null>(null)
  const [nodes, setNodes] = useState<NetworkNode3D[]>(SYNTHETIC_NETWORK_NODES)
  const [edges, setEdges] = useState<NetworkEdge3D[]>(SYNTHETIC_NETWORK_EDGES)
  const [dataOrigin, setDataOrigin] = useState<DataOrigin>('SYNTHETIC')
  const [selectedNode, setSelectedNode] = useState<NetworkNode3D | null>(SYNTHETIC_NETWORK_NODES[0] ?? null)
  const [loading, setLoading] = useState(false)

  const syncLive = async () => {
    setLoading(true)
    try {
      const [cc, rr] = await Promise.allSettled([
        getCommandCenterSummaryApi(7),
        getResourceRouterRecommendations({ requiredUnits: 4 }),
      ])

      if (cc.status === 'fulfilled') {
        setSummary(cc.value)
      }

      if (rr.status === 'fulfilled' && rr.value.recommendations.length > 0) {
        const recs = [...rr.value.recommendations, ...rr.value.alternatives]
        const target = rr.value.targetFacility
        const builtNodes: NetworkNode3D[] = [
          {
            id: target.id,
            name: target.name,
            kind: target.kind === 'BLOOD_BANK' ? 'BLOOD_BANK' : 'HOSPITAL',
            city: target.city,
            state: target.state,
            x: -2.4,
            z: 0,
            latitude: null,
            longitude: null,
            availableUnits: cc.status === 'fulfilled' ? cc.value.bloodBanks.inventory.availableUnits : null,
            openSosCount: cc.status === 'fulfilled' ? cc.value.sos.openCount : null,
            status: rr.value.gapDetected ? 'ALERT' : 'OPERATIONAL',
            dataOrigin: 'LIVE',
            description: 'Authorized target facility from Resource Router API.',
          },
          ...recs.slice(0, 6).map((item, idx) => {
            const angle = (idx / Math.max(1, recs.length)) * Math.PI * 1.4 - 0.7
            return {
              id: item.bloodBankId,
              name: item.name,
              kind: 'BLOOD_BANK' as const,
              city: item.city,
              state: item.state,
              x: Number((Math.cos(angle) * 3.4).toFixed(2)),
              z: Number((Math.sin(angle) * 3.0).toFixed(2)),
              latitude: null,
              longitude: null,
              availableUnits: item.availableUnits,
              openSosCount: null,
              status: (item.availableUnits <= 2 ? 'LOW_STOCK' : 'OPERATIONAL') as NetworkNode3D['status'],
              dataOrigin: 'LIVE' as const,
              description: item.reasons[0] ?? 'Verified blood bank returned by Resource Router.',
            }
          }),
        ]
        const builtEdges: NetworkEdge3D[] = recs.slice(0, 6).map(item => ({
          id: `rr-${item.bloodBankId}`,
          fromId: item.bloodBankId,
          toId: target.id,
          label: `Advisory (${item.tier}, score ${item.score})`,
          advisory: true,
          dataOrigin: 'LIVE',
        }))
        setNodes(builtNodes)
        setEdges(builtEdges)
        setSelectedNode(builtNodes[0] ?? null)
        setDataOrigin('LIVE')
      } else {
        setNodes(SYNTHETIC_NETWORK_NODES)
        setEdges(SYNTHETIC_NETWORK_EDGES)
        setDataOrigin('SYNTHETIC')
      }
    } catch {
      setNodes(SYNTHETIC_NETWORK_NODES)
      setEdges(SYNTHETIC_NETWORK_EDGES)
      setDataOrigin('SYNTHETIC')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void syncLive()
  }, [])

  return (
    <section className="pc-page" aria-label="Interactive 3D Healthcare Command Center">
      <PageHeader
        badge={
          <StatusBadge tone={dataOrigin === 'LIVE' ? 'success' : 'warning'} icon={<Box size={11} />}>
            {dataOrigin === 'LIVE' ? 'LIVE DATA (ADVISORY)' : 'SYNTHETIC DEMONSTRATION DATA'}
          </StatusBadge>
        }
        title="3D Healthcare Command Center"
        subtitle="Explore connected hospitals, blood banks, advisory Resource Router links, and a 3-floor interactive hospital campus layout."
        actions={
          <button className="outline" type="button" onClick={() => void syncLive()} disabled={loading}>
            <RefreshCw size={15} /> {loading ? 'Syncing...' : 'Sync authorized data'}
          </button>
        }
      />

      <div className="segmented" role="tablist" aria-label="3D visualization modes">
        <button type="button" role="tab" aria-selected={tab === 'network'} className={tab === 'network' ? 'selected' : ''} onClick={() => setTab('network')}>
          <Box size={13} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} /> 3D Healthcare Network
        </button>
        <button type="button" role="tab" aria-selected={tab === 'campus'} className={tab === 'campus' ? 'selected' : ''} onClick={() => setTab('campus')}>
          <Building2 size={13} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} /> 3D Hospital Campus
        </button>
        <button type="button" role="tab" aria-selected={tab === 'map'} className={tab === 'map' ? 'selected' : ''} onClick={() => setTab('map')}>
          <Globe size={13} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} /> Geographic Map
        </button>
      </div>

      {summary && (
        <div className="pc-metric-grid">
          <MetricCard label="Hospitals (LIVE)" value={summary.hospitals.total} />
          <MetricCard label="Blood banks (LIVE)" value={summary.bloodBanks.total} />
          <MetricCard label="Available units (LIVE)" value={summary.bloodBanks.inventory.availableUnits} tone="info" />
          <MetricCard label="Open SOS (LIVE)" value={summary.sos.openCount} tone={summary.sos.openCount > 0 ? 'critical' : 'success'} />
          <MetricCard label="Realtime status" value={summary.realtime.freshness} tone={summary.realtime.freshness === 'LIVE' ? 'success' : 'warning'} />
        </div>
      )}

      {tab === 'network' && (
        <div className="live-grid two" style={{ gridTemplateColumns: 'minmax(0, 1.8fr) minmax(260px, 1fr)' }}>
          <div className="live-card">
            <WebGLErrorBoundary fallbackTitle="3D Network fallback" fallbackBody="WebGL could not initialize. Use the facility selector on the right or switch to the Geographic Map.">
              <HealthcareNetwork3D
                nodes={nodes}
                edges={edges}
                selectedId={selectedNode?.id ?? null}
                onSelect={node => setSelectedNode(node)}
                onReset={() => setSelectedNode(null)}
                darkMode={darkMode}
              />
            </WebGLErrorBoundary>
          </div>

          <div className="live-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="live-card-head" style={{ marginBottom: 0 }}>
              <h3>Facility Inspector</h3>
              <StatusBadge tone={selectedNode?.dataOrigin === 'LIVE' ? 'success' : 'warning'}>
                {selectedNode ? `${selectedNode.dataOrigin} DATA` : 'NONE SELECTED'}
              </StatusBadge>
            </div>
            {selectedNode ? (
              <>
                <strong>{selectedNode.name}</strong>
                <p className="live-note" style={{ marginTop: 0 }}>
                  <MapPin size={12} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
                  {selectedNode.city}, {selectedNode.state} · {selectedNode.kind.replace('_', ' ')}
                </p>
                <p className="live-muted" style={{ marginBottom: 4 }}>{selectedNode.description}</p>
                <div className="pc-metric-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <MetricCard label="Available units" value={selectedNode.availableUnits ?? 'N/A'} />
                  <MetricCard label="Open SOS" value={selectedNode.openSosCount ?? 'N/A'} />
                </div>
              </>
            ) : (
              <p className="live-muted">Select a facility node in the 3D scene or from the list below.</p>
            )}

            <hr style={{ border: 0, borderTop: '1px solid var(--pc-border)', margin: '4px 0' }} />
            <small style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--pc-text-muted)' }}>
              Nodes ({nodes.length})
            </small>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 170, overflowY: 'auto' }}>
              {nodes.map(n => (
                <button
                  key={n.id}
                  type="button"
                  className={selectedNode?.id === n.id ? 'primary' : 'outline'}
                  style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '7px 10px', fontSize: 12 }}
                  onClick={() => setSelectedNode(n)}
                >
                  {n.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'campus' && (
        <div className="live-card">
          <HospitalCampus3D darkMode={darkMode} />
        </div>
      )}

      {tab === 'map' && (
        <div className="live-card">
          <NetworkMapFallback
            nodes={nodes}
            edges={edges}
            selectedId={selectedNode?.id ?? null}
            onSelect={node => setSelectedNode(node)}
          />
        </div>
      )}

      <div className="state-box" role="note">
        <strong><ShieldAlert size={14} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Data trust & advisory boundary</strong>
        <span>
          Connections represent advisory Resource Router recommendations only — no automatic transfers, ambulance dispatch, or clinical decisions occur.
          When live authorized backend data is unavailable, clearly labelled SYNTHETIC demonstration nodes are shown and are never presented as live hospital availability.
          No patient or donor PII is exposed in this 3D experience.
        </span>
      </div>
    </section>
  )
}
