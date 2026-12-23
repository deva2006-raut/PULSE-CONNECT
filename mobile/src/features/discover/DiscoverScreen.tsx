import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { apiFetch } from '../../api/client'
import type { HospitalPublic, NetworkFacility } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Card } from '../../components/ui/Card'
import { Field } from '../../components/ui/Field'
import { PageHeader, SectionHeader } from '../../components/ui/Screen'
import { bloodGroupLabel, componentLabel, errorText, formatDateTime, isSynthetic, label } from '../../utils/format'

export default function DiscoverScreen() {
  const { hasPermission } = useAuth()
  const { theme } = useTheme()
  const c = theme.colors
  const canSeeBanks = hasPermission('transfers.manage')
  const hospitalsApi = useApi(() => apiFetch<{ items: HospitalPublic[] }>('/hospitals?limit=50'), [])
  const networkApi = useApi(
    () => apiFetch<{ items: NetworkFacility[]; generatedAt: string }>('/network/availability?kind=BLOOD_BANK&limit=50'),
    [],
    canSeeBanks,
  )
  const [search, setSearch] = useState('')
  const [stateFilter, setStateFilter] = useState('ALL')

  const hospitals = hospitalsApi.data?.items ?? []
  const banks = (networkApi.data?.items ?? []).filter(item => item.kind === 'BLOOD_BANK')

  const states = useMemo(() => {
    const values = new Set<string>()
    hospitals.forEach(item => values.add(item.state))
    banks.forEach(item => values.add(item.state))
    return [...values].sort((a, b) => a.localeCompare(b))
  }, [hospitals, banks])

  const term = search.trim().toLowerCase()
  const matches = (values: Array<string | null | undefined>) =>
    (!term || values.some(value => (value ?? '').toLowerCase().includes(term))) &&
    (stateFilter === 'ALL' || values.includes(stateFilter) || values.some(value => (value ?? '').toLowerCase() === stateFilter.toLowerCase()))

  const filteredHospitals = hospitals.filter(item => matches([item.name, item.city, item.district, item.state, item.type]))
  const filteredBanks = banks.filter(item => matches([item.name, item.city, item.district, item.state]))
  const refreshing = hospitalsApi.refreshing || networkApi.refreshing
  const refreshAll = () => {
    void hospitalsApi.refresh()
    if (canSeeBanks) void networkApi.refresh()
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Verified network"
        title="Discover facilities"
        subtitle="Find verified hospitals and see aggregate blood-bank availability. Only verified facilities appear in these lists."
      />

      <Field
        label="Search the verified network"
        value={search}
        onChangeText={setSearch}
        placeholder="Facility name, city or district"
        icon="search-outline"
        helper="Search works on the verified facilities loaded from the live API."
      />
      {states.length > 1 ? (
        <Field
          label="Filter by state"
          value={stateFilter === 'ALL' ? '' : stateFilter}
          onChangeText={text => {
            const next = states.find(item => item.toLowerCase() === text.trim().toLowerCase())
            setStateFilter(text.trim() === '' || !next ? 'ALL' : next)
          }}
          placeholder="Type a state name to filter, or clear to show all"
          icon="location-outline"
          helper={stateFilter === 'ALL' ? `Showing all states · ${states.length} state(s) in the loaded list.` : `Filtering by ${stateFilter}. Clear the field to remove the filter.`}
        />
      ) : null}

      {refreshing ? (
        <AppText variant="caption" color="muted">
          Refreshing verified facilities...
        </AppText>
      ) : null}

      <View style={{ gap: 10 }}>
        <SectionHeader
          title="Verified hospitals"
          subtitle="Hospitals reviewed and verified by the PULSE CONNECT platform."
          actionLabel="Refresh"
          onAction={refreshAll}
        />
        {hospitalsApi.error && !hospitalsApi.data ? <ErrorState message={errorText(hospitalsApi.error)} onRetry={hospitalsApi.reload} /> : null}
        {hospitalsApi.error && hospitalsApi.data ? (
          <Banner tone="warning" title="Could not refresh hospitals" onRetry={() => void hospitalsApi.refresh()}>
            {errorText(hospitalsApi.error)}
          </Banner>
        ) : null}
        {hospitalsApi.loading && !hospitalsApi.data ? <LoadingState labelText="Loading verified hospitals..." /> : null}
        {hospitalsApi.data && filteredHospitals.length === 0 ? (
          <EmptyState
            icon="business-outline"
            title={hospitals.length === 0 ? 'No verified hospitals yet' : 'No hospital matches your search'}
            message={
              hospitals.length === 0
                ? 'Verified hospitals appear here after a platform admin reviews and verifies their registration.'
                : 'Change the search text or clear the state filter to see more hospitals.'
            }
            actionLabel={term || stateFilter !== 'ALL' ? 'Clear search' : undefined}
            onAction={
              term || stateFilter !== 'ALL'
                ? () => {
                    setSearch('')
                    setStateFilter('ALL')
                  }
                : undefined
            }
          />
        ) : null}
        {filteredHospitals.map(hospital => (
          <Card key={hospital.id} padding={14} accessibilityLabel={`Verified hospital ${hospital.name}`}>
            <View style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
              <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="business-outline" size={19} color={c.primary} />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <AppText variant="bodyStrong" style={{ flexShrink: 1 }}>
                    {hospital.name}
                  </AppText>
                  {isSynthetic(hospital.name) ? <SyntheticBadge /> : null}
                </View>
                <AppText variant="small" color="secondary">
                  {label(hospital.type).toLowerCase()} · {hospital.city}, {hospital.district}, {hospital.state}
                </AppText>
                <View style={{ flexDirection: 'row', marginTop: 3 }}>
                  <StatusBadge status="VERIFIED" labelText="Verified facility" />
                </View>
              </View>
            </View>
          </Card>
        ))}
      </View>

      <View style={{ gap: 10 }}>
        <SectionHeader
          title="Blood bank availability"
          subtitle="Aggregate available units from verified blood banks. Totals can change at any time."
        />
        {!canSeeBanks ? (
          <Banner tone="info" title="Blood-bank availability is limited to staff accounts">
            Aggregate blood-bank availability is visible to hospital and blood-bank staff accounts. You can still use the verified hospital directory. Hospital staff can check availability and arrange transfers for you.
          </Banner>
        ) : null}
        {canSeeBanks && networkApi.error && !networkApi.data ? <ErrorState message={errorText(networkApi.error)} onRetry={networkApi.reload} /> : null}
        {canSeeBanks && networkApi.error && networkApi.data ? (
          <Banner tone="warning" title="Could not refresh blood-bank availability" onRetry={() => void networkApi.refresh()}>
            {errorText(networkApi.error)}
          </Banner>
        ) : null}
        {canSeeBanks && networkApi.loading && !networkApi.data ? <LoadingState labelText="Loading verified blood-bank availability..." /> : null}
        {canSeeBanks && networkApi.data && filteredBanks.length === 0 ? (
          <EmptyState
            icon="water-outline"
            title={banks.length === 0 ? 'No verified blood banks with stock' : 'No blood bank matches your search'}
            message={
              banks.length === 0
                ? 'Verified blood banks appear here after platform review. Availability counts come from live inventory.'
                : 'Change the search text or clear the state filter to see more blood banks.'
            }
          />
        ) : null}
        {canSeeBanks
          ? filteredBanks.map(bank => {
              const entries = bank.availability
              return (
                <Card key={bank.id} padding={14}>
                  <View style={{ gap: 9 }}>
                    <View style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
                      <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: c.infoSoft, alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name="water-outline" size={19} color={c.info} />
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <AppText variant="bodyStrong" style={{ flexShrink: 1 }}>
                            {bank.name}
                          </AppText>
                          {isSynthetic(bank.name) ? <SyntheticBadge /> : null}
                        </View>
                        <AppText variant="small" color="secondary">
                          {bank.city}, {bank.district}, {bank.state}
                        </AppText>
                        <View style={{ flexDirection: 'row', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
                          <StatusBadge status="VERIFIED" labelText="Verified blood bank" />
                          <StatusBadge status={bank.availableUnits > 0 ? 'AVAILABLE' : 'UNAVAILABLE'} labelText={`${bank.availableUnits} available unit(s)`} />
                        </View>
                      </View>
                    </View>
                    {entries.length === 0 ? (
                      <AppText variant="caption" color="muted">
                        No cleared, unexpired units are available in this bank right now. Availability can change after new donations or reservations.
                      </AppText>
                    ) : (
                      <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingTop: 9, gap: 5 }}>
                        <AppText variant="caption" color="muted">
                          Available stock by component and blood group
                        </AppText>
                        {entries.map(entry => (
                          <View key={`${entry.component}-${entry.bloodGroup}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                            <AppText variant="small" color="secondary">
                              {bloodGroupLabel(entry.bloodGroup)} · {componentLabel(entry.component)}
                            </AppText>
                            <AppText variant="smallStrong">{entry.availableUnits} unit(s)</AppText>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                </Card>
              )
            })
          : null}
        {canSeeBanks && networkApi.data ? (
          <AppText variant="caption" color="muted">
            Availability generated at {formatDateTime(networkApi.data.generatedAt)} from live records. This view does not reserve or guarantee blood. Contact the facility or coordinate a transfer through staff.
          </AppText>
        ) : null}
      </View>

      <SafetyNote>
        Verified facility listings do not guarantee blood availability or clinical outcomes. Contact the facility directly in an emergency. Final compatibility, eligibility and transfusion decisions stay with qualified hospital and blood-bank staff.
      </SafetyNote>
    </View>
  )
}
