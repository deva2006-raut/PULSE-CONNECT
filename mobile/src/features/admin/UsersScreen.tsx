import { useCallback, useEffect, useMemo, useState } from 'react'
import { Platform, Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { UserPublic } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { Field } from '../../components/ui/Field'
import { SelectChips } from '../../components/ui/SelectChips'
import { Sheet } from '../../components/ui/Sheet'
import { PageHeader } from '../../components/ui/Screen'
import { errorText, formatDate, label } from '../../utils/format'

const ROLE_OPTIONS = [
  { label: 'Donor', value: 'DONOR' },
  { label: 'Patient / attendant', value: 'PATIENT' },
  { label: 'Hospital staff', value: 'HOSPITAL_STAFF' },
  { label: 'Hospital admin', value: 'HOSPITAL_ADMIN' },
  { label: 'Blood bank staff', value: 'BLOOD_BANK_STAFF' },
  { label: 'Blood bank admin', value: 'BLOOD_BANK_ADMIN' },
  { label: 'Super admin', value: 'ADMIN' },
]
const ROLE_LABELS: Record<string, string> = Object.fromEntries(ROLE_OPTIONS.map(option => [option.value, option.label]))
const STATUS_FILTERS = [
  { label: 'All', value: 'ALL' },
  { label: 'Pending', value: 'PENDING_VERIFICATION' },
  { label: 'Active', value: 'ACTIVE' },
  { label: 'Suspended', value: 'SUSPENDED' },
  { label: 'Deactivated', value: 'DEACTIVATED' },
]
const PAGE_LIMIT = 25

interface UsersPage {
  items: UserPublic[]
  nextCursor: string | null
}

type StatusTarget = { account: UserPublic; next: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' }

function statusActionCopy(target: StatusTarget): { title: string; message: string; confirmLabel: string; tone: 'primary' | 'danger' } {
  if (target.next === 'ACTIVE') {
    return {
      title: `Activate ${target.account.fullName}?`,
      message: 'The account becomes ACTIVE at once. A pending account can sign in after activation. Role permissions still come from the assigned roles.',
      confirmLabel: 'Activate account',
      tone: 'primary',
    }
  }
  if (target.next === 'SUSPENDED') {
    return {
      title: `Suspend ${target.account.fullName}?`,
      message: 'The account status becomes SUSPENDED at once. All active refresh sessions are revoked and sign-in is blocked until an admin activates the account again.',
      confirmLabel: 'Suspend account',
      tone: 'danger',
    }
  }
  return {
    title: `Deactivate ${target.account.fullName}?`,
    message: 'The account status becomes DEACTIVATED at once. All active refresh sessions are revoked and sign-in is blocked until an admin activates the account again.',
    confirmLabel: 'Deactivate account',
    tone: 'danger',
  }
}

export default function UsersScreen() {
  const { user, hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const canManage = hasPermission('users.manage')

  const [items, setItems] = useState<UserPublic[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(canManage)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')

  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null)
  const [roleTarget, setRoleTarget] = useState<UserPublic | null>(null)
  const [roleDraft, setRoleDraft] = useState<string[]>([])
  const [roleError, setRoleError] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const fetchPage = useCallback(async (cursor?: string): Promise<UsersPage> => {
    const query = `/admin/users?limit=${PAGE_LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    return apiFetch<UsersPage>(query)
  }, [])

  const loadFirstPage = useCallback(async () => {
    setLoadError(null)
    try {
      const page = await fetchPage()
      setItems(page.items)
      setNextCursor(page.nextCursor)
    } catch (err) {
      setLoadError(err)
    } finally {
      setLoading(false)
    }
  }, [fetchPage])

  useEffect(() => {
    if (!canManage) return
    setLoading(true)
    void loadFirstPage()
  }, [canManage, loadFirstPage])

  async function refreshList() {
    setRefreshing(true)
    setActionError('')
    await loadFirstPage()
    setRefreshing(false)
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    setLoadError(null)
    try {
      const page = await fetchPage(nextCursor)
      setItems(prev => [...prev, ...page.items])
      setNextCursor(page.nextCursor)
    } catch (err) {
      setLoadError(err)
    } finally {
      setLoadingMore(false)
    }
  }

  async function applyStatus() {
    if (!statusTarget) return
    const target = statusTarget
    setBusyKey(`status-${target.account.id}`)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`/admin/users/${target.account.id}/status`, {
        method: 'PATCH',
        body: { status: target.next },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setStatusTarget(null)
      setNotice(
        target.next === 'ACTIVE'
          ? `${target.account.fullName} is now ACTIVE.`
          : `${target.account.fullName} is now ${target.next}. Active sessions were revoked.`,
      )
      await refreshList()
    } catch (err) {
      setActionError(errorText(err))
      setStatusTarget(null)
    } finally {
      setBusyKey(null)
    }
  }

  function openRoleEditor(account: UserPublic) {
    setActionError('')
    setNotice('')
    setRoleDraft(account.roles.slice())
    setRoleError('')
    setRoleTarget(account)
  }

  function toggleRole(code: string) {
    setRoleDraft(prev => (prev.includes(code) ? prev.filter(item => item !== code) : [...prev, code]))
    if (roleError) setRoleError('')
  }

  async function saveRoles() {
    if (!roleTarget) return
    if (roleDraft.length === 0) {
      setRoleError('Select at least one role.')
      return
    }
    const target = roleTarget
    setBusyKey(`roles-${target.id}`)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`/admin/users/${target.id}/roles`, {
        method: 'PATCH',
        body: { roles: roleDraft },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setRoleTarget(null)
      setNotice(`Roles updated for ${target.fullName}: ${roleDraft.map(code => label(code).toLowerCase()).join(', ')}. Permissions apply from the next API request.`)
      await refreshList()
    } catch (err) {
      setActionError(errorText(err))
      setRoleTarget(null)
    } finally {
      setBusyKey(null)
    }
  }

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return items.filter(account => {
      if (statusFilter !== 'ALL' && account.status !== statusFilter) return false
      if (!term) return true
      return [account.fullName, account.email ?? '', account.phone ?? '', account.status, account.id, ...account.roles].some(value =>
        value.toLowerCase().includes(term),
      )
    })
  }, [items, search, statusFilter])

  if (!canManage) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Platform admin" title="User management" subtitle="Activate accounts, manage roles and change account status." />
        <EmptyState
          icon="lock-closed-outline"
          title="User management is limited to admins"
          message="This account does not have the users.manage permission. Super Admin accounts can review and change accounts."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Platform admin"
        title="User management"
        subtitle="Activate pending accounts, change account status and assign roles. Every change is written to the audit log. You cannot change your own account here."
        right={<StatusBadge status="ACTIVE" labelText={`${items.length} loaded`} />}
      />

      {notice ? (
        <Banner tone="success" title="Account updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Account action failed">{actionError}</Banner> : null}
      {loadError && items.length > 0 ? (
        <Banner tone="warning" title="Could not refresh accounts" onRetry={() => void refreshList()}>
          Showing earlier loaded accounts, which may be out of date. {errorText(loadError)}
        </Banner>
      ) : null}

      <Field
        label="Search loaded accounts"
        icon="search-outline"
        value={search}
        onChangeText={setSearch}
        placeholder="Name, email, phone, role or account ID"
        helper={`Search and status filters apply to the ${items.length} account(s) loaded from the API. Up to ${PAGE_LIMIT} accounts load per page.`}
      />

      <SelectChips
        label="Status filter"
        options={STATUS_FILTERS}
        value={statusFilter}
        onChange={setStatusFilter}
        helper={`Showing ${filtered.length} of ${items.length} loaded account(s).`}
      />

      {loading && items.length === 0 ? <LoadingState labelText="Loading accounts..." /> : null}
      {loadError && items.length === 0 ? <ErrorState message={errorText(loadError)} onRetry={() => void refreshList()} /> : null}

      {!loading && !loadError && items.length === 0 ? (
        <EmptyState icon="people-outline" title="No accounts found" message="Accounts registered on the platform will appear here." />
      ) : null}

      {filtered.length === 0 && items.length > 0 ? (
        <EmptyState
          icon="search-outline"
          title="No accounts match these filters"
          message="Clear the search text or choose another status filter."
          actionLabel="Clear filters"
          onAction={() => {
            setSearch('')
            setStatusFilter('ALL')
          }}
        />
      ) : null}

      <View style={{ gap: 12 }}>
        {filtered.map(account => {
          const self = account.id === user?.id
          const statusBusy = busyKey === `status-${account.id}`
          const rolesBusy = busyKey === `roles-${account.id}`
          const busy = busyKey !== null
          const nextActions: Array<{ label: string; next: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'; variant: 'primary' | 'secondary' | 'dangerOutline' }> = []
          if (account.status !== 'ACTIVE') nextActions.push({ label: 'Activate', next: 'ACTIVE', variant: 'primary' })
          if (account.status !== 'SUSPENDED') nextActions.push({ label: 'Suspend', next: 'SUSPENDED', variant: 'secondary' })
          if (account.status !== 'DEACTIVATED') nextActions.push({ label: 'Deactivate', next: 'DEACTIVATED', variant: 'dangerOutline' })

          return (
            <Card key={account.id} padding={15}>
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 11 }}>
                  <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="person-outline" size={19} color={c.primary} />
                  </View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <AppText variant="section" style={{ flexShrink: 1 }}>
                        {account.fullName}
                      </AppText>
                      {self ? <StatusBadge status="ACTIVE" labelText="You" /> : null}
                      <StatusBadge status={account.status} labelText={label(account.status).toLowerCase()} />
                    </View>
                    <AppText variant="small" color="secondary">
                      {account.email ?? account.phone ?? 'No contact recorded'}
                    </AppText>
                    <AppText variant="caption" color="muted" selectable>
                      ID {account.id}
                    </AppText>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 3 }}>
                      {account.roles.map(role => (
                        <StatusBadge key={role} status="ACTIVE" labelText={ROLE_LABELS[role] ?? label(role)} />
                      ))}
                    </View>
                    <AppText variant="caption" color="muted">
                      {account.permissions.length} permission(s) · Joined {formatDate(account.createdAt)}
                    </AppText>
                  </View>
                </View>

                {self ? (
                  <AppText variant="caption" color="muted" style={{ lineHeight: 16 }}>
                    This is your own account. Another Super Admin must change your status or roles. This protects the platform from lock-out.
                  </AppText>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {nextActions.map(action => (
                      <Button
                        key={action.next}
                        label={action.label}
                        size="sm"
                        variant={action.variant}
                        disabled={busy}
                        loading={statusBusy && statusTarget?.next === action.next}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setStatusTarget({ account, next: action.next })
                        }}
                      />
                    ))}
                    <Button
                      label="Edit roles"
                      size="sm"
                      variant="secondary"
                      icon="options-outline"
                      disabled={busy}
                      loading={rolesBusy}
                      onPress={() => openRoleEditor(account)}
                    />
                  </View>
                )}
              </View>
            </Card>
          )
        })}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
        <Button label={refreshing ? 'Refreshing...' : 'Refresh list'} icon="refresh" variant="secondary" size="sm" loading={refreshing} onPress={() => void refreshList()} />
        {nextCursor ? (
          <Button label={loadingMore ? 'Loading...' : 'Load more accounts'} icon="chevron-down" variant="secondary" size="sm" loading={loadingMore} onPress={() => void loadMore()} />
        ) : null}
      </View>

      <Card variant="muted" padding={13} shadow="none">
        <AppText variant="caption" color="muted" style={{ lineHeight: 17 }}>
          Status changes take effect at once. Active sessions are revoked when an account becomes SUSPENDED or DEACTIVATED. Users are never deleted from this app. Pending accounts must be activated before their first sign-in.
        </AppText>
      </Card>

      <SafetyNote>
        Platform admins manage accounts and facility verification. Clinical decisions stay with qualified hospital and blood-bank staff. Role changes change permissions on the next API request through the server RBAC check.
      </SafetyNote>

      <ConfirmSheet
        visible={statusTarget !== null}
        title={statusTarget ? statusActionCopy(statusTarget).title : ''}
        message={statusTarget ? statusActionCopy(statusTarget).message : undefined}
        confirmLabel={statusTarget ? statusActionCopy(statusTarget).confirmLabel : 'Confirm'}
        tone={statusTarget ? statusActionCopy(statusTarget).tone : 'primary'}
        loading={busyKey !== null}
        onCancel={() => setStatusTarget(null)}
        onConfirm={() => void applyStatus()}
      >
        {statusTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">
              {statusTarget.account.fullName} · {statusTarget.account.email ?? statusTarget.account.phone ?? 'No contact recorded'}
            </AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              Current status: {label(statusTarget.account.status).toLowerCase()} → {label(statusTarget.next).toLowerCase()}. The decision is written to the audit log.
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <Sheet
        visible={roleTarget !== null}
        onClose={busyKey !== null ? () => undefined : () => setRoleTarget(null)}
        title={roleTarget ? `Edit roles · ${roleTarget.fullName}` : 'Edit roles'}
        subtitle="Select every role this account should hold. At least one role is required. Permissions are the union of the selected roles and are enforced by the API."
        footer={
          <View style={{ flexDirection: 'row', gap: 10, paddingTop: 4 }}>
            <Button label="Cancel" variant="secondary" onPress={() => setRoleTarget(null)} disabled={busyKey !== null} style={{ flex: 1 }} />
            <Button
              label="Save roles"
              onPress={() => void saveRoles()}
              loading={busyKey !== null && roleTarget !== null && busyKey === `roles-${roleTarget.id}`}
              disabled={busyKey !== null}
              style={{ flex: 1.2 }}
            />
          </View>
        }
      >
        {roleTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="small" color="secondary">
              {roleTarget.email ?? roleTarget.phone ?? 'No contact recorded'} · Current roles: {roleTarget.roles.map(role => ROLE_LABELS[role] ?? label(role)).join(', ') || 'none'}
            </AppText>
          </Card>
        ) : null}
        <View style={{ gap: 8 }}>
          {ROLE_OPTIONS.map(option => {
            const selected = roleDraft.includes(option.value)
            return (
              <Pressable
                key={option.value}
                onPress={() => toggleRole(option.value)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${option.label} role`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  borderWidth: 1,
                  borderColor: selected ? c.primary : c.border,
                  backgroundColor: selected ? c.primarySoft : c.surface,
                  borderRadius: theme.radius.md,
                  paddingHorizontal: 12,
                  paddingVertical: 11,
                }}
              >
                <Ionicons name={selected ? 'checkbox' : 'square-outline'} size={20} color={selected ? c.primary : c.textMuted} />
                <View style={{ flex: 1 }}>
                  <AppText variant="smallStrong" color={selected ? 'primary' : 'text'}>
                    {option.label}
                  </AppText>
                  <AppText variant="caption" color="muted">
                    {option.value}
                  </AppText>
                </View>
              </Pressable>
            )
          })}
        </View>
        {roleError ? (
          <AppText variant="caption" color="critical">
            {roleError}
          </AppText>
        ) : (
          <AppText variant="caption" color="muted">
            The server rejects role changes for your own account and invalid role codes. Role changes take effect immediately through database-loaded RBAC.
          </AppText>
        )}
      </Sheet>
    </View>
  )
}
