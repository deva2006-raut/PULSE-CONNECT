# PULSE CONNECT — Milestone N 3D Architecture

Date: 2026-12-28  
Branch: `development`

## Technology Selection
- **Three.js** (`three` + `@types/three`, exact-pinned) with `OrbitControls` from `three/examples/jsm/controls/OrbitControls.js`.
- Chosen over React Three Fiber to avoid React 19 peer-dependency friction and keep bundle size lean.
- All 3D geometry is **100% procedural** (no external copyrighted 3D models; zero unverified asset licenses).

## Component Structure (`src/features/command3d/`)
- `types.ts` — strongly-typed contracts with explicit `DataOrigin` (`LIVE` | `SYNTHETIC` | `SIMULATED` | `UNAVAILABLE`).
- `demoData.ts` — clearly labelled `[DEMO]` synthetic network layout and 10-zone synthetic 3-floor hospital interior layout.
- `WebGLErrorBoundary.tsx` — React error boundary + WebGL feature detection fallback.
- `HealthcareNetwork3D.tsx` — interactive WebGL network scene with orbit/zoom/pan, raycasting click selection, smooth camera transitions, pulsing alert rings (`prefers-reduced-motion` aware), and full GPU resource disposal on unmount.
- `HospitalCampus3D.tsx` — interactive 3-floor, 10-zone hospital campus scene with floor filtering, raycasting selection, smooth camera lerp, overview reset, and keyboard-accessible zone list.
- `NetworkMapFallback.tsx` — provider-independent SVG coordinate map (no fake API keys, omits missing coordinates honestly).
- `CommandCenter3DLive.tsx` — unified tabbed Command Center integrating `/api/v1/command-center/summary` and `/api/v1/resource-router/recommendations`.
