import { useCallback, useEffect, useState } from 'react'
import { Check, RefreshCw, ShieldCheck } from 'lucide-react'
import { apiFetch, type UserPublic } from '../../api/client.ts'
import { errorText, formatDate, label } from '../../api/format.ts'
import type { Navigate } from '../../layout/navigation.ts'

interface DonorConsent {
  type: string
  granted: boolean
  version: string | null
  grantedAt: string | null
  revokedAt: string | null
}

interface DonorProfile {
  id: string
  fullName: string
  bloodGroup: string
  availability: string
  verificationStatus: string
  searchRadiusKm: number
  state: string | null
  district: string | null
  approxArea: string | null
  lastDonationDate: string | null
  notifyEmail: boolean
  notifyPush: boolean
  notifySms: boolean
  matchingReady: boolean
  consents: DonorConsent[]
  createdAt: string
  updatedAt: string
}

interface DonorCard {
  cardId: string
  fullName: string
  bloodGroup: string
  availability: string
  verificationStatus: string
  memberSince: string
  lastDonationDate: string | null
  completedDonations: number
  totalUnits: number
  matchingReady: boolean
  note: string
}

interface Donation {
  id: string
  status: string
  bloodGroup: string
  units: number
  donatedAt: string | null
  scheduledAt: string | null
  deferralReason: string | null
  certificateCode: string | null
  bloodBank: { id: string; name: string } | null
  hospital: { id: string; name: string } | null
  component: { code: string; name: string } | null
}

const AVAILABILITY_OPTIONS = ['AVAILABLE', 'UNAVAILABLE', 'DO_NOT_DISTURB']
const CONSENT_DESCRIPTIONS: Record<string, string> = {
  DATA_PROCESSING: 'Required to process your donor profile for emergency coordination.',
  LOCATION_SHARING: 'Required to share approximate distance only. Exact address is never shown.',
  NOTIFICATIONS: 'Allow coordination notifications about offered matches.',
  EMERGENCY_CONTACT: 'Allow emergency contact for coordination updates.',
}

export default function DonorProfileLive({ user, onNavigate }: { user: UserPublic; onNavigate: Navigate }) {
  const canUseDonor = user.permissions.includes('donors.manage.self')
  const [loading, setLoading] = useState(canUseDonor)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [donor, setDonor] = useState<DonorProfile | null>(null)
  const [card, setCard] = useState<DonorCard | null>(null)
  const [donations, setDonations] = useState<Donation[]>([])

  const load = useCallback(async () => {
    setError('')
    const [profile, cardResult, donationResult] = await Promise.all([
      apiFetch<{ donor: DonorProfile }>('/donors/me'),
      apiFetch<{ card: DonorCard }>('/donors/me/card'),
      apiFetch<{ items: Donation[] }>('/donors/me/donations?limit=20'),
    ])
    setDonor(profile.donor)
    setCard(cardResult.card)
    setDonations(donationResult.items)
  }, [])

  useEffect(() => {
    if (!canUseDonor) return
    let active = true
    ;(async () => {
      setLoading(true)
      try {
        await load()
      } catch (loadError) {
        if (active) setError(errorText(loadError))
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [canUseDonor, load])

  async function updateAvailability(next: string) {
    if (!next) return
    if (next === 'AVAILABLE' && !window.confirm('Become available for donor matching? You may receive match alerts.')) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await apiFetch<{ donor: DonorProfile }>('/donors/me/availability', { method: 'PATCH', body: { availability: next } })
      setDonor(result.donor)
      setNotice(`Availability updated to ${label(result.donor.availability)}.`)
      const refreshed = await apiFetch<{ card: DonorCard }>('/donors/me/card')
      setCard(refreshed.card)
    } catch (updateError) {
      setError(errorText(updateError))
    } finally {
      setBusy(false)
    }
  }

  async function updateConsent(type: string, granted: boolean) {
    if (!granted && (type === 'DATA_PROCESSING' || type === 'LOCATION_SHARING')) {
      if (!window.confirm(`Revoke ${label(type)} consent? Your donor availability will become UNAVAILABLE.`)) return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await apiFetch<{ donor: DonorProfile }>('/donors/me/consents', { method: 'POST', body: { type, granted } })
      setDonor(result.donor)
      setNotice(`${label(type)} consent ${granted ? 'granted' : 'revoked'}.`)
      const refreshed = await apiFetch<{ card: DonorCard }>('/donors/me/card')
      setCard(refreshed.card)
    } catch (consentError) {
      setError(errorText(consentError))
    } finally {
      setBusy(false)
    }
  }

  if (!canUseDonor) {
    return (
      <div className="sos-live">
        <div className="page-header">
          <div>
            <small>DONOR ACCOUNT</small>
            <h1>Donor profile</h1>
            <p>Donor self-service is available only to accounts with a donor profile.</p>
          </div>
          <span className="sos-badge demo">Role limited</span>
        </div>
        <div className="state-box">
          <strong>No donor profile on this account</strong>
          This account does not have the donors.manage.self permission. Self-registration creates a donor profile only for the Donor account type. If you need donor access, create a donor account or ask an administrator.
        </div>
      </div>
    )
  }

  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>DONOR ACCOUNT · LIVE API</small>
          <h1>Your donor profile</h1>
          <p>Manage availability, consents and view your coordination card from the API. Donor identity stays private.</p>
        </div>
        <div className="live-head-actions">
          <span className="sos-badge live">Live API</span>
          <button className="outline" type="button" onClick={() => onNavigate('requests')}>
            Offered matches
          </button>
        </div>
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success" role="status">{notice}</p>}

      {loading && <div className="state-box" role="status"><strong>Loading donor profile</strong>Reading your donor record from the API...</div>}

      {!loading && donor && (
        <>
          <div className={`banner-live ${donor.matchingReady ? '' : 'warn'}`}>
            <ShieldCheck size={16} />
            <span>
              {donor.matchingReady
                ? 'Your donor profile is ready for matching: verified, available, and required consents are active.'
                : 'Your profile is not ready for matching yet. It needs VERIFIED status, AVAILABLE availability, DATA_PROCESSING consent and LOCATION_SHARING consent.'}
            </span>
          </div>

          <div className="live-grid two" style={{ alignItems: 'start' }}>
            <div className="live-card">
              <div className="live-card-head">
                <div>
                  <h2>{donor.fullName}</h2>
                  <p className="live-muted">Donor record from GET /donors/me.</p>
                </div>
                <span className={`live-chip ${donor.verificationStatus === 'VERIFIED' ? 'ok' : 'warn'}`}>{donor.verificationStatus}</span>
              </div>
              <div className="live-kv">
                <div><small>Blood group</small><strong>{label(donor.bloodGroup)}</strong></div>
                <div><small>Availability</small><strong>{label(donor.availability)}</strong></div>
                <div><small>Search radius</small><strong>{donor.searchRadiusKm} km</strong></div>
                <div><small>State</small><strong>{donor.state ?? '—'}</strong></div>
                <div><small>District</small><strong>{donor.district ?? '—'}</strong></div>
                <div><small>Approx. area</small><strong>{donor.approxArea ?? '—'}</strong></div>
                <div><small>Last donation</small><strong>{donor.lastDonationDate ?? '—'}</strong></div>
                <div><small>Profile updated</small><strong>{formatDate(donor.updatedAt)}</strong></div>
                <div><small>Account</small><strong>{user.email ?? user.phone ?? '—'}</strong></div>
              </div>
              <p className="live-note">
                Blood group, location and search radius are read-only here because the API has no donor profile update endpoint yet. Contact an administrator to correct identity details.
              </p>

              <h3 style={{ marginTop: 16 }}>Availability</h3>
              <div className="segmented" role="group" aria-label="Donor availability">
                {AVAILABILITY_OPTIONS.map(option => (
                  <button
                    key={option}
                    type="button"
                    disabled={busy}
                    className={donor.availability === option ? 'selected' : ''}
                    onClick={() => updateAvailability(option)}
                  >
                    {label(option)}
                  </button>
                ))}
              </div>

              <h3 style={{ marginTop: 16 }}>Consents</h3>
              {donor.consents.map(consent => (
                <div className="consent-row" key={consent.type}>
                  <span>
                    <strong>{label(consent.type)}</strong>
                    <small>{CONSENT_DESCRIPTIONS[consent.type] ?? 'Donor consent record.'}{consent.grantedAt ? ` · granted ${formatDate(consent.grantedAt)}` : ''}</small>
                  </span>
                  <div className="live-head-actions">
                    <span className={`live-chip ${consent.granted ? 'ok' : 'warn'}`}>{consent.granted ? 'Granted' : 'Not granted'}</span>
                    <button
                      className="outline"
                      type="button"
                      disabled={busy}
                      onClick={() => updateConsent(consent.type, !consent.granted)}
                    >
                      {consent.granted ? 'Revoke' : 'Grant'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="sos-stack">
              <div className="live-card">
                <div className="live-card-head">
                  <div>
                    <h2>Donor coordination card</h2>
                    <p className="live-muted">Read-only card from GET /donors/me/card.</p>
                  </div>
                  <span className="live-chip info">{card?.cardId ?? '—'}</span>
                </div>
                {card && (
                  <>
                    <div className="live-kv">
                      <div><small>Name</small><strong>{card.fullName}</strong></div>
                      <div><small>Blood group</small><strong>{label(card.bloodGroup)}</strong></div>
                      <div><small>Member since</small><strong>{card.memberSince}</strong></div>
                      <div><small>Completed donations</small><strong>{card.completedDonations}</strong></div>
                      <div><small>Total units</small><strong>{card.totalUnits}</strong></div>
                      <div><small>Matching ready</small><strong>{card.matchingReady ? 'Yes' : 'No'}</strong></div>
                    </div>
                    <p className="live-note">{card.note}</p>
                  </>
                )}
              </div>

              <div className="live-card">
                <div className="live-card-head">
                  <div>
                    <h2>Donation history</h2>
                    <p className="live-muted">Records from GET /donors/me/donations.</p>
                  </div>
                  <button
                    className="outline"
                    type="button"
                    disabled={busy}
                    onClick={() => void (async () => {
                      setBusy(true)
                      try { await load() } catch (loadError) { setError(errorText(loadError)) } finally { setBusy(false) }
                    })()}
                  >
                    <RefreshCw size={14} /> Refresh
                  </button>
                </div>
                {donations.length === 0 && <div className="state-box"><strong>No donation records yet</strong>Completed and scheduled donations will appear here.</div>}
                {donations.length > 0 && (
                  <div className="live-table-wrap">
                    <table className="live-table">
                      <thead><tr><th>Status</th><th>Group</th><th>Units</th><th>Facility</th><th>Date</th></tr></thead>
                      <tbody>
                        {donations.map(item => (
                          <tr key={item.id}>
                            <td>{item.status}{item.certificateCode ? <small>{item.certificateCode}</small> : null}</td>
                            <td>{label(item.bloodGroup)}</td>
                            <td>{item.units}</td>
                            <td>{item.bloodBank?.name ?? item.hospital?.name ?? '—'}</td>
                            <td>{formatDate(item.donatedAt ?? item.scheduledAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="live-card">
                <h2>Privacy and safety</h2>
                <p className="live-muted">
                  Your exact address and contact details are never shown to patients or other donors. Matching uses coarse distance bands only. Qualified hospital and blood-bank staff confirm every eligibility decision.
                </p>
                <p className="live-note"><Check size={12} /> You can set Do Not Disturb or revoke location consent at any time.</p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
