import { useEffect, useState, type ComponentProps } from 'react'
import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import type { HospitalDashboard, HospitalOwner } from '../../api/types'
import { useApi } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, StatusBadge, SyntheticBadge } from '../../components/ui/States'
import { Card } from '../../components/ui/Card'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader, SectionHeader, StatCard, StatGrid } from '../../components/ui/Screen'
import { RequestCard } from '../requests/RequestCard'
import { errorText, isSynthetic } from '../../utils/format'

type IoniconName = ComponentProps<typeof Ionicons>['name']

export default function HospitalHome() {
  const { theme } = useTheme()
  const c = theme.colors
  const router = useRouter()
  const orgsApi = useApi(() => apiFetch<{ items: HospitalOwner[] }>('/hospitals/mine'), [])
  const [orgId, setOrgId] = useState('')
  useEffect(() => {
    const items = orgsApi.data?.items ?? []
    if (items.length > 0 && !items.some(item => item.id === orgId)) setOrgId(items[0]!.id)
  }, [orgsApi.data, orgId])
  const dashApi = useApi(() => apiFetch<HospitalDashboard>(`/hospitals/${orgId}/dashboard`), [orgId], Boolean(orgId))
  const orgs = orgsApi.data?.items ?? []
  const dash = dashApi.data

  const refreshAll = () => {
    void orgsApi.refresh()
    if (orgId) void dashApi.refresh()
  }

  if (orgsApi.loading && !orgsApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Hospital workspace" title="Hospital operations" subtitle="Loading your linked hospitals from the live API." />
        <LoadingState labelText="Loading linked hospitals..." />
      </View>
    )
  }
  if (orgsApi.error && !orgsApi.data) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Hospital workspace" title="Hospital operations" />
        <ErrorState message={errorText(orgsApi.error)} onRetry={orgsApi.reload} />
      </View>
    )
  }
  if (orgs.length === 0) {
    return (
      <View style={{ gap: 14 }}>
        <PageHeader eyebrow="Hospital workspace" title="Hospital operations" subtitle="No hospital is linked to this account yet." />
        <EmptyState
          icon="business-outline"
          title="No linked hospital"
          message="A hospital admin must register the hospital and link your account as active staff. Hospital registration is available in the PULSE CONNECT web console. Ask a Super Admin for help if you need access."
        />
      </View>
    )
  }

  const selected = orgs.find(item => item.id === orgId) ?? orgs[0]!
  const synthetic = isSynthetic(selected.name)
  const pending = selected.verificationStatus !== 'VERIFIED'

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Hospital workspace"
        title="Hospital operations"
        subtitle={`${selected.name} · ${selected.district}, ${selected.state}`}
        right={
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {synthetic ? <SyntheticBadge /> : null}
            <StatusBadge status={selected.verificationStatus} />
          </View>
        }
      />

      {orgs.length > 1 ? (
        <SelectChips
          label="Hospital"
          options={orgs.map(item => ({ label: item.name, value: item.id }))}
          value={selected.id}
          onChange={setOrgId}
        />
      ) : null}

      {pending ? (
        <Banner tone="warning" title="Facility verification is not complete">
          {selected.name} is {selected.verificationStatus.toLowerCase()}. Some coordination steps stay limited until a platform admin verifies the facility.
        </Banner>
      ) : null}

      {dashApi.error && !dash ? <ErrorState message={errorText(dashApi.error)} onRetry={dashApi.reload} /> : null}
      {dashApi.error && dash ? (
        <Banner tone="warning" title="Could not refresh dashboard" onRetry={() => void dashApi.refresh()}>
          Showing earlier loaded request counts, which may be out of date. {errorText(dashApi.error)}
        </Banner>
      ) : null}
      {dashApi.loading && !dash ? <LoadingState labelText="Loading hospital dashboard..." /> : null}

      {dash ? (
        <>
          <StatGrid>
            <StatCard label="Open SOS requests" value={dash.requests.open} detail="Awaiting fulfilment or closure" icon="pulse-outline" tone={dash.requests.open > 0 ? 'warning' : 'primary'} />
            <StatCard label="All requests" value={dash.requests.total} detail="Created for this hospital" icon="albums-outline" tone="navy" />
            <StatCard label="Active staff" value={`${dash.staff.active}/${dash.staff.total}`} detail="Active links in this hospital" icon="people-outline" tone="success" />
            <StatCard label="Linked blood banks" value={dash.bloodBanks.length} detail="Facilities linked to this hospital" icon="water-outline" tone="info" />
          </StatGrid>

          <View style={{ gap: 10 }}>
            <SectionHeader
              title="Incoming SOS requests"
              subtitle="Verify, start matching and coordinate each request. Final compatibility and eligibility stay with qualified staff."
              actionLabel="View all"
              onAction={() => router.push('/app/requests')}
            />
            {dash.requests.recent.length === 0 ? (
              <EmptyState
                icon="document-text-outline"
                title="No requests yet"
                message="New SOS requests for this hospital will appear here. Patients can also create a request from the mobile app."
                actionLabel="Refresh"
                onAction={() => void dashApi.refresh()}
              />
            ) : (
              dash.requests.recent.slice(0, 3).map(request => (
                <RequestCard key={request.id} request={request} onPress={() => router.push(`/app/request/${request.id}`)} />
              ))
            )}
          </View>

          <View style={{ gap: 10 }}>
            <SectionHeader title="Operational tools" subtitle="Role-specific actions for hospital staff." />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {(
                [
                  { label: 'Transfer tracking', text: 'Incoming and outgoing blood units', icon: 'swap-horizontal-outline', href: '/app/transfers' as const },
                  { label: 'Request queue', text: 'All SOS requests for this hospital', icon: 'list-outline', href: '/app/requests' as const },
                  { label: 'Verified network', text: 'Hospitals and blood banks', icon: 'business-outline', href: '/app/discover' as const },
                  { label: 'Predictive intelligence', text: 'Advisory demand and shortage forecasts', icon: 'analytics-outline', href: '/app/predictive' as const },
                  { label: 'Documents', text: 'Shared patient documents', icon: 'document-text-outline', href: '/app/documents' as const },
                ] as Array<{ label: string; text: string; icon: IoniconName; href: '/app/transfers' | '/app/requests' | '/app/discover' | '/app/predictive' | '/app/documents' }>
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
          </View>

          {dash.bloodBanks.length > 0 ? (
            <Card padding={16}>
              <SectionHeader title="Linked blood banks" subtitle="Facilities linked to this hospital." />
              <View style={{ gap: 8, marginTop: 10 }}>
                {dash.bloodBanks.map(bank => (
                  <View key={bank.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <AppText variant="small" style={{ flex: 1 }}>
                      {bank.name}
                    </AppText>
                    <StatusBadge status={bank.verificationStatus} />
                  </View>
                ))}
              </View>
            </Card>
          ) : null}
        </>
      ) : null}

      <SafetyNote>
        PULSE CONNECT supports coordination only. Hospital and blood-bank staff confirm ABO/Rh compatibility, cross-match, donor eligibility and every transfusion. Requests never guarantee blood availability.
      </SafetyNote>
    </View>
  )
}
