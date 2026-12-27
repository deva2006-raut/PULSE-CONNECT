import { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { apiFetch } from '../../api/client'
import type { HospitalOwner, SosRequest } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { useApi } from '../../hooks/useApi'
import { useRealtime } from '../../realtime/RealtimeContext'
import { AppText } from '../../components/ui/AppText'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote, SyntheticBadge } from '../../components/ui/States'
import { Button } from '../../components/ui/Button'
import { SelectChips } from '../../components/ui/SelectChips'
import { PageHeader } from '../../components/ui/Screen'
import MatchesPanel from '../donor/MatchesPanel'
import { RequestCard } from './RequestCard'
import { CLOSED_REQUEST_STATUSES, REQUEST_STATUSES, errorText, label } from '../../utils/format'

const ALL = 'ALL'
const STATUS_OPTIONS = [
  { label: 'All', value: ALL },
  ...REQUEST_STATUSES.map(status => ({ label: label(status).toLowerCase(), value: status })),
]
const FILTER_LABELS: Record<string, string> = Object.fromEntries(STATUS_OPTIONS.map(option => [option.value, option.label]))

export default function RequestsScreen() {
  const { workspace } = useAuth()
  if (workspace === 'donor') return <DonorRequests />
  if (workspace === 'hospital') return <HospitalRequests />
  return <PersonalRequests />
}

function DonorRequests() {
  return (
    <View style={{ gap: 14 }}>
      <PageHeader
        eyebrow="Donor workspace"
        title="Emergency requests"
        subtitle="Accept or decline each invitation. The hospital coordinator sees your response, not your exact location."
      />
      <MatchesPanel title="Your invitations" />
      <SafetyNote>
        Accepting a request shows your willingness to help. Qualified hospital and blood-bank staff still confirm donor eligibility, compatibility and every donation.
      </SafetyNote>
    </View>
  )
}

function PersonalRequests() {
  const { user, workspace } = useAuth()
  const router = useRouter()
  const canCreate = Boolean(user?.permissions.includes('requests.create'))
  const isAdmin = workspace === 'admin'
  const realtime = useRealtime()
  const requestsApi = useApi(() => apiFetch<{ items: SosRequest[] }>('/requests?limit=25'), [realtime.revision])
  const [filter, setFilter] = useState(ALL)
  const items = requestsApi.data?.items ?? []
  const openCount = items.filter(item => !CLOSED_REQUEST_STATUSES.includes(item.status)).length
  const filtered = useMemo(
    () => (filter === ALL ? items : items.filter(item => item.status === filter)),
    [items, filter],
  )
  const hasSynthetic = items.some(item => item.patientName.includes('[DEMO]') || item.hospital.name.includes('[DEMO]') || item.code.startsWith('DEMO'))

  return (
    <View style={{ gap: 14 }}>
      <PageHeader
        eyebrow={isAdmin ? 'Platform admin' : 'Patient workspace'}
        title={isAdmin ? 'All requests' : 'My requests'}
        subtitle={
          isAdmin
            ? 'Read-only view of SOS requests across the network. Facility staff verify and coordinate.'
            : 'Follow every request from verification to fulfilment. Tap a request for the timeline.'
        }
        right={
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {hasSynthetic ? <SyntheticBadge labelText="Includes synthetic demo records" /> : null}
            {canCreate && !isAdmin ? <Button label="New SOS" icon="add" size="sm" onPress={() => router.push('/app/sos')} /> : null}
          </View>
        }
      />

      {requestsApi.error && !requestsApi.data ? <ErrorState message={errorText(requestsApi.error)} onRetry={requestsApi.reload} /> : null}
      {requestsApi.error && requestsApi.data ? (
        <Banner tone="warning" title="Could not refresh requests" onRetry={() => void requestsApi.refresh()}>
          Showing earlier loaded requests, which may be out of date. {errorText(requestsApi.error)}
        </Banner>
      ) : null}

      {requestsApi.loading && !requestsApi.data ? (
        <LoadingState labelText="Loading requests..." />
      ) : (
        <>
          {requestsApi.data ? (
            <SelectChips
              options={STATUS_OPTIONS}
              value={filter}
              onChange={setFilter}
              helper={`${items.length} request(s) loaded · ${openCount} open · showing ${filtered.length} for "${FILTER_LABELS[filter] ?? filter}".`}
            />
          ) : null}
          {requestsApi.data && filtered.length === 0 ? (
            <EmptyState
              icon="document-text-outline"
              title={items.length === 0 ? 'No requests yet' : 'No requests with this status'}
              message={
                items.length === 0
                  ? 'When you create a PULSE SOS, it will appear here with its live status and timeline.'
                  : 'Choose another status filter, or create a new request if you need blood urgently.'
              }
              actionLabel={items.length === 0 && canCreate && !isAdmin ? 'Create PULSE SOS' : filter !== ALL ? 'Clear filter' : undefined}
              onAction={items.length === 0 && canCreate && !isAdmin ? () => router.push('/app/sos') : filter !== ALL ? () => setFilter(ALL) : undefined}
            />
          ) : (
            filtered.map(request => (
              <RequestCard key={request.id} request={request} onPress={() => router.push(`/app/request/${request.id}`)} />
            ))
          )}
          {requestsApi.data && filtered.length > 0 ? (
            <AppText variant="caption" color="muted" align="center">
              Pull down to refresh. Request details come from the live API.
            </AppText>
          ) : null}
        </>
      )}
    </View>
  )
}

function HospitalRequests() {
  const router = useRouter()
  const realtime = useRealtime()
  const orgsApi = useApi(() => apiFetch<{ items: HospitalOwner[] }>('/hospitals/mine'), [])
  const orgs = orgsApi.data?.items ?? []
  const [orgId, setOrgId] = useState('')
  useEffect(() => {
    if (orgs.length > 0 && !orgs.some(item => item.id === orgId)) setOrgId(orgs[0]!.id)
  }, [orgs, orgId])
  const [filter, setFilter] = useState(ALL)
  const query = filter === ALL ? '/hospitals/%s/requests?limit=25' : `/hospitals/%s/requests?limit=25&status=${filter}`
  const requestsApi = useApi(
    () => apiFetch<{ items: SosRequest[] }>(query.replace('%s', orgId)),
    [orgId, filter, realtime.revision],
    Boolean(orgId),
  )
  const selected = orgs.find(item => item.id === orgId) ?? orgs[0] ?? null
  const items = requestsApi.data?.items ?? []
  const openCount = items.filter(item => !CLOSED_REQUEST_STATUSES.includes(item.status)).length

  return (
    <View style={{ gap: 14 }}>
      <PageHeader
        eyebrow="Hospital workspace"
        title="Request queue"
        subtitle={selected ? `${selected.name} · live SOS requests for this hospital.` : 'SOS requests for your hospital.'}
        right={selected?.verificationStatus !== 'VERIFIED' && selected ? <SyntheticBadge labelText={`Facility ${selected.verificationStatus.toLowerCase()}`} /> : null}
      />

      {orgsApi.loading && !orgsApi.data ? <LoadingState labelText="Loading linked hospitals..." /> : null}
      {orgsApi.error && !orgsApi.data ? <ErrorState message={errorText(orgsApi.error)} onRetry={orgsApi.reload} /> : null}
      {orgsApi.data && orgs.length === 0 ? (
        <EmptyState
          icon="business-outline"
          title="No linked hospital"
          message="Your account is not linked as active staff to a hospital. Ask a hospital admin or Super Admin to link your account."
        />
      ) : null}

      {orgs.length > 1 ? (
        <SelectChips label="Hospital" options={orgs.map(item => ({ label: item.name, value: item.id }))} value={orgId} onChange={setOrgId} />
      ) : null}

      {orgId ? (
        <>
          <SelectChips options={STATUS_OPTIONS} value={filter} onChange={setFilter} />
          {requestsApi.error && !requestsApi.data ? <ErrorState message={errorText(requestsApi.error)} onRetry={requestsApi.reload} /> : null}
          {requestsApi.error && requestsApi.data ? (
            <Banner tone="warning" title="Could not refresh request queue" onRetry={() => void requestsApi.refresh()}>
              Showing earlier loaded requests, which may be out of date. {errorText(requestsApi.error)}
            </Banner>
          ) : null}
          {requestsApi.loading && !requestsApi.data ? <LoadingState labelText="Loading hospital requests..." /> : null}
          {requestsApi.data && items.length === 0 ? (
            <EmptyState
              icon="document-text-outline"
              title="No requests in this view"
              message="Requests created for this hospital will appear here. Try another status filter."
              actionLabel={filter !== ALL ? 'Clear filter' : undefined}
              onAction={filter !== ALL ? () => setFilter(ALL) : undefined}
            />
          ) : null}
          {items.length > 0 ? (
            <AppText variant="caption" color="muted">
              {items.length} request(s) shown · {openCount} open. Tap a request to verify, start matching or coordinate.
            </AppText>
          ) : null}
          {items.map(request => (
            <RequestCard key={request.id} request={request} onPress={() => router.push(`/app/request/${request.id}`)} />
          ))}
          <SafetyNote>
            Verify request details first. Matching suggests operational candidates only. Qualified staff confirm donor eligibility, compatibility and every transfusion.
          </SafetyNote>
        </>
      ) : null}
    </View>
  )
}
