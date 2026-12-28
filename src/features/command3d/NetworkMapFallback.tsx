import { useMemo, useState } from 'react'
import { MapPin, ZoomIn, ZoomOut } from 'lucide-react'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
import type { NetworkEdge3D, NetworkNode3D } from './types.ts'

interface Props {
  nodes: NetworkNode3D[]
  edges: NetworkEdge3D[]
  selectedId: string | null
  onSelect: (node: NetworkNode3D) => void
}

/**
 * Provider-independent geographic healthcare map fallback.
 * Uses only authorized facility latitude/longitude coordinates.
 * Never invents missing coordinates or claims live ambulance/donor GPS tracking.
 */
export default function NetworkMapFallback({ nodes, edges, selectedId, onSelect }: Props) {
  const [kindFilter, setKindFilter] = useState<'ALL' | 'HOSPITAL' | 'BLOOD_BANK'>('ALL')
  const [zoom, setZoom] = useState(1)

  const filtered = useMemo(
    () => (kindFilter === 'ALL' ? nodes : nodes.filter(n => n.kind === kindFilter)),
    [nodes, kindFilter],
  )

  const withCoords = useMemo(
    () => filtered.filter(n => n.latitude !== null && n.longitude !== null),
    [filtered],
  )
  const missingCoords = useMemo(
    () => filtered.filter(n => n.latitude === null || n.longitude === null),
    [filtered],
  )

  const projected = useMemo(() => {
    if (withCoords.length === 0) return new Map<string, { px: number; py: number }>()
    const lats = withCoords.map(n => n.latitude as number)
    const lngs = withCoords.map(n => n.longitude as number)
    const minLat = Math.min(...lats)
    const maxLat = Math.max(...lats)
    const minLng = Math.min(...lngs)
    const maxLng = Math.max(...lngs)
    const latSpan = Math.max(0.01, maxLat - minLat)
    const lngSpan = Math.max(0.01, maxLng - minLng)

    const map = new Map<string, { px: number; py: number }>()
    for (const n of withCoords) {
      const px = 80 + (((n.longitude as number) - minLng) / lngSpan) * 540
      const py = 270 - (((n.latitude as number) - minLat) / latSpan) * 200
      map.set(n.id, { px, py })
    }
    return map
  }, [withCoords])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="live-card-head" style={{ marginBottom: 0 }}>
        <div className="segmented" role="group" aria-label="Filter facilities">
          {(['ALL', 'HOSPITAL', 'BLOOD_BANK'] as const).map(k => (
            <button key={k} type="button" className={kindFilter === k ? 'selected' : ''} onClick={() => setKindFilter(k)}>
              {k === 'ALL' ? 'All facilities' : k === 'HOSPITAL' ? 'Hospitals' : 'Blood banks'}
            </button>
          ))}
        </div>
        <div className="live-head-actions">
          <StatusBadge tone="neutral">External map provider: NOT_CONFIGURED</StatusBadge>
          <button className="outline" type="button" onClick={() => setZoom(z => Math.max(0.8, Number((z - 0.2).toFixed(1))))} aria-label="Zoom out">
            <ZoomOut size={14} />
          </button>
          <button className="outline" type="button" onClick={() => setZoom(z => Math.min(2.0, Number((z + 0.2).toFixed(1))))} aria-label="Zoom in">
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      <div style={{ border: '1px solid var(--pc-border)', borderRadius: 'var(--pc-radius-lg)', overflow: 'hidden', background: 'var(--pc-surface-muted)' }}>
        <svg viewBox="0 0 700 330" width="100%" height={330} role="img" aria-label="Provider-independent coordinate map of verified facilities">
          <g transform={`translate(${350 * (1 - zoom)}, ${165 * (1 - zoom)}) scale(${zoom})`}>
            {/* Subtle coordinate grid */}
            {[80, 215, 350, 485, 620].map(x => (
              <line key={x} x1={x} y1={20} x2={x} y2={310} stroke="var(--pc-border)" strokeWidth={1} strokeDasharray="4 4" />
            ))}
            {[60, 165, 270].map(y => (
              <line key={y} x1={40} y1={y} x2={660} y2={y} stroke="var(--pc-border)" strokeWidth={1} strokeDasharray="4 4" />
            ))}

            {/* Advisory connections */}
            {edges.map(edge => {
              const a = projected.get(edge.fromId)
              const b = projected.get(edge.toId)
              if (!a || !b) return null
              return (
                <line
                  key={edge.id}
                  x1={a.px}
                  y1={a.py}
                  x2={b.px}
                  y2={b.py}
                  stroke="#0f9d94"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  opacity={0.75}
                />
              )
            })}

            {/* Facility markers */}
            {withCoords.map(node => {
              const pos = projected.get(node.id)
              if (!pos) return null
              const isSelected = node.id === selectedId
              const fill = node.kind === 'HOSPITAL' ? '#0a2136' : '#0c837d'
              return (
                <g
                  key={node.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelect(node)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${node.name} (${node.kind})`}
                >
                  <circle cx={pos.px} cy={pos.py} r={isSelected ? 15 : 11} fill={fill} stroke="#ffffff" strokeWidth={2.5} />
                  <text x={pos.px} y={pos.py + 26} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--pc-text)">
                    {node.name.replace('[DEMO] ', '')}
                  </text>
                </g>
              )
            })}
          </g>
        </svg>
      </div>

      {missingCoords.length > 0 && (
        <div className="state-box warn" role="status">
          <strong><MapPin size={14} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />{missingCoords.length} facility record(s) missing coordinates</strong>
          <span>{missingCoords.map(m => m.name).join(', ')} — omitted from geographic plot rather than inventing coordinates.</span>
        </div>
      )}
    </div>
  )
}
