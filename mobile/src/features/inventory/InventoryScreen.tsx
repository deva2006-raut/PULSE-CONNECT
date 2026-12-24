import { useEffect, useMemo, useState } from 'react'
import { Platform, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { apiFetch } from '../../api/client'
import type {
  BankDashboard,
  BloodBankOwner,
  InventoryUnit,
  LowStockAlert,
  NearExpiryAlert,
  Reservation,
} from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmSheet, PromptSheet } from '../../components/ui/ConfirmSheet'
import { Sheet } from '../../components/ui/Sheet'
import { Field } from '../../components/ui/Field'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import {
  INVENTORY_STATES,
  bloodGroupLabel,
  componentLabel,
  errorText,
  formatDate,
  formatDateTime,
  isSynthetic,
  label,
} from '../../utils/format'

interface AlertsData {
  lowStock: LowStockAlert[]
  nearExpiry: NearExpiryAlert[]
  thresholds: Record<string, number>
  withinDays: number
}

interface InventoryData {
  units: InventoryUnit[]
  alerts: AlertsData
  reservations: Reservation[]
  dashboard: BankDashboard
}

const ALL = 'ALL'
const STATE_OPTIONS = [
  { label: 'All', value: ALL },
  ...INVENTORY_STATES.map(state => ({ label: label(state).toLowerCase(), value: state })),
]
const FILTER_LABELS: Record<string, string> = Object.fromEntries(STATE_OPTIONS.map(option => [option.value, option.label]))
const QUARANTINE_REASONS = ['Screening pending', 'Temperature excursion', 'Visual inspection concern', 'Suspected contamination']
const DISCARD_REASONS = ['Failed screening', 'Expired unit', 'Contaminated unit', 'Damaged bag']
const SCREENING_OPTIONS = [
  { label: 'Passed', value: 'PASSED', tone: 'success' as const },
  { label: 'Not required', value: 'NOT_REQUIRED' },
  { label: 'Failed', value: 'FAILED', tone: 'critical' as const },
]

type ConfirmTarget =
  | { kind: 'reserve'; unit: InventoryUnit }
  | { kind: 'release' | 'fulfill'; reservation: Reservation }

export default function InventoryScreen() {
  const { hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const canRead = hasPermission('inventory.read')
  const canManage = hasPermission('inventory.manage')
  const banksApi = useApi(() => apiFetch<{ items: BloodBankOwner[] }>('/blood-banks/mine'), [])
  const banks = banksApi.data?.items ?? []
  const [bankId, setBankId] = useState('')
  useEffect(() => {
    if (banks.length > 0 && !banks.some(item => item.id === bankId)) setBankId(banks[0]!.id)
  }, [banks, bankId])

  const dataApi = useApi<InventoryData>(
    async () => {
      const base = `/blood-banks/${bankId}/inventory`
      const [unitsResponse, alertsResponse, reservationsResponse, dashboard] = await Promise.all([
        apiFetch<{ items: InventoryUnit[] }>(`${base}?limit=100`),
        apiFetch<AlertsData>(`${base}/alerts?withinDays=3`),
        apiFetch<{ items: Reservation[] }>(`${base}/reservations?status=ACTIVE&limit=25`),
        apiFetch<BankDashboard>(`/blood-banks/${bankId}/dashboard`),
      ])
      return {
        units: unitsResponse.items,
        alerts: alertsResponse,
        reservations: reservationsResponse.items,
        dashboard,
      }
    },
    [bankId],
    Boolean(bankId) && canRead,
  )

  const [filter, setFilter] = useState(ALL)
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null)
  const [reasonTarget, setReasonTarget] = useState<{ kind: 'quarantine' | 'discard'; unit: InventoryUnit } | null>(null)
  const [screeningUnit, setScreeningUnit] = useState<InventoryUnit | null>(null)
  const [screeningStatus, setScreeningStatus] = useState('PASSED')
  const [screeningNote, setScreeningNote] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const data = dataApi.data
  const selected = banks.find(item => item.id === bankId) ?? banks[0] ?? null
  const units = useMemo(() => data?.units ?? [], [data])
  const filteredUnits = useMemo(
    () => (filter === ALL ? units : units.filter(unit => unit.status === filter)),
    [units, filter],
  )
  const lowStock = data?.alerts.lowStock ?? []
  const nearExpiry = data?.alerts.nearExpiry ?? []
  const reservations = data?.reservations ?? []
  const totals = data?.dashboard.inventory.summary.totals

  const refresh = () => {
    void banksApi.refresh()
    if (bankId && canRead) void dataApi.refresh()
  }

  async function runAction(
    key: string,
    path: string,
    body: Record<string, unknown>,
    successMessage: string,
    close: () => void,
  ) {
    if (!bankId) return
    setBusyKey(key)
    setActionError('')
    setNotice('')
    try {
      await apiFetch(`/blood-banks/${bankId}/inventory${path}`, { method: 'POST', body })
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      close()
      setNotice(successMessage)
      await dataApi.refresh()
    } catch (err) {
      setActionError(errorText(err))
      close()
    } finally {
      setBusyKey(null)
    }
  }

  if (banksApi.loading && !banksApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory" subtitle="Loading your linked blood banks from the live API." />
        <LoadingState labelText="Loading linked blood banks..." />
      </View>
    )
  }
  if (banksApi.error && !banksApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory" />
        <ErrorState message={errorText(banksApi.error)} onRetry={banksApi.reload} />
      </View>
    )
  }
  if (banks.length === 0) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory" subtitle="No blood bank is linked to this account yet." />
        <EmptyState
          icon="water-outline"
          title="No linked blood bank"
          message="A blood bank admin must register the blood bank and link your account as active staff. Blood-bank registration is available in the PULSE CONNECT web console."
        />
      </View>
    )
  }
  if (!canRead) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory" />
        <EmptyState
          icon="lock-closed-outline"
          title="Inventory access needed"
          message="This account does not have permission to read blood-bank inventory (inventory.read). Ask a Super Admin for the right role."
          actionLabel="Open account"
          onAction={() => router.push('/app/account')}
        />
      </View>
    )
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Blood bank workspace"
        title="Inventory"
        subtitle={selected ? `${selected.name} · ${selected.district}, ${selected.state}` : 'Stock, alerts and reservations.'}
        right={
          selected ? (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {isSynthetic(selected.name) ? <SyntheticBadge /> : null}
              <StatusBadge status={selected.verificationStatus} />
            </View>
          ) : null
        }
      />

      {banks.length > 1 ? (
        <SelectChips label="Blood bank" options={banks.map(item => ({ label: item.name, value: item.id }))} value={bankId} onChange={setBankId} />
      ) : null}

      {selected && selected.verificationStatus !== 'VERIFIED' ? (
        <Banner tone="warning" title="Facility verification is not complete">
          {selected.name} is {selected.verificationStatus.toLowerCase()}. Inventory actions stay scoped to your facility, and the bank is hidden from the verified network until review.
        </Banner>
      ) : null}

      {notice ? (
        <Banner tone="success" title="Inventory updated">
          {notice}
        </Banner>
      ) : null}
      {actionError ? <Banner tone="error" title="Inventory action failed">{actionError}</Banner> : null}
      {dataApi.error && data ? (
        <Banner tone="warning" title="Could not refresh inventory" onRetry={() => void dataApi.refresh()}>
          Showing earlier loaded stock, reservations and alerts, which may be out of date. {errorText(dataApi.error)}
        </Banner>
      ) : null}
      {dataApi.error && !data ? <ErrorState message={errorText(dataApi.error)} onRetry={dataApi.reload} /> : null}
      {dataApi.loading && !data && bankId ? <LoadingState labelText="Loading inventory, alerts and reservations..." /> : null}

      {data && totals ? (
        <>
          <StatGrid>
            <StatCard label="Available" value={totals.available} detail="Cleared and unexpired" icon="checkmark-circle-outline" tone="success" />
            <StatCard label="Reserved" value={totals.reserved} detail={`${reservations.length} active reservation(s)`} icon="time-outline" tone="info" />
            <StatCard label="Quarantined" value={totals.quarantined} detail="Awaiting screening or review" icon="warning-outline" tone="warning" />
            <StatCard label="Expired / other" value={`${totals.expired} / ${totals.other}`} detail={`${totals.units} total unit(s) recorded`} icon="close-circle-outline" tone={totals.expired > 0 ? 'critical' : 'muted'} />
          </StatGrid>

          <View style={{ gap: 10 }}>
            <SectionHeader
              title="Stock alerts"
              subtitle={`Low-stock thresholds and units that expire within ${data.alerts.withinDays} days.`}
              actionLabel="Refresh"
              onAction={refresh}
            />
            {lowStock.length === 0 && nearExpiry.length === 0 ? (
              <Banner tone="success" title="No current stock alerts">
                No low-stock shortfalls or near-expiry units in the alert window. Alerts use live stock and the configured thresholds.
              </Banner>
            ) : null}
            {lowStock.map(alert => (
              <Card key={`low-${alert.component}`} variant="warning" padding={13} shadow="none">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Ionicons name="trending-down-outline" size={18} color={c.warning} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="smallStrong" color="warning">
                      Low stock · {componentLabel(alert.component)}
                    </AppText>
                    <AppText variant="caption" color="secondary" style={{ marginTop: 2 }}>
                      {alert.availableUnits} available against a threshold of {alert.threshold}. Shortfall: {alert.shortfall} unit(s).
                    </AppText>
                  </View>
                </View>
              </Card>
            ))}
            {nearExpiry.map(unit => (
              <Card key={unit.unitId} variant="warning" padding={13} shadow="none">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Ionicons name="hourglass-outline" size={18} color={c.warning} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="smallStrong" color="warning">
                      Near expiry · {unit.unitCode} · {bloodGroupLabel(unit.bloodGroup)} {componentLabel(unit.component)}
                    </AppText>
                    <AppText variant="caption" color="secondary" style={{ marginTop: 2 }}>
                      Expires {formatDate(unit.expiryDate)} · {unit.daysLeft <= 0 ? 'expires today' : `${unit.daysLeft} day(s) left`} · Status {label(unit.status).toLowerCase()}
                    </AppText>
                  </View>
                </View>
              </Card>
            ))}
            {nearExpiry.length > 0 ? (
              <AppText variant="caption" color="muted">
                Near-expiry units stay unavailable for issue when their expiry date passes. Record screening, reserve, quarantine or discard from the unit list below.
              </AppText>
            ) : null}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader title="Active reservations" subtitle="Reserved units held for requests or waiting for issue. Release frees the unit; fulfill marks it issued." />
            {reservations.length === 0 ? (
              <EmptyState
                icon="time-outline"
                title="No active reservations"
                message="Reserve an available unit below to hold it. Active reservations appear here with their expiry time."
              />
            ) : (
              reservations.map(reservation => (
                <Card key={reservation.id} padding={14}>
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <AppText variant="bodyStrong">
                        {reservation.unitCode} · {bloodGroupLabel(reservation.bloodGroup)} · {reservation.componentName ?? componentLabel(reservation.component)}
                      </AppText>
                      <StatusBadge status={reservation.status} />
                    </View>
                    <AppText variant="caption" color="secondary">
                      Holds until {formatDateTime(reservation.expiresAt)}
                      {reservation.requestId ? ` · Linked request ${reservation.requestId.slice(0, 8)}…` : ''}
                      {reservation.notes ? ` · ${reservation.notes}` : ''}
                    </AppText>
                    {canManage ? (
                      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        <Button
                          label="Release"
                          size="sm"
                          variant="secondary"
                          icon="arrow-undo-outline"
                          disabled={busyKey !== null}
                          onPress={() => {
                            setActionError('')
                            setNotice('')
                            setConfirmTarget({ kind: 'release', reservation })
                          }}
                        />
                        <Button
                          label="Fulfill (issue)"
                          size="sm"
                          variant="primary"
                          icon="checkmark-done-outline"
                          disabled={busyKey !== null}
                          onPress={() => {
                            setActionError('')
                            setNotice('')
                            setConfirmTarget({ kind: 'fulfill', reservation })
                          }}
                        />
                      </View>
                    ) : null}
                  </View>
                </Card>
              ))
            )}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader title="Inventory units" subtitle={`${units.length} unit(s) loaded from live records. ${canManage ? 'Manager actions need confirmation.' : 'Your role can view stock only.'}`} />
            <SelectChips
              options={STATE_OPTIONS}
              value={filter}
              onChange={setFilter}
              helper={`Showing ${filteredUnits.length} of ${units.length} units for "${FILTER_LABELS[filter] ?? filter}".`}
            />
            {filteredUnits.length === 0 ? (
              <EmptyState
                icon="file-tray-outline"
                title={units.length === 0 ? 'No inventory units yet' : 'No units with this status'}
                message={
                  units.length === 0
                    ? 'Inventory units recorded by this blood bank appear here. Units come from the live blood-bank stock system.'
                    : 'Choose another status filter to see more units.'
                }
                actionLabel={filter !== ALL ? 'Clear filter' : undefined}
                onAction={filter !== ALL ? () => setFilter(ALL) : undefined}
              />
            ) : null}
            {filteredUnits.map(unit => {
              const isBusy = busyKey !== null && busyKey.includes(unit.id)
              return (
                <Card key={unit.id} padding={14}>
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <AppText variant="mono" style={{ fontSize: 13 }}>
                          {unit.unitCode}
                        </AppText>
                        <StatusBadge status={unit.status} />
                        <StatusBadge status={unit.screeningStatus} labelText={`Screening: ${label(unit.screeningStatus).toLowerCase()}`} />
                      </View>
                      <AppText variant="bodyStrong">
                        {bloodGroupLabel(unit.bloodGroup)} · {unit.componentName || componentLabel(unit.component)}
                      </AppText>
                    </View>
                    <AppText variant="small" color="secondary">
                      Expires {formatDate(unit.expiryDate)} ·{' '}
                      {unit.isExpired || unit.daysToExpiry < 0
                        ? 'expired'
                        : unit.daysToExpiry === 0
                          ? 'expires today'
                          : `${unit.daysToExpiry} day(s) to expiry`}
                      {unit.storageLocation ? ` · Stored at ${unit.storageLocation}` : ''}
                    </AppText>
                    {unit.activeReservationId ? (
                      <AppText variant="caption" color="info">
                        Active reservation {unit.activeReservationId.slice(0, 8)}… · manage it in Active reservations above.
                      </AppText>
                    ) : null}
                    {canManage ? (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
                        {unit.status === 'AVAILABLE' ? (
                          <>
                            <Button
                              label="Reserve"
                              size="sm"
                              icon="bookmark-outline"
                              disabled={busyKey !== null || unit.isExpired}
                              loading={isBusy && busyKey === `reserve-${unit.id}`}
                              onPress={() => {
                                setActionError('')
                                setNotice('')
                                setConfirmTarget({ kind: 'reserve', unit })
                              }}
                            />
                            <Button
                              label="Quarantine"
                              size="sm"
                              variant="secondary"
                              icon="warning-outline"
                              disabled={busyKey !== null || unit.isExpired}
                              onPress={() => {
                                setActionError('')
                                setNotice('')
                                setReasonTarget({ kind: 'quarantine', unit })
                              }}
                            />
                          </>
                        ) : null}
                        {unit.status === 'QUARANTINED' ? (
                          <Button
                            label="Record screening"
                            size="sm"
                            icon="flask-outline"
                            disabled={busyKey !== null}
                            onPress={() => {
                              setActionError('')
                              setNotice('')
                              setScreeningStatus(unit.screeningStatus === 'FAILED' ? 'FAILED' : 'PASSED')
                              setScreeningNote('')
                              setScreeningUnit(unit)
                            }}
                          />
                        ) : null}
                        {unit.status === 'QUARANTINED' || unit.status === 'EXPIRED' ? (
                          <Button
                            label="Discard"
                            size="sm"
                            variant="dangerOutline"
                            icon="trash-outline"
                            disabled={busyKey !== null}
                            onPress={() => {
                              setActionError('')
                              setNotice('')
                              setReasonTarget({ kind: 'discard', unit })
                            }}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                </Card>
              )
            })}
            {!canManage ? (
              <Banner tone="info" title="View-only inventory">
                Your account can view inventory but cannot change units. Inventory changes need the inventory.manage permission.
              </Banner>
            ) : null}
          </View>
        </>
      ) : null}

      <Card padding={14}>
        <AppText variant="caption" color="muted" style={{ lineHeight: 17 }}>
          Uploaded data stays inside your blood bank. Network availability shows aggregate cleared units only. Quarantine locks a unit out of matching and transfers until screening and release.
        </AppText>
      </Card>

      <SafetyNote>
        Inventory states come from live blood-bank records. Screening, expiry, reservation, issue and discard decisions stay with qualified blood-bank staff and follow your local standard operating procedures.
      </SafetyNote>

      <ConfirmSheet
        visible={confirmTarget !== null}
        title={
          confirmTarget?.kind === 'reserve'
            ? 'Reserve this unit?'
            : confirmTarget?.kind === 'release'
              ? 'Release this reservation?'
              : 'Fulfill and issue this unit?'
        }
        message={
          confirmTarget?.kind === 'reserve'
            ? 'The unit moves to RESERVED for up to 24 hours by default. It cannot be reserved or transferred twice. Release it from Active reservations if plans change.'
            : confirmTarget?.kind === 'release'
              ? 'The reservation closes as released and the unit returns to AVAILABLE stock.'
              : 'The reservation closes as fulfilled and the unit status becomes ISSUED. It leaves available stock. Confirm this matches the issue record.'
        }
        confirmLabel={confirmTarget?.kind === 'reserve' ? 'Reserve unit' : confirmTarget?.kind === 'release' ? 'Release unit' : 'Fulfill and issue'}
        tone={confirmTarget?.kind === 'fulfill' ? 'primary' : 'primary'}
        loading={busyKey !== null}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (!confirmTarget || !bankId) return
          if (confirmTarget.kind === 'reserve') {
            const unit = confirmTarget.unit
            void runAction(
              `reserve-${unit.id}`,
              `/units/${unit.id}/reserve`,
              {},
              `Unit ${unit.unitCode} is reserved. Manage it from Active reservations.`,
              () => setConfirmTarget(null),
            )
          } else {
            const reservation = confirmTarget.reservation
            const kind = confirmTarget.kind
            void runAction(
              `${kind}-${reservation.id}`,
              `/reservations/${reservation.id}/${kind}`,
              {},
              kind === 'release'
                ? `Reservation for ${reservation.unitCode} released. The unit is available again.`
                : `Reservation for ${reservation.unitCode} fulfilled. The unit is now marked issued.`,
              () => setConfirmTarget(null),
            )
          }
        }}
      >
        {confirmTarget?.kind === 'reserve' ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">
              {confirmTarget.unit.unitCode} · {bloodGroupLabel(confirmTarget.unit.bloodGroup)} · {confirmTarget.unit.componentName}
            </AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              Expires {formatDate(confirmTarget.unit.expiryDate)} · Screening {label(confirmTarget.unit.screeningStatus).toLowerCase()}
            </AppText>
          </Card>
        ) : confirmTarget ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">
              {confirmTarget.reservation.unitCode} · {bloodGroupLabel(confirmTarget.reservation.bloodGroup)} · {confirmTarget.reservation.componentName ?? componentLabel(confirmTarget.reservation.component)}
            </AppText>
            <AppText variant="caption" color="secondary" style={{ marginTop: 3 }}>
              Holds until {formatDateTime(confirmTarget.reservation.expiresAt)}
            </AppText>
          </Card>
        ) : null}
      </ConfirmSheet>

      <PromptSheet
        visible={reasonTarget !== null}
        title={reasonTarget?.kind === 'quarantine' ? `Quarantine ${reasonTarget.unit.unitCode}?` : `Discard ${reasonTarget?.unit.unitCode ?? 'unit'}?`}
        message={
          reasonTarget?.kind === 'quarantine'
            ? 'A quarantined unit leaves available stock and cannot be reserved or transferred. Record the reason for the audit log.'
            : 'Discarding is final. The unit leaves all stock lists and cannot be used again. Record the reason for the audit log.'
        }
        label="Reason"
        placeholder="Short reason for the record"
        suggestions={reasonTarget?.kind === 'quarantine' ? QUARANTINE_REASONS : DISCARD_REASONS}
        required
        confirmLabel={reasonTarget?.kind === 'quarantine' ? 'Quarantine unit' : 'Discard unit'}
        tone="danger"
        loading={busyKey !== null}
        onCancel={() => setReasonTarget(null)}
        onConfirm={value => {
          if (!reasonTarget) return
          const target = reasonTarget
          const action = target.kind
          void runAction(
            `${action}-${target.unit.id}`,
            `/units/${target.unit.id}/${action}`,
            { reason: value },
            action === 'quarantine'
              ? `Unit ${target.unit.unitCode} quarantined. It is locked out of available stock.`
              : `Unit ${target.unit.unitCode} discarded. It is no longer part of stock.`,
            () => setReasonTarget(null),
          )
        }}
      />

      <Sheet
        visible={screeningUnit !== null}
        onClose={busyKey !== null ? () => undefined : () => setScreeningUnit(null)}
        title={`Record screening${screeningUnit ? ` · ${screeningUnit.unitCode}` : ''}`}
        subtitle={
          screeningUnit
            ? `Current screening status: ${label(screeningUnit.screeningStatus).toLowerCase()}. Passed or Not required releases the unit to AVAILABLE when it is not expired. Failed keeps it quarantined.`
            : undefined
        }
        footer={
          <View style={{ flexDirection: 'row', gap: 10, paddingTop: 4 }}>
            <Button label="Cancel" variant="secondary" onPress={() => setScreeningUnit(null)} disabled={busyKey !== null} style={{ flex: 1 }} />
            <Button
              label="Save screening"
              onPress={() => {
                if (!screeningUnit) return
                const unit = screeningUnit
                const status = screeningStatus
                void runAction(
                  `screen-${unit.id}`,
                  `/units/${unit.id}/screening`,
                  { screeningStatus: status, ...(screeningNote.trim() ? { note: screeningNote.trim() } : {}) },
                  status === 'FAILED'
                    ? `Screening recorded as failed for ${unit.unitCode}. The unit stays quarantined.`
                    : `Screening recorded for ${unit.unitCode}. The unit returns to available stock if it is not expired.`,
                  () => setScreeningUnit(null),
                )
              }}
              loading={busyKey !== null}
              style={{ flex: 1 }}
            />
          </View>
        }
      >
        {screeningUnit ? (
          <Card variant="muted" shadow="none" padding={12}>
            <AppText variant="smallStrong">
              {bloodGroupLabel(screeningUnit.bloodGroup)} · {screeningUnit.componentName} · Expires {formatDate(screeningUnit.expiryDate)}
            </AppText>
          </Card>
        ) : null}
        <SelectChips
          label="Screening result"
          options={SCREENING_OPTIONS}
          value={screeningStatus}
          onChange={setScreeningStatus}
          helper="Failed units stay quarantined and can be discarded with a reason."
        />
        <Field
          label="Screening note"
          optional
          value={screeningNote}
          onChangeText={setScreeningNote}
          placeholder="For example: NAT and serology passed"
          multiline
          maxLength={300}
        />
      </Sheet>
    </View>
  )
}
