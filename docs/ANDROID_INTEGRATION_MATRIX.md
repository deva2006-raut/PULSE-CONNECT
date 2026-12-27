# PULSE CONNECT — Android Integration Matrix

Date: 2026-12-23  
Branch: `development`  
Scope: Milestone C (Expo SDK 58 React Native app in `mobile/`). Every row maps a mobile screen to the real backend endpoints it calls. No endpoint is invented and no mock data layer is used.

## Verification legend

| Label | Meaning |
| --- | --- |
| **BUILD-VERIFIED** | Covered by `npm run typecheck`, `expo-doctor` (20/20 checks) and `npm run export:android` (Hermes bundle export). No Android emulator or device ran. |
| **LIVE-API-RUN** | Exercised against the running local API in this milestone. Not claimed for Milestone C screens because PostgreSQL was not running and Docker was not available in this environment. |
| **EMULATOR / DEVICE** | Not performed: no Android SDK, `adb`, emulator or connected device exists on this machine. |
| **BLOCKED** | Needs missing backend, credential, hardware or later-milestone work. |

All Milestone C screens are **BUILD-VERIFIED** only. No screen in this milestone is claimed as emulator-tested or device-tested.

## Screen matrix

| Screen | Role | Backend API | Integration Status | Verification | Remaining Gap |
| --- | --- | --- | --- | --- | --- |
| Welcome / entry (`app/index.tsx`, `features/home/HomeScreen.tsx`) | All authenticated, or redirect to sign-in | `GET /auth/me` (session restore via `AuthContext`), `POST /auth/refresh` on expiry | IMPLEMENTED — role-based redirect to the first eligible workspace; loading overlay; redirect when signed out | BUILD-VERIFIED | No emulator/device run |
| Sign in (`app/login.tsx`) | Public | `POST /auth/login`; `POST /auth/refresh` (session restore); `POST /auth/register` | IMPLEMENTED — identifier prefill from route params, validated login/register forms, `ACCOUNT_UNVERIFIED` routes to `/pending`, registration routes to `/pending`, dismissible "Session ended" warning after expiry, no password logging | BUILD-VERIFIED | No emulator/device run; OTP and password reset do not exist in API |
| Pending verification (`app/pending.tsx`) | Public / new account | No direct call; reached after `POST /auth/register` or `POST /auth/login` returning 403 `ACCOUNT_UNVERIFIED` | IMPLEMENTED — shows identifier, role, account status, next steps and "Back to sign in" with identifier prefill; no simulated approval or fake verification | BUILD-VERIFIED | Real OTP/email verification is PLANNED (Milestone F/Phase 7) |
| Home — patient (`features/home/PatientHome.tsx`) | `PATIENT` (and any role with `requests.create`) | `GET /requests?limit=25` | IMPLEMENTED — permission-aware SOS entry, active requests, stale-data warning marked out of date, retry | BUILD-VERIFIED | No emulator/device run |
| Home — donor (`features/home/DonorHome.tsx`) | `DONOR` | `GET /donors/me`, `GET /donors/me/card`, `PATCH /donors/me/availability`; embeds matches panel (`GET /matches`) | IMPLEMENTED — availability switch with confirmation and consent errors, incoming invitations, stale-data warning, retry | BUILD-VERIFIED | No emulator/device run; `POST /donors/blackout` does not exist |
| Home — hospital (`features/home/HospitalHome.tsx`) | `HOSPITAL_STAFF`, `HOSPITAL_ADMIN` | `GET /hospitals/mine`, `GET /hospitals/:id/dashboard` | IMPLEMENTED — dashboard counts, shortcuts to Requests, Transfers, Facility, Discover; stale-data warning | BUILD-VERIFIED | No emulator/device run; unverified facilities show honest pending state |
| Home — blood bank (`features/home/BloodBankHome.tsx`) | `BLOOD_BANK_STAFF`, `BLOOD_BANK_ADMIN` | `GET /blood-banks/mine`, `GET /blood-banks/:id/dashboard` | IMPLEMENTED — stock/alert/transfer counts, shortcuts to Inventory, Transfers, Facility, Requests; stale-data warning | BUILD-VERIFIED | No emulator/device run |
| Home — admin (`features/home/AdminHome.tsx`) | `ADMIN` | `GET /admin/hospitals?verificationStatus=PENDING&limit=25`, `GET /admin/blood-banks?verificationStatus=PENDING&limit=25`, `GET /requests?limit=10` | IMPLEMENTED — pending verification counts, recent requests, cards for Verify, Users, TrustGuard (shown with `flags.review`), Requests, Account; stale-data warning | BUILD-VERIFIED | Command Center and reports are later milestones; no emulator/device run |
| SOS wizard (`features/sos/SosScreen.tsx`, `app/app/sos.tsx`) | Roles with `requests.create` (`PATIENT`, `ADMIN`, donor if permitted by API) | `GET /hospitals?limit=50`, `POST /requests` (with `Idempotency-Key`) | IMPLEMENTED — 3-step validated flow, hospital selection, hold-to-confirm emergency button, `netinfo` online-only guard, duplicate warning from server, honest "no availability guarantee" text, results link to request detail | BUILD-VERIFIED | Emergency write is not queued or replayed automatically; no emulator/device run; timeout worker is Milestone F |
| Requests list (`features/requests/RequestsScreen.tsx`, `app/app/requests.tsx`) | Patient/donor/bank users with `requests.read`; hospital staff with hospital scope | `GET /requests?limit=25`; hospital: `GET /hospitals/mine` then `GET /hospitals/:id/requests?limit=25[&status=]` | IMPLEMENTED — filters, pull-to-refresh, empty/error/offline states, stale-data warning, permission-denied state | BUILD-VERIFIED | No cursor pagination UI; no emulator/device run |
| Request detail (`features/requests/RequestDetailScreen.tsx`, `app/app/request/[id].tsx`) | Requester, hospital staff, admin; donor sees masked candidates via API rules | `GET /requests/:id`; actions `POST /requests/:id/verify`, `/matching`, `/escalate`, `/confirm`, `/fulfill`, `/cancel`, `/expire` (permission-gated) | IMPLEMENTED — timeline, masked candidate list, confirmations for destructive actions, honest status after refresh, stale-data warning marked out of date | BUILD-VERIFIED | Manual refresh only (no realtime, Milestone F); no emulator/device run |
| Donor invitations (`features/donor/MatchesPanel.tsx`) | `DONOR` | `GET /matches`; `POST /matches/:id/accept`; `POST /matches/:id/decline` | IMPLEMENTED — accept/decline with confirmation/reason sheet, consent/permission errors shown, stale-data warning | BUILD-VERIFIED | No timeout-driven backup activation (lazy on API); realtime in F; no emulator/device run |
| Digital donor card and history (`features/donor/DonorCardScreen.tsx`, `app/app/card.tsx`) | `DONOR` (`donors.manage.self`) | `GET /donors/me/card`, `GET /donors/me/donations?limit=25` | IMPLEMENTED — card, eligibility text, donation history, synthetic labels, stale-data warning | BUILD-VERIFIED | No emulator/device run |
| Donor privacy and consents (`features/donor/PrivacyScreen.tsx`, `app/app/privacy.tsx`) | `DONOR` (`donors.manage.self`) | `GET /donors/me/consents`, `GET /donors/me`, `POST /donors/me/consents` | IMPLEMENTED — grant/revoke with confirmation, server errors, effective availability shown, stale-data warning | BUILD-VERIFIED | No emulator/device run |
| Discover hospitals and network (`features/discover/DiscoverScreen.tsx`, `app/app/discover.tsx`) | Verified roles with directory/network read permission | `GET /hospitals?limit=50`; `GET /network/availability?kind=BLOOD_BANK&limit=50` (permission-gated) | IMPLEMENTED — verified hospital list, aggregate blood-bank availability, permission-aware visibility, stale-data warnings | BUILD-VERIFIED | No public blood-bank directory endpoint; no emulator/device run |
| Blood bank inventory (`features/inventory/InventoryScreen.tsx`, `app/app/inventory.tsx`) | `BLOOD_BANK_ADMIN`, `BLOOD_BANK_STAFF` with inventory permissions | `GET /blood-banks/mine`; `GET /blood-banks/:bankId/inventory?limit=100`; `.../inventory/alerts?withinDays=3`; `.../inventory/reservations?status=ACTIVE&limit=25`; `GET /blood-banks/:id/dashboard`; unit actions `POST /blood-banks/:bankId/inventory/units/:unitId/{screening,quarantine,discard,adjust,reserve}` and `POST .../reservations/:id/{release,fulfill}` | IMPLEMENTED — component rows, filters, alerts, reservations, confirmation sheets, permission and offline errors, stale-data warning | BUILD-VERIFIED | Stock records are not clinical advice; no emulator/device run; background expiry job in F |
| Transfers (`features/transfers/TransfersScreen.tsx`, `app/app/transfers.tsx`) | Hospital and blood-bank staff with transfer permissions | `GET /transfers?limit=50`, `GET /blood-banks/mine`, `GET /hospitals/mine`, `POST /transfers`; actions `POST /transfers/:id/{approve,reject,dispatch,receive,cancel}`; history `GET /transfers/:id/history` | IMPLEMENTED — incoming/outgoing lists, create request sheet, action confirmations, history sheet, stale-data warning | BUILD-VERIFIED | No recommendations (Resource Router, Milestone I); no realtime; no emulator/device run |
| Admin facility verification (`features/admin/VerifyScreen.tsx`, `app/app/verify.tsx`) | `ADMIN` (`verifications.review`) | `GET /admin/hospitals?verificationStatus=...&limit=25`, `GET /admin/blood-banks?verificationStatus=...&limit=25`; `POST /admin/hospitals/:id/verification`, `POST /admin/blood-banks/:id/verification` | IMPLEMENTED — queue filters, approve/reject with mandatory reject reason, confirmation, audit note, stale-data warning | BUILD-VERIFIED | No document upload/OCR (Milestone I); no emulator/device run |
| Admin user management (`features/admin/UsersScreen.tsx`, `app/app/users.tsx`) | `ADMIN` (`users.manage`) | `GET /admin/users?limit=25&cursor=...`; `PATCH /admin/users/:id/status` (`ACTIVE`, `SUSPENDED`, `DEACTIVATED`); `PATCH /admin/users/:id/roles` | IMPLEMENTED (Milestone C) — permission-gated screen, client search and status filter, load-more cursor paging, action confirmations, 7-role multi-select editor, validation, self-account read-only, server errors and stale-data warning | BUILD-VERIFIED | Audit log read API not implemented; no emulator/device run |
| Admin TrustGuard review (`features/admin/TrustGuardScreen.tsx`, `app/app/trustguard.tsx`) | `ADMIN` (`flags.review`) | `GET /admin/trust-guard/overview`, `GET /admin/trust-guard/flags`, `GET /admin/trust-guard/flags/:id`, `POST /admin/trust-guard/scan`, `POST /admin/trust-guard/flags/:id/review` | IMPLEMENTED (Milestone F) — advisory summary cards, scan confirmation sheet, queue status chips, flag cards, safe detail/evidence/history, valid-transition decision chips, notes-required prompt sheet, false-positive/reopen; never bans/rejects/changes inventory; non-reviewer sees permission boundary | BUILD-VERIFIED (typecheck + Android export); API/HTTP logic covered by 20 DB-free tests with synthetic data | **Not run on device/emulator**; queue shows newest 25 in selected status; live PostgreSQL runtime blocked; browser/device verification pending |
| Facility profile and staff (`features/facility/FacilityScreen.tsx`, `app/app/facility.tsx`) | `HOSPITAL_ADMIN`/`HOSPITAL_STAFF` with `hospital_staff.manage`; `BLOOD_BANK_ADMIN`/`BLOOD_BANK_STAFF` with `bloodbank_staff.manage` | `GET/PATCH /hospitals/:id` or `/blood-banks/:id`; `GET/POST /hospitals/:id/staff` or `/blood-banks/:id/staff`; `PATCH /.../:id/staff/:staffId` | IMPLEMENTED (Milestone C) — own facility list, read-only registration details, validated profile edit with confirmation, staff list/link/deactivate/reactivate, self-link prevented, permission-denied and empty states, stale-data warnings | BUILD-VERIFIED | Linking needs the target account ID (no user search in this screen); no emulator/device run |
| Account, profile and sessions (`features/account/AccountScreen.tsx`, `app/app/account.tsx`) | All authenticated roles | `GET /auth/me` (context reload), `PATCH /users/me` (`fullName`, 2–120 chars), `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `DELETE /auth/sessions`, `POST /auth/logout` | IMPLEMENTED (Milestone C) — display-name edit with validation, Account ID, active sessions with revoke-one and sign-out-all confirmations, session-expired redirect, workspace switch, appearance (light/dark/system), honest notification status, app version, API base URL | BUILD-VERIFIED | No email/phone/password change endpoints exist; no emulator/device run |
| Notifications boundary (`notifications/notificationBoundary.ts`, notification card in Account) | All roles | None. No notification or push-device endpoint exists in the API | BOUNDARY ONLY / BLOCKED — `available: false`, status `NOT_CONFIGURED`, explicit reason shown; no push library, no simulated delivery, no tokens | BUILD-VERIFIED (module compiled and bundled); UI not run against a device | Needs Milestone F backend (see below), FCM/Expo credentials, device test and user approval |

## Network and security behaviour (all screens)

- **Central client** (`api/client.ts`): 15-minute bearer access token kept in memory only; rotating refresh cookie stored in `expo-secure-store` on native builds (`HttpOnly` cookie on web); 20-second request timeout with `TIMEOUT` error; single-flight refresh (`refreshInFlight`) so concurrent 401s do not send duplicate refresh requests; refresh distinguishes `refreshed`, `invalid` (revoke/expire -> one session-expired event -> sign-in warning) and `network` (keeps session and shows retryable error); logout request has an 8-second timeout.
- **Offline behaviour**: `@react-native-community/netinfo` banner; `onlineOnly` wrapper blocks new SOS creation while offline; emergency writes are never queued or replayed automatically; screens keep earlier loaded data visible only with a warning that it may be out of date, plus a retry action.
- **Secure storage**: tokens are never written to AsyncStorage; AsyncStorage stores only the theme choice and last workspace. No `console.log` of tokens or passwords in mobile source.
- **Android config**: `allowBackup: false`; Expo SDK 58 splash configured through the `expo-splash-screen` plugin; `android.edgeToEdgeEnabled` removed because it is not valid in the SDK 58 schema.
- **Error states**: typed `ApiError` codes (`TIMEOUT`, `NETWORK`, `ACCOUNT_UNVERIFIED`, permission and validation errors) are mapped to clear messages; stale-data banners add "may be out of date".

## Notification backend requirements (Milestone F, not implemented now)

The mobile app shows notifications as not configured because these backend pieces do not exist yet:

1. `PushDevice` registration endpoints (register/update token, platform, device ID, revoke on logout) with ownership checks and audit.
2. Notification read APIs: list own notifications, unread count, mark read/unread (permission/ownership scoped).
3. Outbox sender/retry worker for the existing `Notification` rows and provider adapter for FCM or Expo Push.
4. Device token storage and credential management (`FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` already exist as empty env placeholders).
5. Mobile push library and `expo-notifications` permission flow, plus deep link routing for request, match and transfer events.
6. Test device and explicit user approval before any real message is sent.

## Checks recorded for Milestone C

| Check | Result |
| --- | --- |
| `mobile npm run typecheck` | PASS |
| `npx expo-doctor` | PASS — 20/20 checks |
| `mobile npm run export:android` | PASS — Android Hermes bundle exported to `mobile/dist` |
| `mobile npm run export:web` | PASS (see completion report) |
| Mobile lint (`oxlint mobile/src`) | PASS — 0 errors, existing warnings remain |
| Web `npm run build` / `npm run lint` | PASS |
| Server `npm run typecheck` / `npm run build` | PASS |
| Server `npm test` | NOT RUN — local PostgreSQL on port 5432 was down and Docker was unavailable; no server code changed in Milestone C. API tests last passed (117 tests) at the Milestone B baseline `162da9c`. |
| Android emulator/device run | NOT RUN — no Android SDK/adb/emulator/device on this machine |
| Push delivery | NOT ENABLED — blocked on Milestone F backend and credentials |

## Milestone I — Real-time and notifications

- `RealtimeProvider` (`mobile/src/realtime/RealtimeContext.tsx`): ticket → WebSocket, heartbeat, bounded backoff reconnect with a new ticket, `AppState` background pause and foreground resume/refresh, `NetInfo` offline handling, stale detection; no background push claim.
- `app/_layout.tsx`: connection pill, stale warning banner, notification bell with unread badge → `/app/notifications`.
- `app/notifications.tsx`: in-app notification centre (All/Unread filter, unread count, mark read/unread, mark all read, delivery history, preference toggles, pull-to-refresh, explicit `NOT_CONFIGURED` push note).
- Live SOS refresh on realtime revision: `RequestsScreen.tsx` (personal/hospital lists), `RequestDetailScreen.tsx`, `MatchesPanel.tsx` (donor invitations).
- `notificationBoundary.ts` updated: in-app notifications live via API + realtime while open; push delivery remains `NOT_CONFIGURED`.
- Verified: mobile typecheck, Expo Doctor (20/20) and Android export pass. Device/emulator runtime not available.
