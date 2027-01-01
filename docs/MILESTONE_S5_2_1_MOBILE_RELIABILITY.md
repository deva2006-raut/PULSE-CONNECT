# Milestone S5.2.1 — Mobile Realtime Status Reliability

## Scope

This change fixes the mobile topbar horizontal overflow in stale, offline, reconnecting and unavailable realtime states. It adds executable Playwright regression coverage for mobile widths 320, 360, 390 and 430px across all realtime states and normal live data. Backend, mobile app, database, Redis and later S5.2 phases are not changed.

## Root cause

At widths `<= 560px`, `src/layout/live.css` hid `.data-pill` but left `.stale-note` visible. That note contains the non-wrapping sentence:

> Data may be out of date. Refreshing after reconnect.

When realtime data was stale, offline, connecting, reconnecting or unavailable, the long note stayed in the nowrap topbar row. Its flex item did not shrink, so the topbar extended past the viewport. The baseline audit measured a document width of `411px` at 320, 360 and 390px viewports. The `.data-pill` was hidden at these widths, so no accessible realtime status remained visible on mobile.

## Files changed

- `src/layout/AppShell.tsx`
- `src/layout/live.css`
- `tests/e2e/mobile-realtime.spec.ts` (new)
- `docs/MILESTONE_S5_2_1_MOBILE_RELIABILITY.md` (new)

## Responsive fix

- Added a compact mobile status indicator, `.mobile-realtime-status`, with a colored dot and short text: `Live`, `Stale`, `Connecting`, `Reconnecting`, `Offline`, `Unavailable` or `AI`.
- The compact indicator has `role="status"`, an accessible `aria-label` with the full realtime status and, when stale, the full explanation `Data may be out of date. Refreshing after reconnect.` Its `title` also keeps the full text plus the last realtime sync time when available.
- At `<= 560px`, the mobile indicator is shown, while `.data-pill` and the long `.stale-note` text are hidden to remove the overflow source. The meaningful status is not hidden: the compact indicator remains visible and the full explanation stays in the accessible label and title.
- The breadcrumb prefix `Workspace` is wrapped in `.crumbs-prefix`. It uses `display: contents` on desktop to preserve the existing layout and is hidden at `<= 560px`.
- The mobile `.crumbs` row now shrinks inside the topbar, and the current view title truncates with an ellipsis instead of pushing the row. The full view label is kept in its `title` attribute.
- Desktop (`> 560px`) behavior is unchanged: `.data-pill` and `.stale-note` remain visible, the compact indicator stays hidden, and the `Workspace` prefix remains in the breadcrumb row.
- Realtime context, state names, labels, reconnecting logic and stale timeout logic are unchanged.

## Test coverage

New Playwright spec: `tests/e2e/mobile-realtime.spec.ts`.

The spec mocks `/api/v1/auth/refresh`, `/auth/me`, notifications, preferences, realtime ticket responses and WebSocket traffic. It does not use external providers or a real database.

Coverage:

- Viewports: 320, 360, 390 and 430px.
- States: normal live, offline, reconnecting, unavailable and stale timeout.
- Each state and viewport asserts:
  - `document.documentElement.scrollWidth <= window.innerWidth + 1`.
  - `document.body.scrollWidth <= window.innerWidth + 1` and no body overflow beyond `body.clientWidth`.
  - The realtime status is accessible by role and full name, visible, has non-zero size and stays inside the viewport.
  - The compact label and the full status in the `title` attribute are present.
  - Existing mobile behavior remains: `.data-pill`, `.stale-note` and the `Workspace` prefix are hidden at mobile widths.
- Live and stale timeout tests also switch back to 1024px and assert that the desktop `.data-pill`, the full desktop status, the stale note and the `Workspace` breadcrumb prefix return.

## Viewport results

### Before fix (baseline audit)

| Viewport | Document scrollWidth | Horizontal overflow |
| --- | --- | --- |
| 320px | 411px | 91px |
| 360px | 411px | 51px |
| 390px | 411px | 21px |
| 430px | 430px | 0px |

The overflow came from `.stale-note` staying on one line at a width of about 233px in the topbar.

### After fix (measured by `mobile-realtime.spec.ts`)

All states report `documentElement.scrollWidth` and `body.scrollWidth` equal to the viewport width, with 0px horizontal overflow.

| State | Compact label | 320px doc/body | 360px doc/body | 390px doc/body | 430px doc/body |
| --- | --- | --- | --- | --- | --- |
| Normal live | Live | 320/320 | 360/360 | 390/390 | 430/430 |
| Offline | Offline | 320/320 | 360/360 | 390/390 | 430/430 |
| Reconnecting | Reconnecting | 320/320 | 360/360 | 390/390 | 430/430 |
| Unavailable | Unavailable | 320/320 | 360/360 | 390/390 | 430/430 |
| Stale timeout | Stale | 320/320 | 360/360 | 390/390 | 430/430 |

The furthest right edge of the compact indicator in any tested state was `192.77px` at 360px and wider viewports, and `189.84px` at 320px in the reconnecting state. Every indicator stayed inside the viewport.

## Validation results

| Check | Result |
| --- | --- |
| Relevant Playwright spec (`mobile-realtime.spec.ts`, 5 tests, 20 viewport/state checks) | Passed: 5 passed |
| Web lint (`npm run lint`) | Passed: 0 errors, 80 existing warnings |
| Web typecheck (`npx tsc -b --pretty false`) | Passed |
| Production web build (`npx vite build --outDir <temp>`) | Passed; built in 542ms |
| `git diff --check` | Passed |
| Full Playwright E2E suite locally | Not run — see limitations |

The Playwright regression spec was run with a temporary config outside the repository. The config started only the Vite web server and used browser-level route mocks. The standard `playwright.config.ts` runs `tests/e2e/global-setup.ts`, which runs `prisma migrate deploy` and resets/seeds the test database. That conflicts with the S5.2.1 rule not to run database resets or migrations, so the full suite was left to GitHub CI.

The production build used a temporary `--outDir` because the repository tracks baseline files in `dist/`. No tracked `dist/` files changed.

## Known limitations

- Local validation did not run the full database-backed E2E suite because of the no-migration/no-reset restriction. CI must run the full suite, including the existing `responsive.spec.ts` and the new mocked spec.
- The mobile topbar uses a compact status label instead of the full sentence. The full status and stale explanation are available visually through the `title` tooltip and to assistive technology through `aria-label`; they are not shown as a separate visible sentence at `<= 560px`.
- Long view titles truncate with an ellipsis on narrow screens; the full label is kept in the `title` attribute.
- The new tests use mocked API and WebSocket responses. They do not exercise the real realtime server, Redis or authentication backend.
- The production build still reports the pre-existing large-chunk warning for the 3D module. This change does not address it.
