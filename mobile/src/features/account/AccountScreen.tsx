import { useState } from 'react'
import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { API_BASE_URL } from '../../api/client'
import { useAuth, type Workspace } from '../../auth/AuthContext'
import { useTheme, type ThemeMode } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, SafetyNote, StatusBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { SelectChips } from '../../components/ui/SelectChips'
import { Divider, InfoRow, PageHeader, SectionHeader } from '../../components/ui/Screen'
import { WORKSPACE_META } from '../../navigation/tabs'
import { errorText, formatDate, initials, label } from '../../utils/format'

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

export default function AccountScreen() {
  const { user, workspace, workspaces, setWorkspace, signOut, reloadUser, hasPermission } = useAuth()
  const { theme, mode, resolvedMode, setMode } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  if (!user) return null

  const isAdmin = hasPermission('requests.read.any')

  async function refreshAccount() {
    setError('')
    setNotice('')
    const next = await reloadUser()
    if (next) {
      setNotice(`Account refreshed. Roles: ${next.roles.map(role => label(role).toLowerCase()).join(', ') || 'none'}.`)
    } else {
      setError('Could not refresh your account. Check your connection and try again.')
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
        subtitle="Manage your workspace, appearance and session. Role permissions come from the live API."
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
        <SectionHeader title="Connection & session" subtitle="The app talks to the live PULSE CONNECT API. Nothing is stored as fake live data." />
        <View style={{ marginTop: 8 }}>
          <InfoRow label="API base URL" value={API_BASE_URL} mono />
          <InfoRow label="Session" value="Refresh session rotates automatically" />
          <InfoRow label="App version" value="Phase 6 · mobile" />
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
    </View>
  )
}
