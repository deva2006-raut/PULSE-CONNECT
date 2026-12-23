# PULSE CONNECT — Design System (Phase 6)

One design language for the existing web app and the Expo mobile app. Tokens live in
[`design/tokens.json`](../design/tokens.json); the generator writes both platforms from that
single source. Visual direction: modern, premium healthcare technology — trustworthy, calm,
clean and accessible.

## 1. Principles

- **Calm by default, urgent when it matters.** Deep navy and healthcare teal carry the brand.
  Red is reserved for the PULSE SOS control and critical alerts; amber marks warnings and
  synthetic-demo labels; green marks success and verified/available states.
- **Never mislead.** No screen promises blood availability, clinical eligibility or a
  compatible match. Coordination-only notes are shown with SOS, donor and staff actions.
- **Confirm sensitive actions.** SOS needs review + acknowledgement + press-and-hold.
  Availability, consents, match responses, request lifecycle, inventory and transfer actions
  use confirmation sheets that state the effect before the API call.
- **Label demo data.** Records flagged as synthetic show a `Synthetic demo` badge. Legacy
  web screens that still use in-memory samples show `Demo UI · sample data`; API-backed
  screens show `Live API` / `Live API data`.
- **Accessible contrast and touch targets.** Text and status colours come from semantic
  tokens with light and dark values; buttons are at least 44 px high on mobile; focus rings
  are visible on web; status is never conveyed by colour alone (label + icon).

## 2. Colour

Palette families in `design/tokens.json`: `navy` (950–50), `teal` (800–50), `neutral`
(950–0), `red` (emergency/critical only), `amber` (warning), `green` (success), `blue` (info).

| Purpose | Light | Dark |
| --- | --- | --- |
| App background | `#F4F7F9` | `#07161F` |
| Surface / card | `#FFFFFF` | `#0E2633` |
| Elevated surface | `#FFFFFF` | `#0B1F2B` |
| Primary text | `#0D2231` | `#EAF3F6` |
| Secondary / muted text | `#445B69` / `#687D8A` | `#B5C8D2` / `#8AA3B0` |
| Border / strong border | `#DCE5EB` / `#C4D2DB` | `#1F4152` / `#2C566B` |
| Primary (teal) | `#0C837D` | `#2CB8AE` |
| Primary soft | `#E4F5F2` | `#0F383C` |
| Navy (hero, sidebar accents) | `#0A2136` | `#0F2D48` |
| Critical (SOS, emergency) | `#C7333E` | `#F06A73` |
| Critical soft / border | `#FCE4E6` / `#F3BFC4` | `#3A1A20` / `#6A3038` |
| Warning / soft | `#9C5D12` / `#FBEFD9` | `#E3A856` / `#3A2A14` |
| Success / soft | `#206E48` / `#E2F3EA` | `#63C591` / `#123326` |
| Info / soft | `#2C6898` / `#E5F0F9` | `#78B4E2` / `#122C40` |
| Focus ring | `#0C837D` | `#4FCBC2` |

Rules:

- Use critical red only for the SOS button, critical priority and destructive/blocking errors.
- Do not use red for ordinary warnings, validation hints or branding.
- Use semantic tokens (for example `colors.primary`, `colors.surface`, `colors.critical`),
  not raw palette numbers, in screens and components.

## 3. Typography

- Display / headings: **Manrope** (600–800), letter spacing tight for large headings.
- Body / UI: **DM Sans** (400–700).
- Mono: system monospace stack for codes (request codes, unit codes, card IDs).
- Sizes: 11, 12, 14, 16, 20, 26, 32, 40, 52 with paired line heights (16–60).
- Mobile text variants used by `AppText`: `caption`, `body`, `bodyStrong`, `label`, `title`,
  `heading`, `display`, `mono`.
- Minimum readable body size on mobile is 14; captions are 12; uppercase eyebrow labels use
  wide letter spacing.

## 4. Spacing, radius, elevation, motion

- Spacing scale: 0, 4, 8, 12, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80.
- Radius: 4, 8, 12, 16, 20, 28, pill. Cards use 16–20; buttons use 12–16 or pill for chips.
- Elevation: `sm` (1–2 px), `md` (cards, popovers), `lg` (sheets/hero elements); shadows are
  subtle navy-tinted in light mode and black in dark mode.
- Motion durations: `fast` 140 ms, `base` 220 ms, `slow` 320 ms, `hold` 1400 ms (SOS
  press-and-hold); easing `cubic-bezier(0.2, 0.8, 0.2, 1)`. Animations are subtle:
  screen fade-in, press feedback, hold progress fill and sheet entry. No looping or
  attention-seeking motion on medical content.
- Layout: max content width 1180 px; sidebar 256 px at 900 px and wider; compact top bar
  58 px + bottom tab bar 66 px below 900 px.

## 5. Token pipeline

```shell
# edit design/tokens.json, then from the repository root:
npm run design:tokens
```

`scripts/build-design-tokens.mjs` emits:

- `src/design/tokens.css` — `--pc-*` CSS variables for light `:root`, `.dark-mode`,
  `.landing-dark`, plus typography, spacing, radius, shadows and motion variables.
- `mobile/src/theme/tokens.ts` — typed `lightColors`, `darkColors`, typography, spacing,
  radius, shadows, motion and layout values for React Native.

Commit both generated files with the token change. CI regenerates and fails on a diff.
Do not edit generated token files by hand.

Web integration: `src/index.css` imports the tokens and `src/design/design-system.css`
maps existing legacy classes (`.sos-card`, `.sos-live`, `.dark-mode`, `.landing-dark`,
`.data-pill`, etc.) onto semantic tokens. Existing web screens keep their layout and
behaviour; the only web UI change in Phase 6 is token/CSS refinement and font/title metadata.

Mobile integration: `mobile/src/theme/ThemeProvider.tsx` exposes `useTheme()` with
`colors`, `typography`, `spacing`, `radius`, `shadows`, `motion`, `layout`, `isDark` and
`mode` (`system` | `light` | `dark`). Appearance choice is stored in AsyncStorage. Fonts
load through `@expo-google-fonts/manrope` and `@expo-google-fonts/dm-sans`.

## 6. Mobile building blocks

Location: `mobile/src/components/ui/`.

| Component | Purpose |
| --- | --- |
| `Screen` | Safe-area page container with scroll, page header (eyebrow, title, subtitle, actions, back button) and consistent max-width padding. |
| `AppText` | Typography variants + semantic colour tokens. |
| `Card` | Surface card with border, radius and optional tone (`default`, `critical`, `warning`, `success`, `info`) for alerts and hero panels. |
| `Button` | Primary, secondary, ghost, critical and success variants; icon support; loading/disabled states; 44 px minimum height. |
| `Field` | Label, required hint, help text, error text and styled text input. |
| `SelectChips` | Single-select chip group with radio accessibility state; used for blood groups, priorities, components, filters. |
| `Sheet` | Modal bottom sheet with backdrop, title, close button and keyboard-safe scrolling. |
| `ConfirmSheet` | Confirmation dialog with title, message, optional detail block, confirm/cancel labels and busy state. |
| `HoldToConfirmButton` | Progress-fill button for SOS; requires a continuous 1.4 s press, resets on early release. |
| `States` | `LoadingState`, `ErrorState` (with retry), `EmptyState` and inline banners for success/error/offline. |

Feature modules live in `mobile/src/features/`: `home/`, `requests/`, `sos/`, `discover/`,
`donor/`, `inventory/`, `transfers/`, `admin/`, `account/`. Route files in
`mobile/src/app/` are thin wrappers that render these screens inside `Screen`.

API and auth: `mobile/src/api/client.ts` (typed fetch wrapper, Bearer token, error
normalisation, cookie refresh on web / `Cookie` header refresh on native), `src/auth/AuthContext.tsx`
(session state, active workspace, sign in/out, refresh), `src/hooks/useApi.ts` (loading,
error, refetch helpers).

## 7. Role-based navigation

| Workspace | Tabs / routes |
| --- | --- |
| Patient & attendant | Home, Requests, SOS (centre primary), Discover, Account; request detail `/app/request/[id]` |
| Donor | Home (availability + incoming requests), Requests (matches), Donor card, Privacy, Account |
| Hospital operations | Home (dashboard + incoming SOS), Requests, Transfers, Account; request detail |
| Blood bank operations | Home (inventory summary + alerts), Inventory, Transfers, Account |
| Platform admin | Home (platform overview), Requests, Verify, Account |

At ≥ 900 px the shell shows a left sidebar with brand, workspace card, navigation, Live API
pill, theme toggle and avatar; below 900 px it shows a compact top bar with the same
actions and a bottom tab bar. Multi-role accounts switch workspaces from **Account →
Workspace**; the workspace preference is remembered. A `NetInfo` offline banner appears
above the content when the device loses connectivity.

## 8. States, confirmations and safety patterns

- **Loading**: skeleton/spinner states per screen; no empty layout flashes.
- **Empty**: `EmptyState` explains why there is no data and offers the next action.
- **Error**: `ErrorState` shows the API message (never raw stack traces) and a Retry button;
  inline action errors appear above the form or action.
- **Success**: success banner/sheet text states what changed and what happens next.
- **Offline**: top banner "You are offline" with retry; cached tokens do not fake success.
- **Synthetic labels**: `Synthetic demo` badge on records whose names start with `[DEMO]`
  or whose demo IDs match seed patterns; donation records in the donor history show the
  badge when they come from synthetic seed data.
- **PULSE SOS**: step 1 need (priority, blood group, component, units, patient name, optional
  phone), step 2 hospital (verified directory or custom, location, search radius, needed-by),
  step 3 review with acknowledgement checkbox and hold-to-confirm. The request is sent once
  with an `Idempotency-Key`; double submissions are blocked; a success screen shows the
  request code and a clear "does not guarantee blood availability" note.
- **Donor availability**: switch opens a confirmation that states the new status and keeps
  consents intact; becoming available requires both matching consents.
- **Consents**: grant and revoke each require confirmation; revoking a matching consent warns
  that availability becomes `UNAVAILABLE`.
- **Staff actions**: each action states the transition and consequence (for example
  "Verify this request?" or "Dispatch these units?"); rejections and discards need a reason
  where the API requires one.
- **Donor card**: shows blood group, coarse area, status, card ID and completed donation
  totals, with the explicit note that it is not a government ID and does not certify
  eligibility.

## 9. Accessibility checklist

- Colour contrast: semantic text/background pairs are chosen for WCAG AA (4.5:1 body,
  3:1 large text/UI). Critical red is paired with white text and an icon/label.
- Touch targets ≥ 44 × 44 px; chips use radio role and selected state; switches use switch
  role; buttons expose accessible names and disabled/busy state.
- Forms use visible labels, required markers, error text below the field and appropriate
  keyboard types (`email-address`, `phone-pad`, numeric) and autocomplete hints.
- Web focus-visible outline uses `--pc-focus` with 2 px offset.
- Motion is short and subtle; no essential information depends on animation. Hold-to-confirm
  also shows instruction text ("Press and hold for 1.4 seconds to confirm. Release early to
  cancel.").
- Status badges always include the status word, not only a colour or dot.

## 10. Do and do not

- Do use semantic tokens and existing UI primitives.
- Do show `Synthetic demo` for synthetic records and keep coordination-only disclaimers.
- Do ask for confirmation before any state change that affects matching, inventory,
  transfers or emergency requests.
- Do not show fake live counts, fake availability or placeholder success messages.
- Do not use red for non-critical UI or add new accent colours outside the token palette.
- Do not hardcode light-only colours; test light and dark modes.
