# PULSE CONNECT — Repository Audit (Phase 1)

Audit date: 2026-12-21
Repository: https://github.com/deva2006-raut/PULSE-CONNECT
Audited commit: `10474d9` (`main`), 3 commits, author Devanshu Raut
Branch for all work: `development`

Access notes:

- The repository is public. It was cloned read-only for this audit.
- No GitHub CLI (`gh`) or token is installed on this machine. Git Credential Manager
  provides push access for the repository owner account.
- Nothing was pushed to `main`. No destructive change was made.

---

## 1. Existing project structure

```
PULSE-CONNECT/
├── .env.example            VITE_LOCATION_API_URL only
├── .gitignore              ignores dist/ but dist/ is committed anyway
├── .oxlintrc.json
├── README.md
├── index.html              title is still "kdk-project"
├── package.json            name is "kdk-project", React 19 + Vite 8 + TS 6
├── package-lock.json
├── tsconfig*.json
├── vite.config.ts
├── public/
│   ├── favicon.svg
│   └── icons.svg
├── dist/                   committed build output (stale)
└── src/
    ├── App.tsx             ~53 KB, 85 lines, almost all in one line per component, `// @ts-nocheck`
    ├── App.css             ~42 KB, global CSS
    ├── index.css
    ├── main.tsx
    ├── indiaLocations.ts   state list + small demo district map (9 states)
    ├── languages.ts        23 Indian languages, script detection, one canned reply per language
    ├── locationSearch.ts   fuzzy search over 10 demo locations
    └── assets/             hero.png, unused react.svg, vite.svg
```

Verified locally:

- `npm ci` → OK
- `npm run build` (`tsc -b && vite build`) → OK
- `npm run lint` (oxlint) → 0 errors, 1 warning
- No tests exist.

## 2. Existing working features (UI only, all data is in-memory)

| Screen | What works today |
| --- | --- |
| Landing page | Hero, FAQ accordion, "How it works", demo-mode label, dark-mode switch, LinkedIn link |
| Auth screen (mock) | Login/register tabs with role select. **Any click "signs in". No credentials are checked.** |
| Overview | Stats cards, critical request card, mini map, request table, static chart, quick actions |
| Blood requests | Table of 3 seed requests, "Resolve/Reopen" toggles local status, search and filter are decorative |
| Receiver request | Form with blood group, units, priority, India location picker. Creates an in-memory request with a random ID |
| Donor network | 3 hardcoded donors, availability donut, recent responses; "Send alert"/"Notify" only show a toast |
| Tracked donors | Listens to a `raktsetu-donor-accepted` browser event (legacy name); ETA is static text |
| Donor profile | Form only. "Save" shows a toast. Nothing is stored |
| Hospitals & centres | Client-side search over 5 seeded centres, 10/25 km toggle, "Add hospital" adds to local state only |
| Pulse Assist | Language detection by script (Unicode ranges), one canned reply per language, no real AI |
| Admin console | Static numbers and toast buttons |
| Theme | Light/dark CSS classes |

The UI is polished and consistent. It is a good presentation layer to keep.

## 3. Incomplete features

- No backend, database, API, WebSocket, queue or worker of any kind.
- No user accounts, passwords, sessions, JWT, OTP, email or password reset.
- No hospital/blood-bank/donor verification workflow.
- No SOS workflow: no persistence, no matching, no push, no accept/decline, no escalation.
- No matching engine. Donor list is a fixed array of 3 names.
- No inventory, reservations, transfers, expiry or low-stock logic.
- No notifications (in-app list is 3 static rows).
- No AI assistant backend, no voice SOS, no prediction/analytics, no TrustGuard.
- No live map (CSS grids and decorative pins only; geolocation result is thrown away).
- Donor profile blood groups only offer O-, O+, A+, B+, AB+ (A-, B-, AB-, rare groups missing).
- Multilingual UI: only the assistant text has translations; the rest of the UI is English.
- No donation history, digital donor card, campaigns or rescue chain.

## 4. Fake / demo functionality (must be labelled and replaced)

| Item | Location | Status |
| --- | --- | --- |
| Requests `BR-1048`, `BR-1047`, `BR-1046` with patient names | `src/App.tsx` `seedRequests` | Hardcoded |
| 5 Nagpur hospitals/centres with distances and stock labels | `seedCentres` | Hardcoded |
| Donors Aarav Joshi, Meera Patil, Kabir Rao with distances and ETAs | `donorData` | Hardcoded |
| "Dr. S. Kulkarni", "8,492 users", "2,408 audit events", all stat cards | components | Hardcoded |
| Login/registration accepts anything | `AuthScreen` | Mock |
| Location creation ID `BR-${1050 + random}` | `ReceiverRequest` | Mock |
| Assistant replies | `languageReply` | Canned strings |
| Search demo locations (10 cities) and demo districts (9 states) | `indiaLocations.ts`, `locationSearch.ts` | Demo data |
| `VITE_LOCATION_API_URL` adapters | `indiaLocations.ts` | Not called by the UI |
| Notifications, alerts, "export activity", "verify queue" | toasts only | Mock |
| Demo mode toggle on landing | `demoMode` state | Has no effect on data |
| Legacy event name `raktsetu-donor-accepted` | `App.tsx` | Leftover from an earlier project name |

## 5. Bugs and technical debt

1. `// @ts-nocheck` disables all type checking in `App.tsx`. `tsc -b` passes only because of it. Real type errors can hide here.
2. `@ts-ignore` on the return statement of `App`.
3. oxlint warning: `showToast` is referenced inside `useEffect` before its declaration (`App.tsx:48`).
4. `useEffect` has an empty dependency array and captures `showToast`; the listener is added once, which is fragile.
5. `dist/` is committed even though `.gitignore` ignores it. Builds leave the working tree dirty.
6. Root `.gitignore` does not ignore `.env`. A developer who creates `.env` could commit secrets.
7. Package name `kdk-project` and `<title>kdk-project</title>` — should be Pulse Connect.
8. `src/App.tsx` is one 53 KB file with 22 components. It needs a modular split before real features are added.
9. `src/assets/react.svg` and `vite.svg` are unused template leftovers.
10. Donor profile form does not offer negative blood groups.
11. Header date "SATURDAY, 05 SEPTEMBER 2026" and greeting are hardcoded.
12. No error boundary, no loading states, no API layer.
13. `requests.length + 5` active count is fake arithmetic.
14. No accessibility audit; many icon-only buttons lack `aria-label`.
15. No tests, no CI, no Node version pin (`engines`), no formatter config.
16. `npm audit` reports issues in the existing dependency tree (see below).

## 6. Security findings (current state)

| Finding | Risk | Plan |
| --- | --- | --- |
| No authentication at all | Critical once data is real | Phase 3: JWT access + rotating refresh tokens, Argon2id hashes |
| `.env` not ignored | Secret leakage | Fixed in Phase 1 |
| No input validation (client forms only) | Invalid or hostile data | Zod schemas on every API input (Phase 2+) |
| No rate limiting or abuse protection | Spam SOS, enumeration | API rate limits + TrustGuard (Phase 4) |
| Exact geolocation ignored, but design shares location freely | Privacy | Store coarse area + approximate coordinates only; encrypted address (Phase 1 schema) |
| No audit trail | No accountability | `AuditLog` model + append-only writes (Phase 1 schema, Phase 3+ code) |
| Demo mode not separated from production | Wrong data shown as real | `APP_MODE=demo|production` guard in API, visible demo banner |
| Patient/donor data hardcoded in client bundle | Privacy optics | Replaced by API data; no real records in code |
| `npm audit` issues in web dependencies | Supply chain | Review and update after frontend modular split (Phase 3) |

## 7. What Phase 1 delivered

Kept the existing React app untouched (except `.env.example` and `.gitignore`).

Added:

- `server/` — Express 5 + TypeScript + Zod API scaffold with:
  - env validation, demo/production mode guard, CORS allow-list, Helmet headers
  - request IDs, global rate limit, structured JSON logging, safe error handler
  - `GET /api/v1/health` liveness endpoint
  - Vitest + Supertest tests
- `server/prisma/schema.prisma` — 32 models, 29 enums covering all modules, validated with Prisma 7.
- `docker-compose.yml` — local PostgreSQL 17 + Redis 7 with health checks.
- `.github/workflows/ci.yml` — web lint/build and API schema/typecheck/test jobs.
- `docs/` — audit, architecture, database, API, security, 9-phase roadmap and cost plan.
- `.gitignore` — `.env` files and generated Prisma client excluded.

## 8. Known limitations

- Docker was not started during Phase 1, so no database migration was applied yet. That is Phase 2.
- The web app still uses its in-memory demo data. It is not connected to the API until Phase 3.
- The generated Prisma client is not imported yet.
