# PULSE CONNECT — Milestone N 3D Healthcare Network

Date: 2026-12-28  
Branch: `development`

## Visual Encoding
- **Hospital nodes**: Deep navy architectural towers with subtle red-cross roof marker (`ALERT` turns tower crimson).
- **Blood bank hubs**: Teal cylindrical storage hubs (`LOW_STOCK` turns amber).
- **Connections**: Smooth elevated quadratic Bezier curves representing **advisory Resource Router links only** (never automatic transfers or live ambulance tracking).
- **Interaction**: Orbit, zoom, pan, raycast click, smooth camera focus transition, reset-to-overview, and keyboard-accessible node list.

## Data Sources
- Attempts authorized live sync via `GET /api/v1/command-center/summary` and `GET /api/v1/resource-router/recommendations`.
- When live authorized data is unavailable or empty, falls back to clearly labelled **`SYNTHETIC DEMONSTRATION DATA`** (`[DEMO]` prefix) and displays an explicit warning badge.
