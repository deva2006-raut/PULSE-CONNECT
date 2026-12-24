import { useMemo, useState } from 'react'
import { Platform, Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type { BloodBankOwner, HospitalOwner, Transfer, TransferHistoryEntry } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet, PromptSheet } from '../../components/ui/ConfirmSheet'
import { SelectChips } from '../../components/ui/SelectChips'
import { Divider, PageHeader } from '../../components/ui/Screen'
import { bloodGroupLabel, componentLabel, errorText, formatDate, formatDateTime, isSynthetic, label } from '../../utils/format'

const ALL = 'ALL'
const STATUS_OPTIONS = [
  { label: 'All', value: ALL },
  { label: 'Requested', value: 'REQUESTED' },
  { label: 'Approved', value: 'APPROVED' },
  { label: 'Dispatched', value: 'DISPATCHED' },
  { label: 'Received', value: 'RECEIVED' },
  { label: 'Rejected', value: 'REJECTED' },
  { label: 'Cancelled', value: 'CANCELLED' },
]
const FILTER_LABELS: Record<string, string> = Object.fromEntries(STATUS_OPTIONS.map(option => [option.value, option.label]))
const REJECT_REASONS = ['Units not available', 'Insufficient stock', 'Cold-chain concern', 'Duplicate request']

type ConfirmKind = 'approve' | 'receive'
type PromptKind = 'reject' | 'dispatch' | 'cancel'

export default function TransfersScreen() {
  const { workspace, hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const canTransfer = hasPermission('transfers.manage')
  const isAdmin = hasPermission('requests.read.any')
  const canSeeBanks = isAdmin || hasPermission('bloodbanks.manage.own') || workspace === 'blood_bank'
  const canSeeHospitals = isAdmin || hasPermission('hospitals.manage.own') || workspace === 'hospital' || workspace === 'admin'

  const transfersApi = useApi(() => apiFetch<{ items: Transfer[]; nextCursor: string | null }>('/transfers?limit=50'), [], canTransfer)
  const banksApi = useApi(() => apiFetch<{ items: BloodBankOwner[] }>('/blood-banks/mine'), [], canTransfer && canSeeBanks)
  const hospitalsApi = useApi(() => apiFetch<{ items: HospitalOwner[] }>('/hospitals/mine'), [], canTransfer && canSeeHospitals)

  const [filter, setFilter] = useState(ALL)
  const [confirmTarget, setConfirmTarget] = useState<{ kind: ConfirmKind; transfer: Transfer } | null>(null)
  const [promptTarget, setPromptTarget] = useState<{ kind: PromptKind; transfer: Transfer } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const transfers = transfersApi.data?.items ?? []
  const bankIds = useMemo(() => new Set((banksApi.data?.items ?? []).map(item => item.id)), [banksApi.data])
  const hospitalIds = useMemo(() => new Set((hospitalsApi.data?.items ?? []).map(item => item.id)), [hospitalsApi.data])
  const filtered = useMemo(
    () => (filter === ALL ? transfers : transfers.filter(item => item.status === filter)),
    [transfers, filter],
  )
  const openCount = transfers.filter(item => ['REQUESTED', 'APPROVED', 'DISPATCHED'].includes(item.status)).length

  function accessFor(transfer: Transfer) {
    const canSend = isAdmin || bankIds.has(transfer.fromBloodBank.id)
    const canReceive = isAdmin || Boolean(transfer.toBloodBank && bankIds.has(transfer.toBloodBank.id)) || Boolean(transfer.toHospital && hospitalIds.has(transfer.toHospital.id))
    return { canSend, canReceive }
  }

  async function runAction(kind: ConfirmKind | PromptKind, transfer: Transfer, body: Record<string, unknown>) {
    setBusyId(transfer.id)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`/transfers/${transfer.id}/${kind}`, { method: 'POST', body })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      setConfirmTarget(null)
      setPromptTarget(null)
      setNotice(
        kind === 'approve'
          ? `Transfer ${transfer.code} approved. Units are held as RESERVED for this transfer. Dispatch them after handover.`
          : kind === 'reject'
            ? `Transfer ${transfer.code} rejected. Units stay available in the sending bank.`
            : kind === 'dispatch'
              ? `Transfer ${transfer.code} marked dispatched. Units are IN_TRANSIT until the receiving facility confirms receipt.`
              : kind === 'receive'
                ? `Receipt confirmed for ${transfer.code}. Units moved into the receiving facility's stock.`
                : `Transfer ${transfer.code} cancelled. Any held units returned to available stock.`,
      )
      await transfersApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      setConfirmTarget(null)
      setPromptTarget(null)
    } finally {
      setBusyId(null)
    }
  }

  if (!canTransfer) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Transfers" title="Transfer tracking" subtitle="Blood component transfers between verified facilities." />
        <EmptyState
          icon="lock-closed-outline"
          title="Transfers are limited to staff accounts"
          message="Transfer tracking needs the transfers.manage permission. Hospital and blood-bank staff accounts can request, approve, dispatch and receive transfers."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow={workspace === 'blood_bank' ? 'Blood bank workspace' : workspace === 'hospital' ? 'Hospital workspace' : 'Transfer tracking'}
        title="Transfer tracking"
        subtitle="Sending banks approve and dispatch. Receiving facilities confirm receipt. Every step is recorded in the audit log."
        right={<StatusBadge status="ACTIVE" labelText={`${openCount} open transfer(s)`} />}
      />

      {notice ? (
        <Banner tone="success" title="Transfer updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Transfer action failed">{actionError}</Banner> : null}
      {transfersApi.error && transfersApi.data ? (
        <Banner tone="warning" title="Could not refresh transfers" onRetry={() => void transfersApi.refresh()}>
          Showing earlier loaded transfers, which may be out of date. {errorText(transfersApi.error)}
        </Banner>
      ) : null}
      {transfersApi.loading && !transfersApi.data ? <LoadingState labelText="Loading transfers..." /> : null}
      {transfersApi.error && !transfersApi.data ? <ErrorState message={errorText(transfersApi.error)} onRetry={transfersApi.reload} /> : null}

      {transfersApi.data ? (
        <>
          <SelectChips
            options={STATUS_OPTIONS}
            value={filter}
            onChange={setFilter}
            helper={`${transfers.length} transfer(s) loaded · ${openCount} open · showing ${filtered.length} for "${FILTER_LABELS[filter] ?? filter}".`}
          />

          {filtered.length === 0 ? (
            <EmptyState
              icon="swap-horizontal-outline"
              title={transfers.length === 0 ? 'No transfers yet' : 'No transfers with this status'}
              message={
                transfers.length === 0
                  ? 'Transfers that involve your organisation appear here. Create and manage transfers from the PULSE CONNECT web console or wait for the other party to start one.'
                  : 'Choose another status filter to see more transfers.'
              }
              actionLabel={filter !== ALL ? 'Clear filter' : 'Refresh'}
              onAction={filter !== ALL ? () => setFilter(ALL) : () => void transfersApi.refresh()}
            />
          ) : null}

          {filtered.map(transfer => {
            const access = accessFor(transfer)
            const destination = transfer.toHospital ?? transfer.toBloodBank
            const synthetic = isSynthetic(transfer.fromBloodBank.name, transfer.toHospital?.name, transfer.toBloodBank?.name, transfer.code)
            const isBusy = busyId === transfer.id
            const itemCount = transfer.items.reduce((sum, item) => sum + 1, 0)
            return (
              <Card key={transfer.id} padding={15}>
                <View style={{ gap: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <AppText variant="bodyStrong">{transfer.code}</AppText>
                      {synthetic ? <SyntheticBadge /> : null}
                    </View>
                    <StatusBadge status={transfer.status} />
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="swap-horizontal-outline" size={18} color={c.primary} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <AppText variant="smallStrong">
                        {transfer.fromBloodBank.name} → {destination?.name ?? 'Destination not recorded'}
                      </AppText>
                      <AppText variant="caption" color="muted">
                        {transfer.fromBloodBank.district ? `${transfer.fromBloodBank.district}, ${transfer.fromBloodBank.state} · ` : ''}
                        {itemCount} unit(s) · Requested by {transfer.requestedBy.fullName} · {formatDateTime(transfer.createdAt)}
                      </AppText>
                    </View>
                  </View>

                  <View style={{ gap: 5, backgroundColor: c.surfaceMuted, borderRadius: theme.radius.sm + 2, padding: 10 }}>
                    {transfer.items.map(item => (
                      <View key={item.id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <AppText variant="small" color="secondary">
                          <AppText variant="mono" style={{ fontSize: 12 }}>
                            {item.unitCode}
                          </AppText>{' '}
                          · {bloodGroupLabel(item.bloodGroup)} · {item.componentName ?? componentLabel(item.component)}
                        </AppText>
                        <AppText variant="caption" color="muted">
                          Expires {formatDate(item.expiryDate)} · {label(item.unitStatus).toLowerCase()}
                        </AppText>
                      </View>
                    ))}
                  </View>

                  {transfer.rejectedReason ? (
                    <AppText variant="caption" color="critical" style={{ lineHeight: 16 }}>
                      Rejected: {transfer.rejectedReason}
                    </AppText>
                  ) : null}
                  {transfer.dispatchNote ? (
                    <AppText variant="caption" color="secondary" style={{ lineHeight: 16 }}>
                      Dispatch note: {transfer.dispatchNote}
                    </AppText>
                  ) : null}
                  {transfer.dispatchedAt || transfer.receivedAt ? (
                    <AppText variant="caption" color="muted">
                      {transfer.dispatchedAt ? `Dispatched ${formatDateTime(transfer.dispatchedAt)}` : ''}
                      {transfer.dispatchedAt && transfer.receivedAt ? ' · ' : ''}
                      {transfer.receivedAt ? `Received ${formatDateTime(transfer.receivedAt)}` : ''}
                    </AppText>
                  ) : null}

                  {transfer.status === 'REQUESTED' && (access.canSend || access.canReceive) ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {access.canSend ? (
                        <Button
                          label="Approve"
                          size="sm"
                          icon="checkmark-circle-outline"
                          disabled={busyId !== null}
                          loading={isBusy && confirmTarget?.kind === 'approve' && confirmTarget.transfer.id === transfer.id}
                          onPress={() => {
                            setActionError('')
                            setNotice('')
                            setConfirmTarget({ kind: 'approve', transfer })
                          }}
                        />
                      ) : null}
                      {access.canSend ? (
                        <Button
                          label="Reject"
                          size="sm"
                          variant="dangerOutline"
                          icon="close-circle-outline"
                          disabled={busyId !== null}
                          onPress={() => {
                            setActionError('')
                            setNotice('')
                            setPromptTarget({ kind: 'reject', transfer })
                          }}
                        />
                      ) : null}
                      <Button
                        label="Cancel"
                        size="sm"
                        variant="secondary"
                        icon="ban-outline"
                        disabled={busyId !== null}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setPromptTarget({ kind: 'cancel', transfer })
                        }}
                      />
                    </View>
                  ) : null}

                  {transfer.status === 'APPROVED' && access.canSend ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Button
                        label="Dispatch"
                        size="sm"
                        icon="paper-plane-outline"
                        disabled={busyId !== null}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setPromptTarget({ kind: 'dispatch', transfer })
                        }}
                      />
                      <Button
                        label="Cancel"
                        size="sm"
                        variant="secondary"
                        icon="ban-outline"
                        disabled={busyId !== null}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setPromptTarget({ kind: 'cancel', transfer })
                        }}
                      />
                    </View>
                  ) : null}

                  {transfer.status === 'DISPATCHED' && access.canReceive ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Button
                        label="Confirm receipt"
                        size="sm"
                        icon="checkmark-done-outline"
                        disabled={busyId !== null}
                        loading={isBusy && confirmTarget?.kind === 'receive' && confirmTarget.transfer.id === transfer.id}
                        onPress={() => {
                          setActionError('')
                          setNotice('')
                          setConfirmTarget({ kind: 'receive', transfer })
                        }}
                      />
                    </View>
                  ) : null}

                  {transfer.status === 'REQUESTED' && !access.canSend && !access.canReceive ? (
                    <AppText variant="caption" color="muted">
                      You can view this transfer. Only staff of the sending or receiving organisation can act on it.
                    </AppText>
                  ) : null}
                  {transfer.status === 'DISPATCHED' && !access.canReceive ? (
                    <AppText variant="caption" color="muted">
                      Waiting for the receiving facility to confirm receipt.
                    </AppText>
                  ) : null}
                  {transfer.status === 'APPROVED' && !access.canSend ? (
                    <AppText variant="caption" color="muted">
                      Approved by the sending bank. Waiting for dispatch.
                    </AppText>
                  ) : null}

                  <Divider />
                  <TransferHistory transferId={transfer.id} />
                </View>
              </Card>
            )
          })}
        </>
      ) : null}

      <Card padding={14}>
        <AppText variant="caption" color="muted" style={{ lineHeight: 17 }}>
          Transfer workflow: REQUESTED → APPROVED → DISPATCHED → RECEIVED. A requested transfer can be rejected or cancelled. An approved transfer can be cancelled by the sending bank, which returns units to available stock. Cold-chain and unit integrity checks stay with facility staff.
        </AppText>
      </Card>

      <SafetyNote>
        PULSE CONNECT tracks transfer status only. Qualified blood-bank and hospital staff confirm screening, expiry, cold-chain safety, compatibility and every issue or transfusion decision.
      </SafetyNote>

      <ConfirmSheet
        visible={confirmTarget !== null}
        title={confirmTarget?.kind === 'approve' ? 'Approve this transfer?' : 'Confirm receipt of these units?'}
        message={
          confirmTarget?.kind === 'approve'
            ? 'Approve only if the units are cleared, unexpired and ready for handover. Units move to RESERVED for this transfer. Dispatch them after handover.'
            : 'Confirm only after the units arrive and pass your local receipt checks. Units move into the receiving facility stock as TRANSFERRED. This closes the transfer as RECEIVED.'
        }
        confirmLabel={confirmTarget?.kind === 'approve' ? 'Approve transfer' : 'Confirm receipt'}
        tone="primary"
        loading={busyId !== null}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (!confirmTarget) return
          void runAction(confirmTarget.kind, confirmTarget.transfer, {})
        }}
      >
        {confirmTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">
              {confirmTarget.transfer.code} · {confirmTarget.transfer.fromBloodBank.name} →{' '}
              {(confirmTarget.transfer.toHospital ?? confirmTarget.transfer.toBloodBank)?.name ?? 'Destination not recorded'}
            </AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              {confirmTarget.transfer.items.length} unit(s): {confirmTarget.transfer.items.map(item => item.unitCode).join(', ')}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <PromptSheet
        visible={promptTarget !== null}
        title={
          promptTarget?.kind === 'reject'
            ? 'Reject this transfer?'
            : promptTarget?.kind === 'dispatch'
              ? 'Dispatch these units?'
              : 'Cancel this transfer?'
        }
        message={
          promptTarget?.kind === 'reject'
            ? 'The receiving facility sees the reason. Units stay available in the sending bank. This cannot be undone.'
            : promptTarget?.kind === 'dispatch'
              ? 'Units move to IN_TRANSIT. Add an optional handover or cold-chain note for the receiving team.'
              : 'The transfer closes as cancelled. If it was approved, held units return to available stock. This cannot be undone.'
        }
        label={promptTarget?.kind === 'reject' ? 'Reason for rejection' : promptTarget?.kind === 'dispatch' ? 'Dispatch note (optional)' : 'Reason (optional)'}
        placeholder={
          promptTarget?.kind === 'reject'
            ? 'Short reason for the sending bank'
            : promptTarget?.kind === 'dispatch'
              ? 'For example: Handed to courier at 14:30, cold chain checked'
              : 'Short reason for the record'
        }
        suggestions={promptTarget?.kind === 'reject' ? REJECT_REASONS : []}
        required={promptTarget?.kind === 'reject'}
        confirmLabel={promptTarget?.kind === 'reject' ? 'Reject transfer' : promptTarget?.kind === 'dispatch' ? 'Mark dispatched' : 'Cancel transfer'}
        tone={promptTarget?.kind === 'dispatch' ? 'primary' : 'danger'}
        loading={busyId !== null}
        onCancel={() => setPromptTarget(null)}
        onConfirm={value => {
          if (!promptTarget) return
          const target = promptTarget
          if (target.kind === 'reject') void runAction('reject', target.transfer, { reason: value })
          else if (target.kind === 'dispatch') void runAction('dispatch', target.transfer, value ? { note: value } : {})
          else void runAction('cancel', target.transfer, value ? { reason: value } : {})
        }}
      />
    </View>
  )
}

function TransferHistory({ transferId }: { transferId: string }) {
  const { theme } = useTheme()
  const c = theme.colors
  const [open, setOpen] = useState(false)
  const historyApi = useApi(() => apiFetch<{ items: TransferHistoryEntry[] }>(`/transfers/${transferId}/history`), [transferId], open)
  const items = historyApi.data?.items ?? []

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        onPress={() => setOpen(value => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={open ? 'Hide transfer history' : 'Show transfer history'}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 2 }}
      >
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={c.primary} />
        <AppText variant="smallStrong" color="primary">
          {open ? 'Hide history' : 'Show history'}
        </AppText>
      </Pressable>
      {open ? (
        <>
          {historyApi.loading && !historyApi.data ? (
            <AppText variant="caption" color="muted">
              Loading transfer history...
            </AppText>
          ) : null}
          {historyApi.error && !historyApi.data ? (
            <Banner tone="error" title="Could not load history" onRetry={historyApi.reload}>
              {errorText(historyApi.error)}
            </Banner>
          ) : null}
          {historyApi.data && items.length === 0 ? (
            <AppText variant="caption" color="muted">
              No audit history found for this transfer yet.
            </AppText>
          ) : null}
          {items.map((entry, index) => (
            <View key={`${entry.action}-${entry.createdAt}-${index}`} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.primary, marginTop: 5 }} />
              <View style={{ flex: 1 }}>
                <AppText variant="caption" color="secondary" style={{ fontFamily: 'DMSans_600SemiBold' }}>
                  {label(entry.action.replace(/^TRANSFER_/, '')).toLowerCase()}
                </AppText>
                <AppText variant="caption" color="muted">
                  {formatDateTime(entry.createdAt)}
                  {entry.actorRole ? ` · ${label(entry.actorRole).toLowerCase()}` : ' · system'}
                </AppText>
              </View>
            </View>
          ))}
        </>
      ) : null}
    </View>
  )
}
