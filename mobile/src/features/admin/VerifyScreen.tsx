import { useState } from 'react'
import { Platform, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { BloodBankOwner, HospitalOwner } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet, PromptSheet } from '../../components/ui/ConfirmSheet'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader, SectionHeader } from '../../components/ui/Screen'
import { errorText, isSynthetic, label } from '../../utils/format'

type FacilityKind = 'HOSPITAL' | 'BLOOD_BANK'
type ReviewStatus = 'PENDING' | 'VERIFIED' | 'REJECTED'
type Facility = HospitalOwner | BloodBankOwner

interface QueueData {
  hospitals: HospitalOwner[]
  banks: BloodBankOwner[]
}

const STATUS_OPTIONS = [
  { label: 'Pending review', value: 'PENDING' },
  { label: 'Verified', value: 'VERIFIED' },
  { label: 'Rejected', value: 'REJECTED' },
]
const REJECT_REASONS = ['Registration document unclear', 'License could not be verified', 'Facility details incomplete', 'Duplicate registration']

function isBank(facility: Facility): facility is BloodBankOwner {
  return 'licenseNumber' in facility
}

export default function VerifyScreen() {
  const { hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const canReview = hasPermission('verifications.review')
  const [status, setStatus] = useState<ReviewStatus>('PENDING')
  const queueApi = useApi<QueueData>(
    async () => {
      const [hospitalsResponse, banksResponse] = await Promise.all([
        apiFetch<{ items: HospitalOwner[] }>(`/admin/hospitals?verificationStatus=${status}&limit=25`),
        apiFetch<{ items: BloodBankOwner[] }>(`/admin/blood-banks?verificationStatus=${status}&limit=25`),
      ])
      return { hospitals: hospitalsResponse.items, banks: banksResponse.items }
    },
    [status],
    canReview,
  )

  const [verifyTarget, setVerifyTarget] = useState<{ facilityKind: FacilityKind; id: string; name: string } | null>(null)
  const [rejectTarget, setRejectTarget] = useState<{ facilityKind: FacilityKind; id: string; name: string } | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const data = queueApi.data
  const hospitals = data?.hospitals ?? []
  const banks = data?.banks ?? []
  const total = hospitals.length + banks.length

  async function review(facilityKind: FacilityKind, id: string, name: string, decision: 'VERIFIED' | 'REJECTED', notes?: string) {
    setBusyKey(`${id}-${decision}`)
    setActionError('')
    setNotice('')
    try {
      const path = facilityKind === 'HOSPITAL' ? `/admin/hospitals/${id}/verification` : `/admin/blood-banks/${id}/verification`
      await apiFetch(path, {
        method: 'POST',
        body: { decision, ...(notes ? { notes } : {}) },
      })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setVerifyTarget(null)
      setRejectTarget(null)
      setNotice(
        decision === 'VERIFIED'
          ? `${name} is now VERIFIED. It appears in the verified network and can take part in coordination and transfers.`
          : `${name} was REJECTED. The reason is stored in its verification record.`,
      )
      await queueApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      setVerifyTarget(null)
      setRejectTarget(null)
    } finally {
      setBusyKey(null)
    }
  }

  if (!canReview) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Platform admin" title="Facility verification" subtitle="Review pending hospital and blood-bank registrations." />
        <EmptyState
          icon="shield-checkmark-outline"
          title="Verification review is limited to admins"
          message="This account does not have the verifications.review permission. Super Admin accounts review facility registrations."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  function renderFacility(facility: Facility, facilityKind: FacilityKind) {
    const bank = isBank(facility)
    const synthetic = isSynthetic(facility.name)
    const verifyBusy = busyKey === `${facility.id}-VERIFIED`
    const rejectBusy = busyKey === `${facility.id}-REJECTED`
    return (
      <Card key={facility.id} padding={15}>
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 11 }}>
            <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={bank ? 'water-outline' : 'business-outline'} size={19} color={c.primary} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <AppText variant="section" style={{ flexShrink: 1 }}>
                  {facility.name}
                </AppText>
                {synthetic ? <SyntheticBadge /> : null}
              </View>
              <AppText variant="small" color="secondary">
                {bank ? 'Blood bank' : label(facility.type).toLowerCase()} · {facility.city}, {facility.district}, {facility.state}
              </AppText>
              <AppText variant="caption" color="muted">
                {bank ? `License ${facility.licenseNumber}` : `Registration ${facility.registrationNumber}`} · Phone {facility.phone}
                {facility.email ? ` · ${facility.email}` : ''}
              </AppText>
              {facility.area || facility.address ? (
                <AppText variant="caption" color="muted">
                  {[facility.area, facility.address].filter(Boolean).join(' · ')}
                </AppText>
              ) : null}
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
                <StatusBadge status={facility.verificationStatus} />
                {bank && facility.hospitalId ? <StatusBadge status="ACTIVE" labelText="Linked to a hospital" /> : null}
              </View>
            </View>
          </View>

          {status === 'PENDING' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button
                label="Verify"
                size="sm"
                icon="shield-checkmark-outline"
                loading={verifyBusy}
                disabled={busyKey !== null}
                onPress={() => {
                  setActionError('')
                  setNotice('')
                  setVerifyTarget({ facilityKind, id: facility.id, name: facility.name })
                }}
              />
              <Button
                label="Reject"
                size="sm"
                variant="dangerOutline"
                icon="close-circle-outline"
                loading={rejectBusy}
                disabled={busyKey !== null}
                onPress={() => {
                  setActionError('')
                  setNotice('')
                  setRejectTarget({ facilityKind, id: facility.id, name: facility.name })
                }}
              />
            </View>
          ) : (
            <AppText variant="caption" color="muted">
              {status === 'VERIFIED'
                ? 'This facility is verified. Verified facilities appear in the directory and can take part in transfers.'
                : 'This facility is rejected. It stays out of the verified network until a later review.'}
            </AppText>
          )}
        </View>
      </Card>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Platform admin"
        title="Facility verification"
        subtitle="Review registrations before hospitals and blood banks join the verified network. Rejections need a short reason for the record."
        right={<StatusBadge status={status === 'PENDING' ? 'PENDING' : status === 'VERIFIED' ? 'VERIFIED' : 'REJECTED'} labelText={`${total} ${label(status).toLowerCase()}`} />}
      />

      {notice ? (
        <Banner tone="success" title="Verification updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Review action failed">{actionError}</Banner> : null}
      {queueApi.error && data ? (
        <Banner tone="warning" title="Could not refresh verification queue" onRetry={() => void queueApi.refresh()}>
          Showing earlier loaded registrations, which may be out of date. {errorText(queueApi.error)}
        </Banner>
      ) : null}

      <SelectChips
        label="Review status"
        options={STATUS_OPTIONS}
        value={status}
        onChange={value => setStatus(value as ReviewStatus)}
        helper="Pending registrations wait for review. Verify only after you check registration or license documents."
      />

      {queueApi.error && !data ? <ErrorState message={errorText(queueApi.error)} onRetry={queueApi.reload} /> : null}
      {queueApi.loading && !data ? <LoadingState labelText="Loading verification queue..." /> : null}

      {data ? (
        <>
          <View style={{ gap: 10 }}>
            <SectionHeader title="Hospitals" subtitle={`${hospitals.length} ${label(status).toLowerCase()} hospital registration(s).`} />
            {hospitals.length === 0 ? (
              <EmptyState
                icon="business-outline"
                title={status === 'PENDING' ? 'No pending hospitals' : `No ${label(status).toLowerCase()} hospitals`}
                message={
                  status === 'PENDING'
                    ? 'New hospital registrations that need review will appear here.'
                    : 'No hospital records match this verification status.'
                }
              />
            ) : (
              hospitals.map(hospital => renderFacility(hospital, 'HOSPITAL'))
            )}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader title="Blood banks" subtitle={`${banks.length} ${label(status).toLowerCase()} blood bank registration(s).`} />
            {banks.length === 0 ? (
              <EmptyState
                icon="water-outline"
                title={status === 'PENDING' ? 'No pending blood banks' : `No ${label(status).toLowerCase()} blood banks`}
                message={
                  status === 'PENDING'
                    ? 'New blood-bank registrations that need review will appear here.'
                    : 'No blood-bank records match this verification status.'
                }
              />
            ) : (
              banks.map(bank => renderFacility(bank, 'BLOOD_BANK'))
            )}
          </View>
        </>
      ) : null}

      <SafetyNote>
        Verified facilities meet the platform review process. Verification is not a guarantee of clinical outcomes or blood availability. Check official registration and license documents before you approve a facility.
      </SafetyNote>

      <ConfirmSheet
        visible={verifyTarget !== null}
        title={verifyTarget ? `Verify ${verifyTarget.name}?` : ''}
        message="Verification lets this facility appear in the verified network and take part in coordination and transfers. Make sure registration or license documents are checked and valid."
        confirmLabel="Verify facility"
        tone="primary"
        loading={busyKey !== null}
        onCancel={() => setVerifyTarget(null)}
        onConfirm={() => {
          if (verifyTarget) void review(verifyTarget.facilityKind, verifyTarget.id, verifyTarget.name, 'VERIFIED')
        }}
      >
        {verifyTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="small" color="secondary">
              {verifyTarget.facilityKind === 'HOSPITAL' ? 'Hospital' : 'Blood bank'} · {verifyTarget.name}. The decision is written to the audit log and verification record.
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <PromptSheet
        visible={rejectTarget !== null}
        title={rejectTarget ? `Reject ${rejectTarget.name}?` : ''}
        message="The facility stays out of the verified network. The reason is stored in its verification record and audit log. The facility can be verified later after a new review."
        label="Reason for rejection"
        placeholder="Short reason for the record"
        suggestions={REJECT_REASONS}
        required
        confirmLabel="Reject facility"
        tone="danger"
        loading={busyKey !== null}
        onCancel={() => setRejectTarget(null)}
        onConfirm={value => {
          if (rejectTarget) void review(rejectTarget.facilityKind, rejectTarget.id, rejectTarget.name, 'REJECTED', value)
        }}
      />
    </View>
  )
}
