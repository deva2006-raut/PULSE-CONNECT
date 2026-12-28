import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Layers, RotateCcw } from 'lucide-react'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
import { DEMO_HOSPITAL_ZONES } from './demoData.ts'
import { isWebGLAvailable } from './WebGLErrorBoundary.tsx'
import type { HospitalZone3D } from './types.ts'

interface Props {
  darkMode?: boolean
}

const DEFAULT_CAM = new THREE.Vector3(6.8, 5.8, 7.6)
const DEFAULT_TARGET = new THREE.Vector3(0, 1.5, 0.9)

export default function HospitalCampus3D({ darkMode = false }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [webglOk] = useState(() => (typeof window !== 'undefined' ? isWebGLAvailable() : false))
  const [contextLost, setContextLost] = useState(false)
  const [floorFilter, setFloorFilter] = useState<0 | 1 | 2 | 3>(0)
  const [selectedZone, setSelectedZone] = useState<HospitalZone3D>(DEMO_HOSPITAL_ZONES[0]!)
  const desiredCam = useRef(DEFAULT_CAM.clone())
  const desiredTarget = useRef(DEFAULT_TARGET.clone())
  const transitioning = useRef(false)

  useEffect(() => {
    desiredTarget.current.set(...selectedZone.position)
    desiredCam.current.set(
      selectedZone.position[0] + 4.0,
      selectedZone.position[1] + 2.8,
      selectedZone.position[2] + 4.8,
    )
    transitioning.current = true
  }, [selectedZone])

  const resetOverview = () => {
    setFloorFilter(0)
    desiredCam.current.copy(DEFAULT_CAM)
    desiredTarget.current.copy(DEFAULT_TARGET)
    transitioning.current = true
  }

  useEffect(() => {
    if (!webglOk || !containerRef.current) return
    const container = containerRef.current
    const width = Math.max(300, container.clientWidth)
    const height = Math.max(320, container.clientHeight || 420)
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(darkMode ? '#07161f' : '#eef4f8')

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60)
    camera.position.copy(DEFAULT_CAM)

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 3
    controls.maxDistance = 18
    controls.maxPolarAngle = Math.PI / 2 - 0.05
    controls.target.copy(DEFAULT_TARGET)
    controls.addEventListener('start', () => {
      transitioning.current = false
    })

    scene.add(new THREE.AmbientLight(0xffffff, darkMode ? 0.65 : 0.9))
    const sun = new THREE.DirectionalLight(0xffffff, 1.05)
    sun.position.set(8, 12, 6)
    scene.add(sun)

    const grid = new THREE.GridHelper(16, 16, darkMode ? 0x173a4a : 0xc4d2db, darkMode ? 0x0e2633 : 0xdce5eb)
    scene.add(grid)

    const disposables: Array<{ dispose: () => void }> = []
    const pickables: THREE.Object3D[] = []

    // Floor slab plates
    const slabHeights = [0.05, 1.15, 2.25]
    slabHeights.forEach((y, idx) => {
      const floorNum = (idx + 1) as 1 | 2 | 3
      const visible = floorFilter === 0 || floorFilter === floorNum
      const slabGeo = new THREE.BoxGeometry(7.8, 0.1, 4.4)
      const slabMat = new THREE.MeshStandardMaterial({
        color: darkMode ? 0x122f3d : 0xdce5eb,
        transparent: true,
        opacity: visible ? 0.88 : 0.14,
        roughness: 0.75,
      })
      const slab = new THREE.Mesh(slabGeo, slabMat)
      slab.position.set(0.1, y, 1.1)
      scene.add(slab)
      disposables.push(slabGeo, slabMat)
    })

    // 10 interactive zones
    for (const zone of DEMO_HOSPITAL_ZONES) {
      const isSelected = zone.id === selectedZone.id
      const isFloorVisible = floorFilter === 0 || floorFilter === zone.floor
      const geo = new THREE.BoxGeometry(...zone.size)
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(zone.color),
        transparent: true,
        opacity: isFloorVisible ? (isSelected ? 0.98 : 0.78) : 0.12,
        emissive: isSelected ? new THREE.Color(zone.color) : new THREE.Color('#000000'),
        emissiveIntensity: isSelected ? 0.25 : 0,
        roughness: 0.38,
        metalness: 0.08,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(...zone.position)
      mesh.userData = { zoneId: zone.id }
      scene.add(mesh)
      if (isFloorVisible) pickables.push(mesh)
      disposables.push(geo, mat)
    }

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickables, false)
      const zoneId = hits[0]?.object.userData?.zoneId as string | undefined
      const match = DEMO_HOSPITAL_ZONES.find(z => z.id === zoneId)
      if (match) setSelectedZone(match)
    }
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    const onContextLost = (e: Event) => {
      e.preventDefault()
      setContextLost(true)
    }
    const onContextRestored = () => {
      setContextLost(false)
    }
    renderer.domElement.addEventListener('webglcontextlost', onContextLost)
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored)

    const resizeObserver = new ResizeObserver(() => {
      const nextW = Math.max(300, container.clientWidth)
      const nextH = Math.max(320, container.clientHeight || 420)
      camera.aspect = nextW / nextH
      camera.updateProjectionMatrix()
      renderer.setSize(nextW, nextH)
    })
    resizeObserver.observe(container)

    let frameId = 0
    const animate = () => {
      frameId = requestAnimationFrame(animate)
      if (document.hidden) return
      if (transitioning.current) {
        const alpha = reducedMotion ? 1 : 0.08
        camera.position.lerp(desiredCam.current, alpha)
        controls.target.lerp(desiredTarget.current, alpha)
        if (camera.position.distanceTo(desiredCam.current) < 0.05) {
          transitioning.current = false
        }
      }
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored)
      controls.dispose()
      for (const item of disposables) item.dispose()
      renderer.dispose()
    }
  }, [webglOk, floorFilter, selectedZone, darkMode])

  const visibleZones = floorFilter === 0 ? DEMO_HOSPITAL_ZONES : DEMO_HOSPITAL_ZONES.filter(z => z.floor === floorFilter)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="live-card-head" style={{ marginBottom: 0 }}>
        <div className="segmented" role="group" aria-label="Floor selection">
          {([0, 1, 2, 3] as const).map(f => (
            <button
              key={f}
              type="button"
              className={floorFilter === f ? 'selected' : ''}
              onClick={() => setFloorFilter(f)}
            >
              <Layers size={12} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
              {f === 0 ? 'All floors' : `Floor ${f}`}
            </button>
          ))}
        </div>
        <button className="outline" type="button" onClick={resetOverview}>
          <RotateCcw size={14} /> Return to overview
        </button>
      </div>

      <div className="live-grid two" style={{ gridTemplateColumns: 'minmax(0, 1.8fr) minmax(260px, 1fr)' }}>
        {!webglOk || contextLost ? (
          <div className="state-box warn" role="status">
            <strong>{contextLost ? 'WebGL graphics context was interrupted' : 'WebGL is unavailable in this browser'}</strong>
            <span>Use the floor filter and keyboard-accessible zone list on the right to inspect all 10 hospital zones.</span>
          </div>
        ) : (
          <div
            ref={containerRef}
            role="img"
            aria-label="Interactive 3D synthetic hospital campus layout with 3 floors and 10 selectable zones."
            style={{
              width: '100%',
              height: 410,
              borderRadius: 'var(--pc-radius-lg)',
              overflow: 'hidden',
              border: '1px solid var(--pc-border)',
              background: darkMode ? '#07161f' : '#eef4f8',
              touchAction: 'none',
            }}
          />
        )}

        <div className="live-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <StatusBadge tone="warning">SYNTHETIC DEMONSTRATION LAYOUT</StatusBadge>
          <h3 style={{ marginBottom: 0 }}>{selectedZone.name}</h3>
          <p className="live-note" style={{ marginTop: 0 }}>
            Floor {selectedZone.floor} · {selectedZone.category}
          </p>
          <p className="live-muted" style={{ marginBottom: 4 }}>{selectedZone.description}</p>
          <p className="live-note" style={{ marginTop: 0 }}>{selectedZone.operationalNote}</p>

          <hr style={{ border: 0, borderTop: '1px solid var(--pc-border)', margin: '4px 0' }} />
          <small style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--pc-text-muted)' }}>
            Select zone (keyboard accessible)
          </small>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
            {visibleZones.map(z => (
              <button
                key={z.id}
                type="button"
                className={selectedZone.id === z.id ? 'primary' : 'outline'}
                style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '7px 10px', fontSize: 12 }}
                onClick={() => setSelectedZone(z)}
              >
                F{z.floor} · {z.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
