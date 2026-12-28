import { useState } from 'react'
import { View } from 'react-native'
import { apiFetch } from '../../api/client'
import { useApi, useNetworkStatus } from '../../hooks/useApi'
import { AppText } from '../../components/ui/AppText'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { PageHeader, SectionHeader } from '../../components/ui/Screen'
import { Banner, EmptyState, ErrorState, LoadingState, SafetyNote } from '../../components/ui/States'
import { errorText } from '../../utils/format'

interface CampaignItem {
  id: string
  title: string
  venue: string
  city: string
  state: string
  status: string
  progress: {
    registeredCount: number
    confirmedDonations: number
    targetUnits: number
  }
}

interface CampaignsPayload {
  items: CampaignItem[]
  notice: string
}

export default function CampaignsScreen() {
  const online = useNetworkStatus()
  const { data, error, loading, reload } = useApi<CampaignsPayload>(
    () => apiFetch<CampaignsPayload>('/campaigns'),
    [],
  )
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const registerWithConsent = async (campaignId: string) => {
    setBusyId(campaignId)
    setMessage(null)
    setActionError(null)
    try {
      await apiFetch(`/campaigns/${campaignId}/register`, {
        method: 'POST',
        body: { consentGranted: true, consentVersion: 'campaign-participation-v1' },
      })
      setMessage('Registered with explicit participation consent.')
      await reload()
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <PageHeader
        eyebrow="Community Connect"
        title="Donation Campaigns"
        subtitle="Discover drives and volunteer with explicit participation consent."
      />
      {!online && (
        <Banner tone="warning" title="Offline">
          Reconnect to register for donation drives.
        </Banner>
      )}
      <SafetyNote>Confirmed donation counts come only from staff-verified ATTENDED registrations.</SafetyNote>
      {message && <Banner tone="success" title="Updated">{message}</Banner>}
      {actionError && <Banner tone="error" title="Registration notice">{actionError}</Banner>}

      {loading && <LoadingState labelText="Loading campaigns..." />}
      {error != null && <ErrorState message={errorText(error)} onRetry={() => void reload()} />}

      {data && (
        <>
          <SectionHeader title={`Drives (${data.items.length})`} />
          {data.items.length === 0 ? (
            <EmptyState title="No campaigns yet" message="Authorized hospitals and blood banks can publish community donation drives." />
          ) : (
            data.items.map(c => (
              <Card key={c.id} padding={14} style={{ gap: 8 }}>
                <AppText variant="label" color="primary">{c.status}</AppText>
                <AppText variant="bodyStrong">{c.title}</AppText>
                <AppText variant="caption" color="secondary">{c.venue}, {c.city}, {c.state}</AppText>
                <AppText variant="caption" color="secondary">
                  Registered: {c.progress.registeredCount} · Confirmed attended: {c.progress.confirmedDonations} / Goal: {c.progress.targetUnits}
                </AppText>
                {(c.status === 'PLANNED' || c.status === 'ACTIVE') && (
                  <Button
                    label={busyId === c.id ? 'Registering...' : 'Consent & register'}
                    variant="secondary"
                    disabled={!online || busyId === c.id}
                    onPress={() => void registerWithConsent(c.id)}
                  />
                )}
              </Card>
            ))
          )}
        </>
      )}
    </View>
  )
}
