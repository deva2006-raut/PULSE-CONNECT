import { useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, CalendarHeart, Plus, RefreshCw } from 'lucide-react'
import type { UserPublic } from '../../api/client.ts'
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
    <section className="live-page" aria-label="Community Donation Campaigns">
      <div className="live-head">
        <div>
          <span className="data-pill live">VERIFIED COUNTS ONLY</span>
          <h1>Community Donation Campaigns</h1>
          <p>Discover and manage blood donation drives with explicit participation consent and audit history.</p>
        </div>
        <div className="live-head-actions">
          {canCreate && (
            <button className="primary" type="button" onClick={() => setShowCreate(!showCreate)}>
              <Plus size={15} /> New campaign
            </button>
          )}
          <button className="outline" type="button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {notice && <p className="live-muted">{notice}</p>}
      {error && <div className="state-box error" role="alert"><AlertTriangle size={16} /> <span>{error}</span></div>}

      {showCreate && canCreate && (
        <form className="live-card" onSubmit={handleCreate}>
          <strong>Create donation campaign</strong>
          <div className="live-form-grid" style={{ marginTop: 12 }}>
            <label>Title<input value={title} onChange={e => setTitle(e.target.value)} required minLength={4} /></label>
            <label>Venue<input value={venue} onChange={e => setVenue(e.target.value)} required minLength={3} /></label>
            <label>City<input value={city} onChange={e => setCity(e.target.value)} required /></label>
            <label>District<input value={district} onChange={e => setDistrict(e.target.value)} required /></label>
            <label>State<input value={stateName} onChange={e => setStateName(e.target.value)} required /></label>
            <label>Target units (goal)<input type="number" min={1} max={10000} value={targetUnits} onChange={e => setTargetUnits(Number(e.target.value))} /></label>
          </div>
          <div style={{ marginTop: 12 }}>
            <button className="primary" type="submit">Create campaign</button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="state-box" role="status"><strong>Loading campaigns</strong>Fetching community donation drives...</div>
      ) : (
        <div className="live-card">
          <strong><CalendarHeart size={16} /> Campaigns ({items.length})</strong>
          {items.length === 0 ? (
            <p className="live-muted" style={{ marginTop: 10 }}>No campaigns listed yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
              {items.map(c => (
                <article key={c.id} className="metric-box" style={{ textAlign: 'left' }}>
                  <div className="live-card-head">
                    <strong>{c.title}</strong>
                    <span className="data-pill stale">{c.status}</span>
                  </div>
                  <p style={{ margin: '4px 0' }}>{c.venue}, {c.city}, {c.state}</p>
                  <small>
                    Registered: {c.progress.registeredCount} · Confirmed attended: {c.progress.confirmedDonations} / Goal: {c.progress.targetUnits}
                  </small>
                  <div style={{ marginTop: 8 }}>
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
            <strong>{detail.campaign.title}</strong>
            <span className="data-pill stale">{detail.campaign.status}</span>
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
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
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
            <div style={{ marginTop: 14 }}>
              <strong>Organizer actions</strong>
              <div className="live-head-actions" style={{ marginTop: 8 }}>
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
              <p className="live-muted" style={{ marginTop: 8 }}>
                Audit entries: {detail.auditHistory.length} · Anonymous volunteer records: {detail.registrations.length}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
