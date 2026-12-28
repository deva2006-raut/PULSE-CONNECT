# PULSE CONNECT — Milestone N Interactive Command Center

Date: 2026-12-28  
Branch: `development`

## Unified Modes
1. **3D Healthcare Network** — interactive WebGL node/edge graph with live-or-synthetic badge and contextual Facility Inspector.
2. **3D Hospital Campus** — 3-floor, 10-zone procedural interior explorer with floor filtering and keyboard-accessible zone list.
3. **Geographic Map** — provider-independent SVG map plotting only records with valid coordinates, filterable by Hospital / Blood Bank, with explicit missing-coordinate notices.

## Access Control
- Gated in `src/layout/navigation.ts`, `src/App.tsx`, and `src/layout/AppShell.tsx` via `canViewCommand3D` (`analytics.read` or `transfers.manage`).
- Android `CommandCenterScreen.tsx` keeps the fast, battery-friendly aggregate Command Center and notes that full WebGL 3D runs on Web.
