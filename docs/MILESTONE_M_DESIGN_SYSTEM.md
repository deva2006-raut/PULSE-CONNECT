# PULSE CONNECT — Milestone M Design System

Date: 2026-12-28  
Branch: `development`

## Visual Identity
- **Palette** (preserved and unified from `design/tokens.json` v1.0.0 across Web and Android):
  - Primary: Deep Navy (`#0A2136`), Teal (`#0C837D`), Clean White (`#FFFFFF`)
  - Neutrals: Soft clinical slate scale (`#F4F7F9` → `#0D2231`)
  - Semantic: Success (`#206E48`), Warning (`#9C5D12`), Critical/Emergency (`#C7333E`), Info (`#2C6898`)
  - Light & dark semantic tokens supported automatically.
- **Typography**: `Manrope` for headings/metrics (strong hierarchy, tight `-0.02em` tracking) and readable body text.
- **Motion**: Subtle fade-up transitions (220 ms), card hover elevation (160 ms), and shimmer skeletons — disabled automatically under `prefers-reduced-motion: reduce`.

## New Reusable Web Components (`src/components/ui/`)
- `PageHeader` — semantic `<header>` with badge slot, responsive heading, subtitle, and actions.
- `MetricCard` — token-driven KPI card with label, value, optional hint, and semantic tone.
- `StatusBadge` — accessible pill pairing icon + uppercase text (never color alone).
- `LoadingSkeleton` — accessible `role="status"` shimmer skeleton.
- `EmptyState` — consistent empty state with icon, heading, description, and optional action.
- Stylesheet: `src/design/milestone-m.css` imported by `src/layout/AppShell.tsx`.
