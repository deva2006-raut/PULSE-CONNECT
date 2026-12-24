import { useState } from 'react'
import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { API_BASE_URL, apiFetch } from '../../api/client'
import type { AuthSession, UserPublic } from '../../api/types'
import { useAuth, type Workspace } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme, type ThemeMode } from '../../theme/ThemeProvider'
import { getPushCapability } from '../../notifications/notificationBoundary'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { Field } from '../../components/ui/Field'
import { SelectChips } from '../../components/ui/SelectChips'
import { Divider, InfoRow, PageHeader, SectionHeader } from '../../components/ui/Screen'
import { WORKSPACE_META } from '../../navigation/tabs'
import { errorText, formatDate, formatDateTime, initials, label } from '../../utils/format'

const THEME_OPTIONS = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
  { label: 'Match device', value: 'system' },
]
const WORKSPACE_ICONS: Record<Workspace, keyof typeof Ionicons.glyphMap> = {
  patient: 'person-outline',
  donor: 'heart-outline',
  hospital: 'business-outline',
  blood_bank: 'water-outline',
  admin: 'shield-checkmark-outline',
}

function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return 'Device not recorded'
  const lower = userAgent.toLowerCase()
  if (lower.includes('android')) return 'Android device'
  if (lower.includes('iphone') || lower.includes('ipad')) return 'iOS device'
  if (lower.includes('expo') || lower.includes('okhttp')) return 'Mobile app'
  if (lower.includes('windows')) return 'Windows browser'
  if (lower.includes('mac os') || lower.includes('macintosh')) return 'Mac browser'
  if (lower.includes('linux')) return 'Linux browser'
  return 'Signed-in client'
}

export default function AccountScreen() {
  const { user, workspace, workspaces, setWorkspace, signOut, reloadUser, hasPermission } = useAuth()
  const { theme, mode, resolvedMode, setMode } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [revokeTarget, setRevokeTarget] = useState<AuthSession | null>(null)
  const [revokeAllOpen, setRevokeAllOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [savingName, setSavingName] = useState(false)
  const [fullName, setFullName] = useState(user?.fullName ?? '')
  const [nameError, setNameError] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const sessionsApi = useApi(() => apiFetch<{ items: AuthSession[] }>('/auth/sessions'), [])
  const push = getPushCapability()

  if (!user) return null

  const isAdmin = hasPermission('requests.read.any')
  const sessions = sessionsApi.data?.items ?? []
  const trimmedName = fullName.trim()
  const nameChanged = trimmedName !== user.fullName

  async function refreshAccount() {
    setError('')
    setNotice('')
    const next = await reloadUser()
    if (next) {
      setFullName(next.fullName)
      setNotice(`Account refreshed. Roles: ${next.roles.map(role => label(role).toLowerCase()).join(', ') || 'none'}.`)
    } else {
      setError('Could not refresh your account. Check your connection and try again.')
    }
  }

  async function saveName() {
    setNameError('')
    setError('')
    setNotice('')
    if (trimmedName.length < 2) {
      setNameError('Enter a full name with at least 2 characters.')
      return
    }
    if (trimmedName.length > 120) {
      setNameError('Use 120 characters or fewer.')
      return
    }
    if (!nameChanged) {
      setNameError('Change the name before saving.')
      return
    }
    setSavingName(true)
    try {
      await apiFetch<{ user: UserPublic }>('/users/me', { method: 'PATCH', body: { fullName: trimmedName } })
      const next = await reloadUser()
      if (next) setFullName(next.fullName)
      setNotice('Display name updated. The change is recorded in the audit log.')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSavingName(false)
    }
  }

  async function revokeSession(session: AuthSession) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiFetch(`/auth/sessions/${session.id}`, { method: 'DELETE' })
      setRevokeTarget(null)
      setNotice('Session revoked. That device can no longer refresh its sign-in. If it was this device, you will sign in again after the short access token expires.')
      await sessionsApi.refresh()
    } catch (err) {
      setError(errorText(err))
      setRevokeTarget(null)
    } finally {
      setBusy(false)
    }
  }

  async function revokeAllSessions() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiFetch('/auth/sessions', { method: 'DELETE' })
      setRevokeAllOpen(false)
      await signOut()
      router.replace('/login' as never)
    } catch (err) {
      setError(errorText(err))
      setRevokeAllOpen(false)
    } finally {
      setBusy(false)
    }
  }

  async function doSignOut() {
    setBusy(true)
    setError('')
    try {
      await signOut()
      setSignOutOpen(false)
      router.replace('/login' as never)
    } catch (err) {
      setError(errorText(err))
      setSignOutOpen(false)
    } finally {
      setBusy(false)
    }
  }

  function switchWorkspace(next: string) {
    setWorkspace(next as Workspace)
    router.replace('/app' as never)
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Account"
        title="Profile & settings"
        subtitle="Manage your profile, active sessions, workspace, appearance and session. Role permissions come from the live API."
      />

      {notice ? (
        <Banner tone="success" title="Account updated">
          {notice}
        </Banner>
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}

      {user.status !== 'ACTIVE' ? (
        <Banner tone="warning" title={`Account status: ${label(user.status).toLowerCase()}`}>
          Some actions stay limited until a Super Admin activates your account. Contact your organisation administrator if you need access.
        </Banner>
      ) : null}

      <Card padding={16}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 13 }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 28,
              backgroundColor: c.primarySoft,
              borderWidth: 1,
              borderColor: c.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <AppText variant="section" color="primary">
              {initials(user.fullName)}
            </AppText>
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <AppText variant="title">{user.fullName}</AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <StatusBadge status={user.status} />
              {workspaces.map(item => (
                <StatusBadge key={item} status="ACTIVE" labelText={WORKSPACE_META[item].shortLabel} />
              ))}
            </View>
          </View>
        </View>
        <Divider />
        <View style={{ marginTop: 8 }}>
          <InfoRow label="Account ID" value={user.id} mono />
          <InfoRow label="Email" value={user.email ?? 'Not added'} />
          <InfoRow label="Phone" value={user.phone ?? 'Not added'} />
          <InfoRow label="Roles" value={user.roles.map(role => label(role).toLowerCase()).join(', ') || 'None'} />
          <InfoRow label="Member since" value={formatDate(user.createdAt)} />
          <InfoRow label="Permissions" value={isAdmin ? `Admin access · ${user.permissions.length} permission(s)` : `${user.permissions.length} active permission(s)`} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 10 }}>
          <Button label="Refresh account" icon="refresh" variant="secondary" size="sm" onPress={() => void refreshAccount()} />
        </View>
      </Card>

      <Card padding={16}>
        <SectionHeader
          title="Display name"
          subtitle="Update the name shown to coordinators. Email and phone changes are not available in the app yet."
        />
        <View style={{ gap: 10, marginTop: 12 }}>
          <Field
            label="Full name"
            value={fullName}
            onChangeText={value => {
              setFullName(value)
              if (nameError) setNameError('')
            }}
            placeholder="Your full name"
            autoComplete="name"
            maxLength={120}
            error={nameError}
            helper="Use 2 to 120 characters. This is written through PATCH /users/me."
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
            <Button
              label={savingName ? 'Saving...' : 'Save name'}
              icon="save-outline"
              loading={savingName}
              disabled={!nameChanged || savingName}
              onPress={() => void saveName()}
            />
            {nameChanged ? (
              <Button
                label="Reset"
                variant="secondary"
                disabled={savingName}
                onPress={() => {
                  setFullName(user.fullName)
                  setNameError('')
                }}
              />
            ) : null}
          </View>
        </View>
      </Card>

      {workspaces.length > 1 ? (
        <Card padding={16}>
          <SectionHeader
            title="Workspace"
            subtitle="Your account holds more than one role. Switch the workspace to see the tools for that role. Role permissions do not change."
          />
          <View style={{ gap: 9, marginTop: 12 }}>
            {workspaces.map(item => {
              const meta = WORKSPACE_META[item]
              const active = item === workspace
              return (
                <Card
                  key={item}
                  variant={active ? 'primarySoft' : 'surface'}
                  shadow="none"
                  padding={12}
                  onPress={() => {
                    if (!active) switchWorkspace(item)
                  }}
                  accessibilityLabel={`Switch to ${meta.label} workspace${active ? ', current' : ''}`}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                    <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: active ? c.surface : c.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name={WORKSPACE_ICONS[item]} size={18} color={active ? c.primary : c.textSecondary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <AppText variant="bodyStrong" color={active ? 'primary' : 'text'}>
                        {meta.label}
                      </AppText>
                      <AppText variant="caption" color="secondary" style={{ marginTop: 2, lineHeight: 16 }}>
                        {meta.description}
                      </AppText>
                    </View>
                    {active ? <StatusBadge status="VERIFIED" labelText="Current" /> : <Ionicons name="chevron-forward" size={16} color={c.textMuted} />}
                  </View>
                </Card>
              )
            })}
          </View>
        </Card>
      ) : (
        <Card padding={16}>
          <SectionHeader title="Workspace" subtitle="Your current workspace for this account." />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, marginTop: 10 }}>
            <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={WORKSPACE_ICONS[workspace ?? 'patient']} size={18} color={c.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{workspace ? WORKSPACE_META[workspace].label : 'No workspace'}</AppText>
              <AppText variant="caption" color="secondary" style={{ marginTop: 2 }}>
                {workspace ? WORKSPACE_META[workspace].description : 'Ask a Super Admin to assign a role to this account.'}
              </AppText>
            </View>
          </View>
        </Card>
      )}

      <Card padding={16}>
        <SectionHeader
          title="Active sessions"
          subtitle="Signed-in devices with a valid refresh session. Revoke a session you do not recognise. Access tokens are short-lived and are never stored on this device."
          actionLabel="Refresh"
          onAction={() => void sessionsApi.refresh()}
        />
        <View style={{ gap: 10, marginTop: 12 }}>
          {sessionsApi.loading && !sessionsApi.data ? <LoadingState labelText="Loading active sessions..." /> : null}
          {sessionsApi.error && !sessionsApi.data ? <ErrorState message={errorText(sessionsApi.error)} onRetry={sessionsApi.reload} /> : null}
          {sessionsApi.error && sessionsApi.data ? (
            <Banner tone="warning" title="Could not refresh sessions" onRetry={() => void sessionsApi.refresh()}>
              Showing earlier loaded sessions, which may be out of date. {errorText(sessionsApi.error)}
            </Banner>
          ) : null}
          {sessionsApi.data && sessions.length === 0 ? (
            <EmptyState
              icon="phone-portrait-outline"
              title="No active sessions"
              message="No refresh session is listed for this account. Sign in again if the app asks for credentials."
            />
          ) : null}
          {sessions.map(session => (
            <View
              key={session.id}
              style={{ borderWidth: 1, borderColor: c.border, borderRadius: theme.radius.md, padding: 12, gap: 8, backgroundColor: c.surface }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="phone-portrait-outline" size={17} color={c.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyStrong">{deviceLabel(session.userAgent)}</AppText>
                  <AppText variant="caption" color="muted" numberOfLines={2}>
                    Signed in {formatDateTime(session.createdAt)} · Expires {formatDate(session.expiresAt)}
                  </AppText>
                </View>
                <Button
                  label="Revoke"
                  size="sm"
                  variant="dangerOutline"
                  disabled={busy}
                  onPress={() => {
                    setError('')
                    setNotice('')
                    setRevokeTarget(session)
                  }}
                />
              </View>
              <AppText variant="caption" color="muted" numberOfLines={2}>
                {session.userAgent ?? 'Client details were not recorded by the server.'}
              </AppText>
              <AppText variant="caption" color="muted" selectable>
                Session {session.id.slice(0, 8)}…
              </AppText>
            </View>
          ))}
          {sessions.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 2 }}>
              <Button
                label="Sign out all sessions"
                icon="log-out-outline"
                variant="dangerOutline"
                size="sm"
                disabled={busy}
                onPress={() => {
                  setError('')
                  setNotice('')
                  setRevokeAllOpen(true)
                }}
              />
            </View>
          ) : null}
        </View>
      </Card>

      <Card padding={16}>
        <SectionHeader title="Appearance" subtitle="Light and dark modes use the same shared design tokens as the PULSE CONNECT web app." />
        <SelectChips
          containerStyle={{ marginTop: 12 }}
          options={THEME_OPTIONS}
          value={mode}
          onChange={value => setMode(value as ThemeMode)}
          helper={`Current appearance: ${resolvedMode === 'dark' ? 'Dark' : 'Light'}${mode === 'system' ? ' (from device setting)' : ''}.`}
        />
      </Card>

      <Card padding={16}>
        <SectionHeader title="Notifications" subtitle="Current notification delivery status for this build." />
        <View style={{ gap: 9, marginTop: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <AppText variant="small" color="secondary">
              Device push notifications
            </AppText>
            <StatusBadge status="PENDING" labelText="Not enabled yet" />
          </View>
          <AppText variant="caption" color="secondary" style={{ lineHeight: 17 }}>
            {push.reason}
          </AppText>
          <AppText variant="caption" color="muted" style={{ lineHeight: 17 }}>
            In-app invitations are live through the API. Emergency requests refresh from the server when you open the app. This build does not register a push token and does not claim that a notification was delivered.
          </AppText>
        </View>
      </Card>

      <Card padding={16}>
        <SectionHeader title="Connection & session" subtitle="The app talks to the live PULSE CONNECT API. Nothing is stored as fake live data." />
        <View style={{ marginTop: 8 }}>
          <InfoRow label="API base URL" value={API_BASE_URL} mono />
          <InfoRow label="Access token" value="Kept in memory only" />
          <InfoRow label="Refresh session" value="Rotates automatically in secure device storage" />
          <InfoRow label="App version" value="1.0.0 · Milestone C" />
        </View>
        <AppText variant="caption" color="muted" style={{ marginTop: 8, lineHeight: 16 }}>
          Android emulator builds use 10.0.2.2 by default to reach a local API. Set EXPO_PUBLIC_API_BASE_URL to use a different server or a hosted API.
        </AppText>
      </Card>

      <Card padding={16}>
        <SectionHeader title="Safety & about" subtitle="How PULSE CONNECT handles emergency coordination." />
        <View style={{ gap: 10, marginTop: 12 }}>
          {[
            { icon: 'shield-checkmark-outline' as const, text: 'PULSE CONNECT coordinates blood requests. It does not diagnose, confirm compatibility or guarantee blood availability.' },
            { icon: 'lock-closed-outline' as const, text: 'Donors see coarse distance bands only. Requesters never see donor identities or exact addresses.' },
            { icon: 'flask-outline' as const, text: 'Records marked [DEMO], DEMO- or SYNTH- are synthetic demo data and stay labelled throughout the app.' },
            { icon: 'call-outline' as const, text: 'In immediate danger, contact the nearest hospital directly. Do not wait for an app response.' },
          ].map(item => (
            <View key={item.text} style={{ flexDirection: 'row', gap: 9, alignItems: 'flex-start' }}>
              <Ionicons name={item.icon} size={17} color={c.primary} style={{ marginTop: 1 }} />
              <AppText variant="small" color="secondary" style={{ flex: 1, lineHeight: 18 }}>
                {item.text}
              </AppText>
            </View>
          ))}
        </View>
      </Card>

      <Card padding={16}>
        <SectionHeader title="Sign out" subtitle="End the session on this device. The server refresh session is revoked." />
        <View style={{ flexDirection: 'row', marginTop: 10 }}>
          <Button
            label="Sign out"
            icon="log-out-outline"
            variant="dangerOutline"
            onPress={() => {
              setError('')
              setNotice('')
              setSignOutOpen(true)
            }}
          />
        </View>
      </Card>

      <SafetyNote>
        PULSE CONNECT accounts are personal. Do not share your password. Sign out on shared devices. Report unexpected account activity to your Super Admin.
      </SafetyNote>

      <ConfirmSheet
        visible={signOutOpen}
        title="Sign out of PULSE CONNECT?"
        message="You will need to sign in again to see live requests, inventory and transfers. Theme and workspace preferences stay on this device."
        confirmLabel="Sign out"
        tone="danger"
        loading={busy}
        onCancel={() => setSignOutOpen(false)}
        onConfirm={() => void doSignOut()}
      >
        <Card variant="muted" shadow="none" padding={12}>
          <AppText variant="small" color="secondary">
            Signed in as {user.fullName}
            {user.email ? ` · ${user.email}` : user.phone ? ` · ${user.phone}` : ''}
          </AppText>
        </Card>
      </ConfirmSheet>

      <ConfirmSheet
        visible={revokeTarget !== null}
        title="Revoke this session?"
        message="That signed-in device loses its refresh session and must sign in again. If you revoke this device, sign-in is required again after the short access token expires."
        confirmLabel="Revoke session"
        tone="danger"
        loading={busy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (revokeTarget) void revokeSession(revokeTarget)
        }}
      >
        {revokeTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">{deviceLabel(revokeTarget.userAgent)}</AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              Signed in {formatDateTime(revokeTarget.createdAt)} · Expires {formatDate(revokeTarget.expiresAt)}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <ConfirmSheet
        visible={revokeAllOpen}
        title="Sign out of every session?"
        message="All active refresh sessions for this account are revoked, including this device. You will return to the sign-in screen now."
        confirmLabel="Sign out everywhere"
        tone="danger"
        loading={busy}
        onCancel={() => setRevokeAllOpen(false)}
        onConfirm={() => void revokeAllSessions()}
      >
        <Card variant="muted" shadow="none" padding={12}>
          <AppText variant="small" color="secondary">
            {sessions.length} active session(s) will be revoked. Other devices must sign in again with their password.
          </AppText>
        </Card>
      </ConfirmSheet>
    </View>
  )
}
