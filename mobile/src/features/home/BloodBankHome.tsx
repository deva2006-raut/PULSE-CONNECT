import { useEffect, useState, type ComponentProps } from 'react'
import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import type { BankDashboard, BloodBankOwner } from '../../api/types'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Card } from '../../components/ui/Card'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { bloodGroupLabel, componentLabel, errorText, formatDate, isSynthetic } from '../../utils/format'

type IoniconName = ComponentProps<typeof Ionicons>['name']

export default function BloodBankHome() {
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const banksApi = useApi(() => apiFetch<{ items: BloodBankOwner[] }>('/blood-banks/mine'), [])
  const [bankId, setBankId] = useState('')
  useEffect(() => {
    const items = banksApi.data?.items ?? []
    if (items.length > 0 && !items.some(item => item.id === bankId)) setBankId(items[0]!.id)
  }, [banksApi.data, bankId])
  const dashApi = useApi(() => apiFetch<BankDashboard>(`/blood-banks/${bankId}/dashboard`), [bankId], Boolean(bankId))
  const banks = banksApi.data?.items ?? []
  const dash = dashApi.data

  if (banksApi.loading && !banksApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory & operations" subtitle="Loading your linked blood banks from the live API." />
        <LoadingState labelText="Loading linked blood banks..." />
      </View>
    )
  }
  if (banksApi.error && !banksApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory & operations" />
        <ErrorState message={errorText(banksApi.error)} onRetry={banksApi.reload} />
      </View>
    )
  }
  if (banks.length === 0) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Blood bank workspace" title="Inventory & operations" subtitle="No blood bank is linked to this account yet." />
        <EmptyState
          icon="water-outline"
          title="No linked blood bank"
          message="A blood bank admin must register the blood bank and link your account as active staff. Blood-bank registration is available in the PULSE CONNECT web console. Ask a Super Admin for help if you need access."
        />
      </View>
    )
  }

  const selected = banks.find(item => item.id === bankId) ?? banks[0]!
  const synthetic = isSynthetic(selected.name)
  const pending = selected.verificationStatus !== 'VERIFIED'
  const totals = dash?.inventory.summary.totals
  const lowStock = dash?.inventory.alerts.lowStock ?? []
  const nearExpiry = dash?.inventory.alerts.nearExpiry ?? []
  const refreshing = banksApi.refreshing || dashApi.refreshing
  const refreshAll = () => {
    void banksApi.refresh()
    if (bankId) void dashApi.refresh()
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Blood bank workspace"
        title="Inventory & operations"
        subtitle={`${selected.name} · ${selected.district}, ${selected.state}`}
        right={
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {synthetic ? <SyntheticBadge /> : null}
            <StatusBadge status={selected.verificationStatus} />
          </View>
        }
      />

      {banks.length > 1 ? (
        <SelectChips
          label="Blood bank"
          options={banks.map(item => ({ label: item.name, value: item.id }))}
          value={selected.id}
          onChange={setBankId}
        />
      ) : null}

      {pending ? (
        <Banner tone="warning" title="Facility verification is not complete">
          {selected.name} is {selected.verificationStatus.toLowerCase()}. The bank stays hidden from the verified network until a platform admin verifies it.
        </Banner>
      ) : null}

      {dashApi.error && !dash ? <ErrorState message={errorText(dashApi.error)} onRetry={dashApi.reload} /> : null}
      {dashApi.error && dash ? (
        <Banner tone="warning" title="Could not refresh dashboard" onRetry={() => void dashApi.refresh()}>
          Showing earlier loaded stock and alerts, which may be out of date. {errorText(dashApi.error)}
        </Banner>
      ) : null}
      {dashApi.loading && !dash ? <LoadingState labelText="Loading inventory dashboard..." /> : null}

      {dash && totals ? (
        <>
          <StatGrid>
            <StatCard label="Available units" value={totals.available} detail="Cleared and not expired" icon="checkmark-circle-outline" tone="success" />
            <StatCard label="Reserved units" value={totals.reserved} detail={`${dash.reservations.active} active reservation(s)`} icon="time-outline" tone="info" />
            <StatCard label="Quarantined" value={totals.quarantined} detail="Awaiting screening or review" icon="warning-outline" tone="warning" />
            <StatCard label="Expired" value={totals.expired} detail="Not available for use" icon="close-circle-outline" tone="critical" />
          </StatGrid>

          <View style={{ gap: 10 }}>
            <SectionHeader
              title="Stock alerts"
              subtitle="Low-stock and near-expiry signals from live inventory records."
              actionLabel="Open inventory"
              onAction={() => router.push('/app/inventory')}
            />
            {lowStock.length === 0 && nearExpiry.length === 0 ? (
              <Banner tone="success" title="No current stock alerts">
                No low-stock shortfalls or units near expiry in the alert window. Thresholds are shown in Inventory.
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
            {nearExpiry.slice(0, 3).map(unit => (
              <Card key={unit.unitId} variant="warning" padding={13} shadow="none">
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Ionicons name="hourglass-outline" size={18} color={c.warning} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="smallStrong" color="warning">
                      Near expiry · {unit.unitCode} · {bloodGroupLabel(unit.bloodGroup)} {componentLabel(unit.component)}
                    </AppText>
                    <AppText variant="caption" color="secondary" style={{ marginTop: 2 }}>
                      Expires {formatDate(unit.expiryDate)} · {unit.daysLeft <= 0 ? 'expires today' : `${unit.daysLeft} day(s) left`}
                    </AppText>
                  </View>
                </View>
              </Card>
            ))}
            {nearExpiry.length > 3 ? (
              <AppText variant="caption" color="muted">
                + {nearExpiry.length - 3} more near-expiry unit(s) in Inventory.
              </AppText>
            ) : null}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader title="Operational tools" subtitle="Inventory control and transfer tracking." />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {(
                [
                  { label: 'Open inventory', text: `${totals.units} total unit(s) recorded`, icon: 'file-tray-stacked-outline', href: '/app/inventory' as const },
                  { label: 'Transfers', text: `${dash.transfers.outgoingOpen} outgoing · ${dash.transfers.incomingOpen} incoming open`, icon: 'swap-horizontal-outline', href: '/app/transfers' as const },
                  { label: 'Request queue', text: 'Hospital SOS requests in view', icon: 'list-outline', href: '/app/requests' as const },
                  { label: 'Predictive intelligence', text: 'Advisory depletion and demand forecasts', icon: 'analytics-outline', href: '/app/predictive' as const },
                  { label: 'Documents', text: 'Shared patient documents', icon: 'document-text-outline', href: '/app/documents' as const },
                ] as Array<{ label: string; text: string; icon: IoniconName; href: '/app/inventory' | '/app/transfers' | '/app/requests' | '/app/predictive' | '/app/documents' }>
              ).map(item => (
                <Card key={item.label} onPress={() => router.push(item.href)} style={{ flex: 1, minWidth: 150 }} padding={14}>
                  <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 9 }}>
                    <Ionicons name={item.icon} size={18} color={c.primary} />
                  </View>
                  <AppText variant="bodyStrong">{item.label}</AppText>
                  <AppText variant="caption" color="muted" style={{ marginTop: 2 }}>
                    {item.text}
                  </AppText>
                </Card>
              ))}
            </View>
            {refreshing ? (
              <AppText variant="caption" color="muted">
                Refreshing live data...
              </AppText>
            ) : null}
          </View>
        </>
      ) : null}

      <SafetyNote>
        Inventory states come from live blood-bank records. Screening, expiry, reservation and transfer decisions stay with qualified blood-bank and hospital staff. This app never guarantees blood availability.
      </SafetyNote>
    </View>
  )
}
