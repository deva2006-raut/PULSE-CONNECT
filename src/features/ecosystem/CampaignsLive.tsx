import { useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, CalendarHeart, CheckCircle2, Plus, RefreshCw } from 'lucide-react'
import type { UserPublic } from '../../api/client.ts'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton.tsx'
import { PageHeader } from '../../components/ui/PageHeader.tsx'
import { StatusBadge } from '../../components/ui/StatusBadge.tsx'
import {
  createCommunityCampaign,
  getCampaignDetailApi,
  listCommunityCampaigns,
  registerForCampaignApi,
  updateCampaignStatusApi,
  withdrawCampaignRegistrationApi,
  type CampaignDetailResponse,
  type CampaignItem,
} from './api.ts'

function campaignTone(status: string): 'success' | 'info' | 'warning' | 'neutral' {
  if (status === 'ACTIVE') return 'success'
  if (status === 'PLANNED') return 'info'
  if (status === 'CANCELLED') return 'warning'
  return 'neutral'
}

export default function CampaignsLive({ user }: { user: UserPublic }) {
  const canCreate = user.permissions.includes('donations.manage') || user.roles.includes('ADMIN')
  const [items, setItems] = useState<CampaignItem[]>([])
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [consentChecked, setConsentChecked] = useState(false)

  const [title, setTitle] = useState('')
  const [venue, setVenue] = useState('')
  const [city, setCity] = useState('Nagpur')
  const [district, setDistrict] = useState('Nagpur')
  const [stateName, setStateName] = useState('Maharashtra')
  const [targetUnits, setTargetUnits] = useState(50)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await listCommunityCampaigns()
      setItems(res.items)
      setNotice(res.notice)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load donation campaigns.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const openDetail = async (id: string) => {
    setError(null)
    try {
      setDetail(await getCampaignDetailApi(id))
      setConsentChecked(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load campaign details.')
    }
  }

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
      const end = new Date(start.getTime() + 6 * 60 * 60 * 1000)
      await createCommunityCampaign({
        title,
        venue,
        city,
        district,
        state: stateName,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        targetUnits,
      })
      setShowCreate(false)
      setTitle('')
      setVenue('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create campaign.')
    }
  }

  const handleRegister = async (campaignId: string) => {
    if (!consentChecked) return
    setError(null)
    try {
      await registerForCampaignApi(campaignId, true)
      await openDetail(campaignId)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not register for campaign.')
    }
  }

  const handleWithdraw = async (campaignId: string) => {
    setError(null)
    try {
      await withdrawCampaignRegistrationApi(campaignId)
      await openDetail(campaignId)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw registration.')
    }
  }

  const handleStatus = async (campaignId: string, status: string) => {
    setError(null)
    try {
      await updateCampaignStatusApi(campaignId, status)
      await openDetail(campaignId)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update campaign status.')
    }
  }

  return (
    <section className="pc-page" aria-label="Community Donation Campaigns">
      <PageHeader
        badge={<StatusBadge tone="success" icon={<CheckCircle2 size={11} />}>VERIFIED COUNTS ONLY</StatusBadge>}
        title="Community Donation Campaigns"
        subtitle="Discover and manage blood donation drives with explicit participation consent, withdrawal controls, and audit history."
        actions={
          <>
            {canCreate && (
              <button className="primary" type="button" onClick={() => setShowCreate(!showCreate)}>
                <Plus size={15} /> New campaign
              </button>
            )}
            <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={15} /> Refresh
            </button>
          </>
        }
      />

      {notice && <p className="live-note" style={{ marginTop: 0 }}>{notice}</p>}
      {error && <div className="state-box error" role="alert"><AlertTriangle size={16} /> <span>{error}</span></div>}

      {showCreate && canCreate && (
        <form className="live-card" onSubmit={handleCreate}>
          <h3>Create donation campaign</h3>
          <div className="live-form-grid">
            <label>Title<input value={title} onChange={e => setTitle(e.target.value)} required minLength={4} /></label>
            <label>Venue<input value={venue} onChange={e => setVenue(e.target.value)} required minLength={3} /></label>
            <label>City<input value={city} onChange={e => setCity(e.target.value)} required /></label>
            <label>District<input value={district} onChange={e => setDistrict(e.target.value)} required /></label>
            <label>State<input value={stateName} onChange={e => setStateName(e.target.value)} required /></label>
            <label>Target units (goal)<input type="number" min={1} max={10000} value={targetUnits} onChange={e => setTargetUnits(Number(e.target.value))} /></label>
          </div>
          <button className="primary" type="submit">Create campaign</button>
        </form>
      )}

      {loading ? (
        <LoadingSkeleton label="Loading donation campaigns" cards={3} />
      ) : (
        <div className="live-card">
          <h3><CalendarHeart size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Campaigns ({items.length})</h3>
          {items.length === 0 ? (
            <EmptyState
              icon={<CalendarHeart size={22} />}
              title="No campaigns listed yet"
              description="Authorized hospitals and blood banks can create community blood donation drives from this screen."
            />
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {items.map(c => (
                <article key={c.id} className="pc-list-card">
                  <div className="live-card-head" style={{ marginBottom: 2 }}>
                    <strong>{c.title}</strong>
                    <StatusBadge tone={campaignTone(c.status)}>{c.status}</StatusBadge>
                  </div>
                  <p className="live-muted" style={{ marginBottom: 2 }}>{c.venue}, {c.city}, {c.state}</p>
                  <span className="live-note" style={{ marginTop: 0 }}>
                    Registered: {c.progress.registeredCount} · Confirmed attended: {c.progress.confirmedDonations} / Goal: {c.progress.targetUnits}
                  </span>
                  <div style={{ marginTop: 6 }}>
                    <button className="outline" type="button" onClick={() => void openDetail(c.id)}>View details & consent</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {detail && (
        <div className="live-card">
          <div className="live-card-head">
            <h3>{detail.campaign.title}</h3>
            <StatusBadge tone={campaignTone(detail.campaign.status)}>{detail.campaign.status}</StatusBadge>
          </div>
          <p className="live-muted">{detail.campaign.description || 'Community blood donation awareness and volunteer drive.'}</p>

          {(detail.campaign.status === 'PLANNED' || detail.campaign.status === 'ACTIVE') && (
            <div style={{ marginTop: 12 }}>
              {detail.myRegistration?.status === 'REGISTERED' ? (
                <button className="outline" type="button" onClick={() => void handleWithdraw(detail.campaign.id)}>
                  Withdraw my registration
                </button>
              ) : (
                <div>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, fontSize: 12 }}>
                    <input type="checkbox" checked={consentChecked} onChange={e => setConsentChecked(e.target.checked)} />
                    <span>I explicitly consent to register as a volunteer for this campaign (version campaign-participation-v1).</span>
                  </label>
                  <button className="primary" type="button" disabled={!consentChecked} onClick={() => void handleRegister(detail.campaign.id)}>
                    Register as volunteer
                  </button>
                </div>
              )}
            </div>
          )}

          {detail.canManage && (
            <div style={{ marginTop: 16 }}>
              <h3>Organizer actions</h3>
              <div className="live-head-actions">
                {detail.campaign.status === 'PLANNED' && (
                  <button className="primary" type="button" onClick={() => void handleStatus(detail.campaign.id, 'ACTIVE')}>Activate</button>
                )}
                {detail.campaign.status === 'ACTIVE' && (
                  <button className="primary" type="button" onClick={() => void handleStatus(detail.campaign.id, 'COMPLETED')}>Complete</button>
                )}
                {(detail.campaign.status === 'PLANNED' || detail.campaign.status === 'ACTIVE') && (
                  <button className="outline" type="button" onClick={() => void handleStatus(detail.campaign.id, 'CANCELLED')}>Cancel</button>
                )}
              </div>
              <p className="live-note">Audit entries: {detail.auditHistory.length} · Anonymous volunteer records: {detail.registrations.length}</p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
