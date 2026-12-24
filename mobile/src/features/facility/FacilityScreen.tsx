import { useEffect, useState } from 'react'
import { Platform, View } from 'react-native'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { BloodBankOwner, HospitalOwner, StaffMember } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet } from '../../components/ui/ConfirmSheet'
import { Field } from '../../components/ui/Field'
import { SelectChips } from '../../components/ui/SelectChips'
import { Divider, InfoRow, PageHeader, SectionHeader } from '../../components/ui/Screen'
import { errorText, formatDate, isSynthetic, label } from '../../utils/format'

type FacilityKind = 'HOSPITAL' | 'BLOOD_BANK'
type FacilityRecord = HospitalOwner | BloodBankOwner

const FACILITY_TYPES = [
  { label: 'Hospital', value: 'HOSPITAL' },
  { label: 'Clinic', value: 'CLINIC' },
  { label: 'Nursing home', value: 'NURSING_HOME' },
  { label: 'Medical college', value: 'MEDICAL_COLLEGE' },
  { label: 'Trauma centre', value: 'TRAUMA_CENTRE' },
  { label: 'Blood bank', value: 'BLOOD_BANK' },
]
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STAFF_ROLE_PATTERN = /^[A-Za-z0-9_ -]{2,40}$/
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/

interface ProfileDraft {
  name: string
  type: string
  phone: string
  email: string
  state: string
  district: string
  city: string
  area: string
  address: string
}

function draftFromOrg(org: FacilityRecord): ProfileDraft {
  return {
    name: org.name,
    type: 'type' in org ? org.type : 'BLOOD_BANK',
    phone: org.phone,
    email: org.email ?? '',
    state: org.state,
    district: org.district,
    city: org.city,
    area: org.area ?? '',
    address: org.address ?? '',
  }
}

export default function FacilityScreen() {
  const { user, workspace, hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()

  const kind: FacilityKind = workspace === 'blood_bank' ? 'BLOOD_BANK' : 'HOSPITAL'
  const isBank = kind === 'BLOOD_BANK'
  const basePath = isBank ? '/blood-banks' : '/hospitals'
  const managePermission = isBank ? 'bloodbanks.manage.own' : 'hospitals.manage.own'
  const staffPermission = isBank ? 'bloodbank_staff.manage' : 'hospital_staff.manage'
  const workspaceAllowed = workspace === 'hospital' || workspace === 'blood_bank'
  const canManageProfile = hasPermission(managePermission)
  const canManageStaff = hasPermission(staffPermission)

  const orgsApi = useApi(
    () => apiFetch<{ items: FacilityRecord[] }>(`${basePath}/mine`),
    [basePath],
    workspaceAllowed && canManageProfile,
  )
  const orgs = orgsApi.data?.items ?? []
  const [orgId, setOrgId] = useState('')
  const selected = orgs.find(item => item.id === orgId) ?? orgs[0] ?? null
  const selectedId = selected?.id ?? ''

  useEffect(() => {
    if (orgs.length > 0 && !orgs.some(item => item.id === orgId)) setOrgId(orgs[0]!.id)
  }, [orgs, orgId])

  // Profile form
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({})
  const [profileConfirmOpen, setProfileConfirmOpen] = useState(false)

  useEffect(() => {
    if (selected) setDraft(draftFromOrg(selected))
    // Only reset the form when the selected facility changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id])

  // Staff management
  const staffApi = useApi(
    () => apiFetch<{ items: StaffMember[] }>(`${basePath}/${selectedId}/staff`),
    [basePath, selectedId],
    workspaceAllowed && canManageStaff && Boolean(selectedId),
  )
  const staff = staffApi.data?.items ?? []
  const staffLoaded = staffApi.data !== null
  const [staffUserId, setStaffUserId] = useState('')
  const [staffRole, setStaffRole] = useState('COORDINATOR')
  const [staffErrors, setStaffErrors] = useState<Record<string, string>>({})
  const [addStaffOpen, setAddStaffOpen] = useState(false)
  const [staffTarget, setStaffTarget] = useState<{ member: StaffMember; nextActive: boolean } | null>(null)

  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  function setField<K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) {
    setDraft(prev => (prev ? { ...prev, [key]: value } : prev))
    if (profileErrors[key]) setProfileErrors(prev => ({ ...prev, [key]: '' }))
  }

  function validateProfile(): boolean {
    if (!draft) return false
    const next: Record<string, string> = {}
    if (draft.name.trim().length < 2 || draft.name.trim().length > 160) next.name = 'Enter a name with 2 to 160 characters.'
    if (!PHONE_PATTERN.test(draft.phone.trim())) next.phone = 'Use international format, for example +919876543210.'
    if (draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) next.email = 'Enter a valid email address, or leave it empty.'
    if (draft.state.trim().length < 2) next.state = 'Enter the state (at least 2 characters).'
    if (draft.district.trim().length < 2) next.district = 'Enter the district (at least 2 characters).'
    if (draft.city.trim().length < 1) next.city = 'Enter the city.'
    if (draft.address.trim() && draft.address.trim().length < 5) next.address = 'Use at least 5 characters for the address, or leave it empty.'
    if (draft.area.trim().length > 120) next.area = 'Use 120 characters or fewer.'
    if (draft.address.trim().length > 500) next.address = 'Use 500 characters or fewer.'
    setProfileErrors(next)
    return Object.keys(next).length === 0
  }

  async function saveProfile() {
    if (!selected || !draft) return
    const body: Record<string, unknown> = {
      name: draft.name.trim(),
      phone: draft.phone.trim(),
      state: draft.state.trim(),
      district: draft.district.trim(),
      city: draft.city.trim(),
    }
    if (!isBank) body.type = draft.type
    if (draft.email.trim()) body.email = draft.email.trim()
    if (draft.area.trim()) body.area = draft.area.trim()
    if (draft.address.trim()) body.address = draft.address.trim()

    setBusyKey('profile')
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`${basePath}/${selected.id}`, { method: 'PATCH', body })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setProfileConfirmOpen(false)
      setNotice('Facility profile updated. Verification status is unchanged and the change is written to the audit log.')
      await orgsApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      setProfileConfirmOpen(false)
    } finally {
      setBusyKey(null)
    }
  }

  function openAddStaff() {
    setActionError('')
    setNotice('')
    const next: Record<string, string> = {}
    if (!UUID_PATTERN.test(staffUserId.trim())) next.staffUserId = 'Enter the account ID (UUID) from the user Account screen.'
    if (!STAFF_ROLE_PATTERN.test(staffRole.trim())) next.staffRole = 'Use 2 to 40 letters, digits, spaces, _ or -.'
    setStaffErrors(next)
    if (Object.keys(next).length > 0) return
    setAddStaffOpen(true)
  }

  async function addStaff() {
    if (!selectedId) return
    setBusyKey('staff-add')
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`${basePath}/${selectedId}/staff`, {
        method: 'POST',
        body: { userId: staffUserId.trim(), staffRole: staffRole.trim() || 'COORDINATOR' },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setAddStaffOpen(false)
      setStaffUserId('')
      setStaffRole('COORDINATOR')
      setNotice('Staff link added. The account can use facility tools for this organisation from its next API request.')
      await staffApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      setAddStaffOpen(false)
    } finally {
      setBusyKey(null)
    }
  }

  async function updateStaff() {
    if (!staffTarget || !selectedId) return
    const target = staffTarget
    setBusyKey(`staff-${target.member.id}`)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`${basePath}/${selectedId}/staff/${target.member.id}`, {
        method: 'PATCH',
        body: { isActive: target.nextActive },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setStaffTarget(null)
      setNotice(
        target.nextActive
          ? `${target.member.fullName} is active staff again for this facility.`
          : `${target.member.fullName} is no longer active staff for this facility.`,
      )
      await staffApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      setStaffTarget(null)
    } finally {
      setBusyKey(null)
    }
  }

  if (!workspaceAllowed) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Facility" title="Facility profile & staff" />
        <EmptyState
          icon="business-outline"
          title="Open this screen from a hospital or blood bank workspace"
          message="Facility profile and staff tools belong to hospital and blood-bank staff accounts. Switch to the matching workspace in Account."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  if (!canManageProfile) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow={isBank ? 'Blood bank workspace' : 'Hospital workspace'} title="Facility profile & staff" />
        <EmptyState
          icon="lock-closed-outline"
          title="Facility management is limited to authorised staff"
          message={`This account does not have the ${managePermission} permission. Ask a facility or Super Admin for access.`}
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  if (orgsApi.loading && !orgsApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow={isBank ? 'Blood bank workspace' : 'Hospital workspace'} title="Facility profile & staff" subtitle="Loading your linked facilities from the live API." />
        <LoadingState labelText="Loading linked facilities..." />
      </View>
    )
  }
  if (orgsApi.error && !orgsApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow={isBank ? 'Blood bank workspace' : 'Hospital workspace'} title="Facility profile & staff" />
        <ErrorState message={errorText(orgsApi.error)} onRetry={orgsApi.reload} />
      </View>
    )
  }
  if (orgs.length === 0) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow={isBank ? 'Blood bank workspace' : 'Hospital workspace'} title="Facility profile & staff" subtitle="No facility is linked to this account yet." />
        <EmptyState
          icon={isBank ? 'water-outline' : 'business-outline'}
          title={isBank ? 'No linked blood bank' : 'No linked hospital'}
          message="A facility admin must register the facility and link your account as active staff. Hospital and blood-bank registration are available in the PULSE CONNECT web console."
        />
      </View>
    )
  }

  const registrationNumber = selected && 'registrationNumber' in selected ? selected.registrationNumber : selected && 'licenseNumber' in selected ? selected.licenseNumber : '—'

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow={isBank ? 'Blood bank workspace' : 'Hospital workspace'}
        title="Facility profile & staff"
        subtitle={selected ? `${selected.name} · ${selected.district}, ${selected.state}` : 'Profile and staff management for your facility.'}
        right={
          selected ? (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {isSynthetic(selected.name) ? <SyntheticBadge /> : null}
              <StatusBadge status={selected.verificationStatus} />
            </View>
          ) : null
        }
      />

      {notice ? (
        <Banner tone="success" title="Facility updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Facility action failed">{actionError}</Banner> : null}
      {orgsApi.error ? (
        <Banner tone="warning" title="Could not refresh facility data" onRetry={() => void orgsApi.refresh()}>
          Showing earlier loaded facility data, which may be out of date. {errorText(orgsApi.error)}
        </Banner>
      ) : null}

      {orgs.length > 1 ? (
        <SelectChips
          label={isBank ? 'Blood bank' : 'Hospital'}
          options={orgs.map(item => ({ label: item.name, value: item.id }))}
          value={selected?.id ?? ''}
          onChange={value => {
            setOrgId(value)
            setProfileErrors({})
          }}
        />
      ) : null}

      {selected && selected.verificationStatus !== 'VERIFIED' ? (
        <Banner tone="warning" title="Facility verification is not complete">
          {selected.name} is {selected.verificationStatus.toLowerCase()}. Profile edits do not change verification status. A platform admin reviews verification separately.
        </Banner>
      ) : null}

      {selected ? (
        <Card padding={16}>
          <SectionHeader title="Facility details" subtitle="Registration and license values are read-only here. Verification status is changed only by a platform admin." />
          <View style={{ marginTop: 8 }}>
            <InfoRow label={isBank ? 'License number' : 'Registration number'} value={registrationNumber} mono />
            <InfoRow label="Verification" value={selected.verificationStatus} />
            {'verifiedAt' in selected && selected.verifiedAt ? <InfoRow label="Verified on" value={formatDate(selected.verifiedAt)} /> : null}
            <InfoRow label="Facility ID" value={selected.id} mono />
          </View>
        </Card>
      ) : null}

      {draft ? (
        <Card padding={16}>
          <SectionHeader title="Edit profile" subtitle="Contact and location details used by coordinators. Changes need confirmation and are written to the audit log." />
          <View style={{ gap: 12, marginTop: 12 }}>
            <Field
              label={isBank ? 'Blood bank name' : 'Hospital name'}
              value={draft.name}
              onChangeText={value => setField('name', value)}
              error={profileErrors.name}
              maxLength={160}
              autoCapitalize="words"
            />
            {!isBank ? (
              <SelectChips
                label="Facility type"
                options={FACILITY_TYPES}
                value={draft.type}
                onChange={value => setField('type', value)}
              />
            ) : null}
            <Field
              label="Phone"
              value={draft.phone}
              onChangeText={value => setField('phone', value)}
              placeholder="+919876543210"
              keyboardType="phone-pad"
              autoComplete="tel"
              error={profileErrors.phone}
              helper="Use international format, for example +919876543210."
              maxLength={16}
            />
            <Field
              label="Email"
              optional
              value={draft.email}
              onChangeText={value => setField('email', value)}
              placeholder="facility@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
              error={profileErrors.email}
              helper={draft.email.trim() ? 'Saved with the profile.' : 'Leave empty to keep the current email unchanged. Clearing an existing email is not supported here yet.'}
              maxLength={254}
            />
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
              <Field label="State" value={draft.state} onChangeText={value => setField('state', value)} error={profileErrors.state} containerStyle={{ flex: 1, minWidth: 140 }} maxLength={80} />
              <Field label="District" value={draft.district} onChangeText={value => setField('district', value)} error={profileErrors.district} containerStyle={{ flex: 1, minWidth: 140 }} maxLength={80} />
            </View>
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
              <Field label="City" value={draft.city} onChangeText={value => setField('city', value)} error={profileErrors.city} containerStyle={{ flex: 1, minWidth: 140 }} maxLength={80} />
              <Field label="Area" optional value={draft.area} onChangeText={value => setField('area', value)} error={profileErrors.area} containerStyle={{ flex: 1, minWidth: 140 }} maxLength={120} />
            </View>
            <Field
              label="Address"
              optional
              value={draft.address}
              onChangeText={value => setField('address', value)}
              placeholder="Street and landmark"
              multiline
              error={profileErrors.address}
              maxLength={500}
              helper="Optional. Leave empty to keep the current address unchanged."
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
              <Button
                label="Save profile"
                icon="save-outline"
                disabled={busyKey !== null}
                onPress={() => {
                  setActionError('')
                  setNotice('')
                  if (validateProfile()) setProfileConfirmOpen(true)
                }}
              />
              <Button
                label="Reset"
                variant="secondary"
                disabled={busyKey !== null}
                onPress={() => {
                  setDraft(draftFromOrg(selected!))
                  setProfileErrors({})
                }}
              />
            </View>
          </View>
        </Card>
      ) : null}

      <Card padding={16}>
        <SectionHeader
          title="Staff management"
          subtitle={
            canManageStaff
              ? 'Active staff links let an account use facility tools for this organisation. Linking needs the account ID from the user Account screen.'
              : `Your role can view facility details but cannot manage staff. Staff changes need the ${staffPermission} permission.`
          }
          actionLabel={canManageStaff ? 'Refresh' : undefined}
          onAction={canManageStaff ? () => void staffApi.refresh() : undefined}
        />

        {canManageStaff ? (
          <View style={{ gap: 10, marginTop: 12 }}>
            {staffApi.loading && !staffLoaded ? <LoadingState labelText="Loading facility staff..." /> : null}
            {staffApi.error && !staffLoaded ? <ErrorState message={errorText(staffApi.error)} onRetry={staffApi.reload} /> : null}
            {staffApi.error && staffLoaded ? (
              <Banner tone="warning" title="Could not refresh staff list" onRetry={() => void staffApi.refresh()}>
                Showing earlier loaded staff records, which may be out of date. {errorText(staffApi.error)}
              </Banner>
            ) : null}
            {staffLoaded && staff.length === 0 ? (
              <EmptyState
                icon="people-outline"
                title="No staff links yet"
                message="Link an existing account below. The account must already be registered. Its role also needs matching facility permissions to act."
              />
            ) : null}
            {staff.map(member => {
              const self = member.userId === user?.id
              return (
                <View key={member.id} style={{ borderWidth: 1, borderColor: c.border, borderRadius: theme.radius.md, padding: 12, gap: 7 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <AppText variant="bodyStrong">{member.fullName}</AppText>
                      {self ? <StatusBadge status="ACTIVE" labelText="You" /> : null}
                      <StatusBadge status={member.isActive ? 'ACTIVE' : 'DEACTIVATED'} labelText={member.isActive ? 'Active' : 'Inactive'} />
                    </View>
                    <StatusBadge status="ACTIVE" labelText={label(member.staffRole)} />
                  </View>
                  <AppText variant="caption" color="muted" selectable>
                    Account {member.userId}
                  </AppText>
                  {member.isActive ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Button
                        label="Deactivate staff link"
                        size="sm"
                        variant="dangerOutline"
                        disabled={busyKey !== null || self}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setStaffTarget({ member, nextActive: false })
                        }}
                      />
                      {self ? (
                        <AppText variant="caption" color="muted" style={{ alignSelf: 'center' }}>
                          You cannot deactivate your own link.
                        </AppText>
                      ) : null}
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Button
                        label="Reactivate staff link"
                        size="sm"
                        variant="secondary"
                        disabled={busyKey !== null}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setStaffTarget({ member, nextActive: true })
                        }}
                      />
                    </View>
                  )}
                </View>
              )
            })}

            <Divider />
            <AppText variant="smallStrong">Link an existing account</AppText>
            <Field
              label="Account ID (UUID)"
              value={staffUserId}
              onChangeText={value => {
                setStaffUserId(value)
                if (staffErrors.staffUserId) setStaffErrors(prev => ({ ...prev, staffUserId: '' }))
              }}
              placeholder="00000000-0000-0000-0000-000000000000"
              autoCapitalize="none"
              autoCorrect={false}
              error={staffErrors.staffUserId}
              helper="The user can copy this ID from Account & sessions → Account ID. Staff accounts also need a role with the right permissions."
              maxLength={36}
            />
            <Field
              label="Staff role label"
              value={staffRole}
              onChangeText={value => {
                setStaffRole(value)
                if (staffErrors.staffRole) setStaffErrors(prev => ({ ...prev, staffRole: '' }))
              }}
              placeholder="COORDINATOR"
              autoCapitalize="characters"
              error={staffErrors.staffRole}
              helper="A short local label such as COORDINATOR, DOCTOR or NURSE. It does not change account roles or permissions."
              maxLength={40}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
              <Button
                label="Add staff member"
                icon="person-add-outline"
                size="sm"
                disabled={busyKey !== null}
                onPress={openAddStaff}
              />
            </View>
          </View>
        ) : (
          <View style={{ marginTop: 12 }}>
            <Banner tone="info" title="Staff management not available for this role">
              Only accounts with {staffPermission} can list, link, deactivate or reactivate facility staff. Ask a facility admin or Super Admin for help.
            </Banner>
          </View>
        )}
      </Card>

      <SafetyNote>
        Facility profile changes and staff links are authorised by the API and recorded in the audit log. Updating a profile does not verify a facility and does not change clinical permissions. Never share another user's password; link their existing account instead.
      </SafetyNote>

      <ConfirmSheet
        visible={profileConfirmOpen}
        title="Save facility profile changes?"
        message="The new contact and location details become visible to authorised coordinators and in the verified directory where applicable. Verification status does not change."
        confirmLabel="Save profile"
        tone="primary"
        loading={busyKey === 'profile'}
        onCancel={() => setProfileConfirmOpen(false)}
        onConfirm={() => void saveProfile()}
      >
        {draft ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">{draft.name.trim()}</AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              {[draft.area.trim(), draft.city.trim(), draft.district.trim(), draft.state.trim()].filter(Boolean).join(', ')}
            </AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 2 }}>
              {draft.phone.trim()}
              {draft.email.trim() ? ` · ${draft.email.trim()}` : ''}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <ConfirmSheet
        visible={addStaffOpen}
        title="Link this account as facility staff?"
        message="The account can use facility tools for this organisation when its role permissions allow it. The link change is recorded in the audit log. No password or personal contact details are shared."
        confirmLabel="Add staff member"
        tone="primary"
        loading={busyKey === 'staff-add'}
        onCancel={() => setAddStaffOpen(false)}
        onConfirm={() => void addStaff()}
      >
        <Card variant="muted" shadow="none" padding={12}>
          <AppText variant="smallStrong">Role label: {staffRole.trim() || 'COORDINATOR'}</AppText>
          <AppText variant="caption" color="secondary" style={{ marginTop: 3 }} selectable>
            Account ID: {staffUserId.trim()}
          </AppText>
        </Card>
      </ConfirmSheet>

      <ConfirmSheet
        visible={staffTarget !== null}
        title={
          staffTarget
            ? staffTarget.nextActive
              ? `Reactivate ${staffTarget.member.fullName}?`
              : `Deactivate ${staffTarget.member.fullName}?`
            : ''
        }
        message={
          staffTarget?.nextActive
            ? 'The staff link becomes active again. The account can use facility tools for this organisation when its role permissions allow it.'
            : 'The staff link becomes inactive. The account loses facility-scoped access to this organisation from its next API request. The user account itself is not changed.'
        }
        confirmLabel={staffTarget?.nextActive ? 'Reactivate staff' : 'Deactivate staff'}
        tone={staffTarget?.nextActive ? 'primary' : 'danger'}
        loading={busyKey !== null}
        onCancel={() => setStaffTarget(null)}
        onConfirm={() => void updateStaff()}
      >
        {staffTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">
              {staffTarget.member.fullName} · {label(staffTarget.member.staffRole)}
            </AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }} selectable>
              Account {staffTarget.member.userId}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>
    </View>
  )
}
