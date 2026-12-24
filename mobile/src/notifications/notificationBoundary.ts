// Notification integration boundary for the PULSE CONNECT mobile app.
//
// Current backend state (Milestone C audit):
// - `Notification` and `PushDevice` tables exist, and some workflows write
//   Notification rows with status QUEUED. No worker or delivery provider sends them.
// - No `/notifications` read API, no device registration API and no FCM/APNs
//   credentials exist yet. Push delivery is a Milestone F dependency.
//
// This module is the single place where a future push provider plugs in. It never
// simulates a received push notification and never reports delivery as working.

export interface PushCapability {
  available: boolean
  status: 'NOT_CONFIGURED'
  channel: 'in-app-only'
  reason: string
  backendRequirements: string[]
}

export interface PushRegistrationInput {
  token: string
  platform: 'android' | 'ios'
  deviceName?: string
}

/**
 * Provider contract for Milestone F. The implementation must call the real backend
 * device-registration endpoint and must only report delivery from provider evidence.
 */
export interface PushProvider {
  registerDevice(input: PushRegistrationInput): Promise<{ registered: boolean }>
  unregisterDevice(): Promise<void>
  requestPermission(): Promise<'granted' | 'denied' | 'unavailable'>
}

const REQUIREMENTS = [
  'Device registration API bound to the authenticated user (for example POST /devices/push-token) using the existing PushDevice model.',
  'Notification read/update APIs (list, mark read) so the app can show a real in-app inbox.',
  'Milestone F worker and provider adapter to send queued notifications.',
  'FCM project credentials (google-services.json / server service account) and explicit owner approval before enabling push.',
]

const CAPABILITY: PushCapability = {
  available: false,
  status: 'NOT_CONFIGURED',
  channel: 'in-app-only',
  reason: 'Push notifications are not enabled yet. Emergency invitations appear in the app when you open Emergency requests.',
  backendRequirements: REQUIREMENTS,
}

export function getPushCapability(): PushCapability {
  return CAPABILITY
}

/** No provider is registered yet. Keep this null so the UI shows an honest unavailable state. */
export const pushProvider: PushProvider | null = null

export function notificationSummary(): string {
  return 'In-app emergency invitations are live through the API. Device push delivery is not configured in this build.'
}
