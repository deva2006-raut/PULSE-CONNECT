// Notification integration boundary for the PULSE CONNECT mobile app.
//
// Current backend state (Milestone I):
// - The `/notifications` API (list, unread count, read/unread, preferences,
//   delivery history) exists and the in-app notification screen uses it.
// - Authenticated realtime connections deliver in-app `notification.created`
//   events while the app is running; the socket pauses in the background.
// - Push delivery remains NOT_CONFIGURED: no device registration API and no
//   FCM/APNs credentials exist yet.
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
 * Provider contract for a future push milestone. The implementation must call the real
 * backend device-registration endpoint and must only report delivery from provider evidence.
 */
export interface PushProvider {
  registerDevice(input: PushRegistrationInput): Promise<{ registered: boolean }>
  unregisterDevice(): Promise<void>
  requestPermission(): Promise<'granted' | 'denied' | 'unavailable'>
}

const REQUIREMENTS = [
  'Device registration API bound to the authenticated user (for example POST /devices/push-token) using the existing PushDevice model.',
  'Push provider worker adapter for queued PUSH notifications, replacing the current PUSH_NOT_CONFIGURED failure state.',
  'FCM project credentials (google-services.json / server service account) and explicit owner approval before enabling push.',
  'A physical device or emulator test that proves real delivery before the app reports push as available.',
]

const CAPABILITY: PushCapability = {
  available: false,
  status: 'NOT_CONFIGURED',
  channel: 'in-app-only',
  reason: 'Push delivery is not configured. In-app notifications appear in the notification centre and update over the live connection while the app is open.',
  backendRequirements: REQUIREMENTS,
}

export function getPushCapability(): PushCapability {
  return CAPABILITY
}

/** No provider is registered yet. Keep this null so the UI shows an honest unavailable state. */
export const pushProvider: PushProvider | null = null

export function notificationSummary(): string {
  return 'In-app notifications are live through the API and realtime connection while the app is open. Device push delivery is not configured in this build and is not simulated.'
}
