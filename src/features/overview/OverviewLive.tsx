import { useEffect, useState } from 'react'
import { Activity, ArrowRight, Bot, Building2, Droplets, Plus, ShieldCheck, UsersRound } from 'lucide-react'
import { apiFetch, type DonorMatchItem, type SosRequest, type UserPublic } from '../../api/client.ts'
import { errorText, formatDate, isSyntheticValue, label } from '../../api/format.ts'
import { canViewDonor, hasPermission, type Navigate } from '../../layout/navigation.ts'

interface DonorProfileSummary {
  fullName: string
  bloodGroup: string
  availability: string
  verificationStatus: string
  matchingReady: boolean
}

interface FacilityItem {
  id: string
  name: string
  city: string
  district: string
  state: string
  verificationStatus: string
}

export default function OverviewLive({ user, onNavigate }: { user: UserPublic; onNavigate: Navigate }) {
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState<string[]>([])
  const [requests, setRequests] = useState<SosRequest[] | null>(null)
  const [matches, setMatches] = useState<DonorMatchItem[] | null>(null)
  const [donor, setDonor] = useState<DonorProfileSummary | null>(null)
  const [pendingHospitals, setPendingHospitals] = useState<FacilityItem[] | null>(null)
  const [pendingBanks, setPendingBanks] = useState<FacilityItem[] | null>(null)
  const [userCount, setUserCount] = useState<{ loaded: number; more: boolean } | null>(null)

  const canListRequests = hasPermission(user, 'requests.create') || hasPermission(user, 'requests.read.any')
  const isDonor = user.roles.includes('DONOR') && hasPermission(user, 'matches.respond')
  const canDonor = canViewDonor(user)
  const canReview = hasPermission(user, 'verifications.review')
  const canUsers = hasPermission(user, 'users.manage')

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      setErrors([])
      const failures: string[] = []
      const load = async <T,>(task: () => Promise<T>, assign: (value: T) => void, name: string) => {
        try {
          const value = await task()
          if (active) assign(value)
        } catch (error) {
          failures.push(`${name}: ${errorText(error)}`)
        }
      }

      await Promise.all([
        canListRequests
          ? load(async () => (await apiFetch<{ items: SosRequest[] }>('/requests?limit=50')).items, setRequests, 'Requests')
          : Promise.resolve(),
        isDonor
          ? load(async () => (await apiFetch<{ items: DonorMatchItem[] }>('/matches')).items, setMatches, 'Donor matches')
          : Promise.resolve(),
        canDonor
          ? load(async () => (await apiFetch<{ donor: DonorProfileSummary }>('/donors/me')).donor, setDonor, 'Donor profile')
          : Promise.resolve(),
        canReview
          ? load(async () => (await apiFetch<{ items: FacilityItem[] }>('/admin/hospitals?verificationStatus=PENDING&limit=25')).items, setPendingHospitals, 'Hospital queue')
          : Promise.resolve(),
        canReview
          ? load(async () => (await apiFetch<{ items: FacilityItem[] }>('/admin/blood-banks?verificationStatus=PENDING&limit=25')).items, setPendingBanks, 'Blood bank queue')
          : Promise.resolve(),
        canUsers
          ? load(
              async () => {
                const result = await apiFetch<{ items: UserPublic[]; nextCursor: string | null }>('/admin/users?limit=50')
                return { loaded: result.items.length, more: Boolean(result.nextCursor) }
              },
              setUserCount,
              'User list',
            )
          : Promise.resolve(),
      ])

      if (!active) return
      setErrors(failures)
      setLoading(false)
    })()
    return () => {
      active = false
    }
  }, [user.id, canListRequests, isDonor, canDonor, canReview, canUsers])

  const openRequests = requests?.filter(item => !['FULFILLED', 'CANCELLED', 'EXPIRED'].includes(item.status)) ?? []
  const urgentRequests = openRequests.filter(item => item.priority === 'CRITICAL' || item.priority === 'URGENT')
  const pendingTotal = (pendingHospitals?.length ?? 0) + (pendingBanks?.length ?? 0)

  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>{new Date().toLocaleDateString(undefined, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase()}</small>
          <h1>Welcome, {user.fullName}</h1>
          <p>Role-scoped overview from authorized API data. Roles: {user.roles.join(', ') || 'none'}.</p>
        </div>
        <div className="live-head-actions">
          <span className="sos-badge live">Live API</span>
          {hasPermission(user, 'requests.create') && (
            <button className="primary" type="button" onClick={() => onNavigate('requests', { create: true })}>
              <Plus size={16} /> New SOS request
            </button>
          )}
        </div>
      </div>

      {errors.map(message => <p className="sos-error" role="alert" key={message}>{message}</p>)}

      {loading ? (
        <div className="state-box" role="status"><strong>Loading overview</strong>Reading your authorized role-scoped data from the API...</div>
      ) : (
        <>
          <div className="live-grid">
            <div className="live-stat">
              <small>Requests visible</small>
              <strong>{requests ? requests.length : '—'}</strong>
              <em>
                {requests
                  ? `${openRequests.length} open · ${urgentRequests.length} urgent or critical`
                  : 'Your role does not list requests on the overview.'}
              </em>
            </div>
            {isDonor && (
              <div className="live-stat">
                <small>My donor matches</small>
                <strong>{matches ? matches.length : '—'}</strong>
                <em>{matches ? `${matches.filter(item => item.status === 'NOTIFIED').length} waiting for your response` : 'Matches could not be loaded.'}</em>
              </div>
            )}
            {canDonor && (
              <div className="live-stat">
                <small>Donor matching status</small>
                <strong>{donor ? (donor.matchingReady ? 'Ready' : 'Not ready') : 'No profile'}</strong>
                <em>{donor ? `${label(donor.bloodGroup)} · ${label(donor.availability)} · ${donor.verificationStatus}` : 'Register a donor account or check your profile.'}</em>
              </div>
            )}
            {canReview && (
              <div className="live-stat">
                <small>Pending facility reviews</small>
                <strong>{pendingHospitals && pendingBanks ? pendingTotal : '—'}</strong>
                <em>
                  {pendingHospitals && pendingBanks
                    ? `${pendingHospitals.length} hospital(s) · ${pendingBanks.length} blood bank(s)`
                    : 'Review queue could not be loaded.'}
                </em>
              </div>
            )}
            {canUsers && (
              <div className="live-stat">
                <small>Accounts loaded</small>
                <strong>{userCount ? `${userCount.loaded}${userCount.more ? '+' : ''}` : '—'}</strong>
                <em>{userCount?.more ? 'First page of the admin user list.' : 'Admin user list.'}</em>
              </div>
            )}
          </div>

          <div className="live-grid two" style={{ alignItems: 'start' }}>
            <div className="live-card">
              <div className="live-card-head">
                <div>
                  <h2>Recent blood requests</h2>
                  <p className="live-muted">Only records your role and facility may read.</p>
                </div>
                {canListRequests && (
                  <button className="link" type="button" onClick={() => onNavigate('requests')}>
                    Open requests <ArrowRight size={14} />
                  </button>
                )}
              </div>
              {!canListRequests && (
                <div className="state-box">
                  <strong>No request list for this role</strong>
                  Hospital staff can review incoming requests in Hospitals &amp; blood banks. Donors see offered matches in SOS &amp; blood requests.
                </div>
              )}
              {canListRequests && requests && requests.length === 0 && (
                <div className="state-box"><strong>No requests yet</strong>Create an SOS request to start coordination.</div>
              )}
              {canListRequests && requests && requests.length > 0 && (
                <div className="live-table-wrap">
                  <table className="live-table">
                    <thead>
                      <tr><th>Request</th><th>Hospital</th><th>Requirement</th><th>Priority</th><th>Status</th><th /></tr>
                    </thead>
                    <tbody>
                      {requests.slice(0, 6).map(item => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.code}</strong>
                            {isSyntheticValue(`${item.patientName} ${item.code}`) && <span className="live-chip warn" style={{ marginLeft: 6 }}>Synthetic</span>}
                            <small>{formatDate(item.createdAt)}</small>
                          </td>
                          <td>{item.hospital.name}<small>{item.district}, {item.state}</small></td>
                          <td>{label(item.bloodGroup)} · {label(item.component)}<small>{item.unitsRequired} unit(s)</small></td>
                          <td><span className={`live-chip ${item.priority === 'CRITICAL' ? 'bad' : item.priority === 'URGENT' ? 'warn' : ''}`}>{item.priority}</span></td>
                          <td>{item.status}</td>
                          <td>
                            <button className="outline" type="button" onClick={() => onNavigate('requests', { requestId: item.id })}>View</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="live-card">
              <h2>Quick actions</h2>
              <p className="live-muted">Only actions supported by your permissions are shown.</p>
              <div className="sos-stack">
                {hasPermission(user, 'requests.create') && (
                  <button className="action" type="button" onClick={() => onNavigate('requests', { create: true })}>
                    <span className="action-check"><Plus size={13} /></span>
                    <span><strong>Create SOS request</strong><small>Saved as PENDING until hospital staff verify it</small></span>
                    <ArrowRight size={15} />
                  </button>
                )}
                {isDonor && (
                  <button className="action" type="button" onClick={() => onNavigate('requests')}>
                    <span className="action-check"><Droplets size={13} /></span>
                    <span><strong>Review donor matches</strong><small>Accept or decline offered requests</small></span>
                    <ArrowRight size={15} />
                  </button>
                )}
                {canDonor && (
                  <button className="action" type="button" onClick={() => onNavigate('donor')}>
                    <span className="action-check"><ShieldCheck size={13} /></span>
                    <span><strong>Donor profile &amp; consents</strong><small>Availability, card, history and privacy</small></span>
                    <ArrowRight size={15} />
                  </button>
                )}
                <button className="action" type="button" onClick={() => onNavigate('facilities')}>
                  <span className="action-check"><Building2 size={13} /></span>
                  <span><strong>Hospitals &amp; blood banks</strong><small>Registration, inventory and transfers</small></span>
                  <ArrowRight size={15} />
                </button>
                <button className="action" type="button" onClick={() => onNavigate('directory')}>
                  <span className="action-check"><Activity size={13} /></span>
                  <span><strong>Verified hospital directory</strong><small>Search verified hospitals from the API</small></span>
                  <ArrowRight size={15} />
                </button>
                {(canUsers || canReview) && (
                  <button className="action" type="button" onClick={() => onNavigate('admin')}>
                    <span className="action-check"><UsersRound size={13} /></span>
                    <span><strong>Admin console</strong><small>Verification queue and account status</small></span>
                    <ArrowRight size={15} />
                  </button>
                )}
                <button className="action" type="button" onClick={() => onNavigate('assistant')}>
                  <span className="action-check"><Bot size={13} /></span>
                  <span><strong>Pulse Assist (planned)</strong><small>Not connected in this release</small></span>
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
