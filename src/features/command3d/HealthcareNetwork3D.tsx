import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Building2, Droplets, RotateCcw } from 'lucide-react'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
import { isWebGLAvailable } from './WebGLErrorBoundary.tsx'
import type { NetworkEdge3D, NetworkNode3D } from './types.ts'

interface Props {
  nodes: NetworkNode3D[]
  edges: NetworkEdge3D[]
  selectedId: string | null
  onSelect: (node: NetworkNode3D) => void
  onReset: () => void
  darkMode?: boolean
}

const DEFAULT_CAM_POS = new THREE.Vector3(0, 7.2, 10.5)
const DEFAULT_TARGET = new THREE.Vector3(0, 0.4, 0)

export default function HealthcareNetwork3D({
  nodes,
  edges,
  selectedId,
  onSelect,
  onReset,
  darkMode = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [webglOk] = useState(() => (typeof window !== 'undefined' ? isWebGLAvailable() : false))
  const [contextLost, setContextLost] = useState(false)
  const desiredCamPos = useRef(DEFAULT_CAM_POS.clone())
  const desiredTarget = useRef(DEFAULT_TARGET.clone())
  const isTransitioning = useRef(false)
  const onSelectRef = useRef(onSelect)
  const nodesRef = useRef(nodes)

  useEffect(() => {
    onSelectRef.current = onSelect
    nodesRef.current = nodes
  }, [onSelect, nodes])

  // Smoothly focus camera when selectedId changes
  useEffect(() => {
    if (!selectedId) {
      desiredCamPos.current.copy(DEFAULT_CAM_POS)
      desiredTarget.current.copy(DEFAULT_TARGET)
      isTransitioning.current = true
      return
    }
    const found = nodes.find(n => n.id === selectedId)
    if (found) {
      desiredTarget.current.set(found.x, 0.8, found.z)
      desiredCamPos.current.set(found.x + 2.8, 3.6, found.z + 4.4)
      isTransitioning.current = true
    }
  }, [selectedId, nodes])

  useEffect(() => {
    if (!webglOk || !containerRef.current) return
    const container = containerRef.current
    const width = Math.max(300, container.clientWidth)
    const height = Math.max(320, container.clientHeight || 420)

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(darkMode ? '#07161f' : '#eef4f8')
    scene.fog = new THREE.Fog(darkMode ? '#07161f' : '#eef4f8', 14, 30)

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 80)
    camera.position.copy(DEFAULT_CAM_POS)

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 3.5
    controls.maxDistance = 20
    controls.maxPolarAngle = Math.PI / 2 - 0.08
    controls.target.copy(DEFAULT_TARGET)
    controls.addEventListener('start', () => {
      isTransitioning.current = false
    })

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, darkMode ? 0.65 : 0.85)
    scene.add(ambient)
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.1)
    keyLight.position.set(8, 12, 6)
    scene.add(keyLight)
    const fillLight = new THREE.DirectionalLight(0x2cb8ae, 0.45)
    fillLight.position.set(-8, 5, -6)
    scene.add(fillLight)

    // Subtle ground grid
    const grid = new THREE.GridHelper(18, 18, darkMode ? 0x173a4a : 0xc4d2db, darkMode ? 0x0e2633 : 0xdce5eb)
    scene.add(grid)

    const pickables: THREE.Object3D[] = []
    const pulseRings: THREE.Mesh[] = []
    const disposables: Array<{ dispose: () => void }> = []

    const nodeById = new Map<string, NetworkNode3D>()
    for (const node of nodes) {
      nodeById.set(node.id, node)
      const group = new THREE.Group()
      group.position.set(node.x, 0, node.z)
      group.userData = { nodeId: node.id }

      const isSelected = node.id === selectedId
      const isHospital = node.kind === 'HOSPITAL'

      if (isHospital) {
        const towerGeo = new THREE.BoxGeometry(1.1, isSelected ? 2.15 : 1.85, 1.1)
        const towerMat = new THREE.MeshStandardMaterial({
          color: node.status === 'ALERT' ? 0xa6262f : isSelected ? 0x215784 : 0x0a2136,
          roughness: 0.42,
          metalness: 0.15,
        })
        const tower = new THREE.Mesh(towerGeo, towerMat)
        tower.position.y = (isSelected ? 2.15 : 1.85) / 2
        tower.userData = { nodeId: node.id }
        group.add(tower)
        pickables.push(tower)
        disposables.push(towerGeo, towerMat)

        // Subtle emergency roof cross marker
        const crossGeo = new THREE.BoxGeometry(0.5, 0.1, 0.16)
        const crossMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xc7333e, emissiveIntensity: 0.35 })
        const bar1 = new THREE.Mesh(crossGeo, crossMat)
        bar1.position.y = (isSelected ? 2.15 : 1.85) + 0.08
        const bar2 = bar1.clone()
        bar2.rotation.y = Math.PI / 2
        group.add(bar1, bar2)
        disposables.push(crossGeo, crossMat)
      } else {
        const cylGeo = new THREE.CylinderGeometry(0.62, 0.68, isSelected ? 1.35 : 1.15, 24)
        const cylMat = new THREE.MeshStandardMaterial({
          color: node.status === 'LOW_STOCK' ? 0xb26b16 : 0x0c837d,
          roughness: 0.35,
          metalness: 0.2,
        })
        const cyl = new THREE.Mesh(cylGeo, cylMat)
        cyl.position.y = (isSelected ? 1.35 : 1.15) / 2
        cyl.userData = { nodeId: node.id }
        group.add(cyl)
        pickables.push(cyl)
        disposables.push(cylGeo, cylMat)
      }

      // Base ring for status clarity
      const ringGeo = new THREE.RingGeometry(0.82, 0.98, 32)
      const ringColor =
        node.status === 'ALERT'
          ? 0xc7333e
          : node.status === 'LOW_STOCK'
            ? 0xb26b16
            : isSelected
              ? 0x0f9d94
              : 0x32709f
      const ringMat = new THREE.MeshBasicMaterial({
        color: ringColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: isSelected ? 0.95 : 0.6,
      })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.rotation.x = -Math.PI / 2
      ring.position.y = 0.02
      group.add(ring)
      if (node.status === 'ALERT' || isSelected) {
        pulseRings.push(ring)
      }
      disposables.push(ringGeo, ringMat)

      scene.add(group)
    }

    // Advisory network connections (smooth elevated curves)
    for (const edge of edges) {
      const from = nodeById.get(edge.fromId)
      const to = nodeById.get(edge.toId)
      if (!from || !to) continue
      const mid = new THREE.Vector3((from.x + to.x) / 2, 1.85, (from.z + to.z) / 2)
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(from.x, 0.7, from.z),
        mid,
        new THREE.Vector3(to.x, 0.7, to.z),
      )
      const points = curve.getPoints(32)
      const lineGeo = new THREE.BufferGeometry().setFromPoints(points)
      const lineMat = new THREE.LineBasicMaterial({
        color: edge.advisory ? 0x0f9d94 : 0x32709f,
        transparent: true,
        opacity: 0.72,
      })
      const line = new THREE.Line(lineGeo, lineMat)
      scene.add(line)
      disposables.push(lineGeo, lineMat)
    }

    // Raycasting selection
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const handlePointerDown = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickables, false)
      const hitId = hits[0]?.object.userData?.nodeId as string | undefined
      if (hitId) {
        const match = nodesRef.current.find(n => n.id === hitId)
        if (match) onSelectRef.current(match)
      }
    }
    renderer.domElement.addEventListener('pointerdown', handlePointerDown)
    const handleContextLost = (e: Event) => {
      e.preventDefault()
      setContextLost(true)
    }
    const handleContextRestored = () => {
      setContextLost(false)
    }
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost)
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored)

    // Resize handler
    const resizeObserver = new ResizeObserver(() => {
      const nextW = Math.max(300, container.clientWidth)
      const nextH = Math.max(320, container.clientHeight || 420)
      camera.aspect = nextW / nextH
      camera.updateProjectionMatrix()
      renderer.setSize(nextW, nextH)
    })
    resizeObserver.observe(container)

    let frameId = 0
    const clock = new THREE.Clock()
    const animate = () => {
      frameId = requestAnimationFrame(animate)
      // Pause rendering work when the browser tab is hidden to save GPU/battery.
      if (document.hidden) return
      const t = clock.getElapsedTime()

      if (isTransitioning.current) {
        const alpha = reducedMotion ? 1 : 0.08
        camera.position.lerp(desiredCamPos.current, alpha)
        controls.target.lerp(desiredTarget.current, alpha)
        if (camera.position.distanceTo(desiredCamPos.current) < 0.05) {
          isTransitioning.current = false
        }
      }

      if (!reducedMotion) {
        for (const ring of pulseRings) {
          const s = 1 + Math.sin(t * 2.4) * 0.08
          ring.scale.set(s, s, 1)
        }
      }

      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown)
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored)
      controls.dispose()
      for (const item of disposables) item.dispose()
      renderer.dispose()
    }
  }, [webglOk, nodes, edges, selectedId, darkMode])

  if (!webglOk || contextLost) {
    return (
      <div className="state-box warn" role="status">
        <strong>{contextLost ? 'WebGL graphics context was interrupted' : 'WebGL is unavailable in this browser'}</strong>
        <span>Select facilities from the accessible list below or switch to the Geographic Map tab.</span>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="live-card-head" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <StatusBadge tone="info" icon={<Building2 size={11} />}>Hospital node</StatusBadge>
          <StatusBadge tone="primary" icon={<Droplets size={11} />}>Blood bank hub</StatusBadge>
          <StatusBadge tone="warning">Amber = low stock</StatusBadge>
          <StatusBadge tone="critical">Red = alert / SOS</StatusBadge>
        </div>
        <button className="outline" type="button" onClick={onReset}>
          <RotateCcw size={14} /> Reset camera
        </button>
      </div>

      <div
        ref={containerRef}
        role="img"
        aria-label="Interactive 3D healthcare network connecting hospitals and blood banks. Drag to rotate, scroll to zoom, click a facility to inspect."
        style={{
          width: '100%',
          height: 430,
          borderRadius: 'var(--pc-radius-lg)',
          overflow: 'hidden',
          border: '1px solid var(--pc-border)',
          background: darkMode ? '#07161f' : '#eef4f8',
          touchAction: 'none',
        }}
      />
      <p className="live-note" style={{ marginTop: 0 }}>
        Drag to rotate · Scroll to zoom · Right-drag to pan · Click any 3D facility node or pick from the accessible list.
      </p>
    </div>
  )
}
