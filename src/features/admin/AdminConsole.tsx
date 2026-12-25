import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ShieldAlert, ShieldCheck, UsersRound } from 'lucide-react'
import { apiFetch, type UserPublic } from '../../api/client.ts'
import { errorText, formatDate, isSyntheticValue, label } from '../../api/format.ts'
import TrustGuardPanel from './TrustGuardPanel.tsx'

interface AdminFacility {
  id: string
  name: string
  type?: string
  registrationNumber?: string
  licenseNumber?: string
  phone: string
  email: string | null
  state: string
  district: string
  city: string
  verificationStatus: string
  verifiedAt?: string | null
}

type AdminTab = 'verification' | 'trustguard' | 'users'
const ROLE_OPTIONS = ['DONOR', 'PATIENT', 'HOSPITAL_STAFF', 'HOSPITAL_ADMIN', 'BLOOD_BANK_STAFF', 'BLOOD_BANK_ADMIN', 'ADMIN']
const STATUS_OPTIONS = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED']
const VERIFICATION_FILTERS = ['', 'PENDING', 'UNVERIFIED', 'VERIFIED', 'REJECTED', 'EXPIRED']

function UserRow({ account, selfId, onChanged }: { account: UserPublic; selfId: string; onChanged: () => Promise<void> | void }) {
  const isSelf = account.id === selfId
  const [status, setStatus] = useState(account.status)
  const [editingRoles, setEditingRoles] = useState(false)
  const [roles, setRoles] = useState<string[]>(account.roles)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function saveStatus(next: string) {
    if (next === account.status) return
    if (!window.confirm(`Change account status for ${account.fullName} from ${account.status} to ${next}? Suspended and deactivated accounts lose active sessions.`)) {
      setStatus(account.status)
      return
    }
    setBusy(true)
    setError('')
    try {
      await apiFetch(`/admin/users/${account.id}/status`, { method: 'PATCH', body: { status: next } })
      await onChanged()
    } catch (updateError) {
      setError(errorText(updateError))
      setStatus(account.status)
    } finally {
      setBusy(false)
    }
  }

  async function saveRoles(event: FormEvent) {
    event.preventDefault()
    if (roles.length === 0) {
      setError('Select at least one role.')
      return
    }
    if (!window.confirm(`Set roles for ${account.fullName} to ${roles.join(', ')}?`)) return
    setBusy(true)
    setError('')
    try {
      await apiFetch(`/admin/users/${account.id}/roles`, { method: 'PATCH', body: { roles } })
      setEditingRoles(false)
      await onChanged()
    } catch (updateError) {
      setError(errorText(updateError))
    } finally {
      setBusy(false)
    }
  }

  function toggleRole(code: string) {
    setRoles(current => (current.includes(code) ? current.filter(item => item !== code) : [...current, code]))
  }

  return (
    <tr>
      <td>
        <strong>{account.fullName}</strong>
        {isSyntheticValue(account.fullName) && <span className="live-chip warn" style={{ marginLeft: 6 }}>Synthetic</span>}
        <small>{account.email ?? account.phone ?? 'No contact'}</small>
        <small>User id: {account.id}</small>
      </td>
      <td>
        {account.roles.map(role => <span className="live-chip" key={role} style={{ marginRight: 4 }}>{label(role)}</span>)}
      </td>
      <td><span className={`live-chip ${account.status === 'ACTIVE' ? 'ok' : account.status === 'PENDING_VERIFICATION' ? 'warn' : 'bad'}`}>{account.status}</span></td>
      <td>{formatDate(account.createdAt)}</td>
      <td>
        {isSelf ? (
          <span className="live-muted">Your own account cannot be changed here.</span>
        ) : (
          <>
            <div className="live-head-actions">
              <select
                aria-label={`Status for ${account.fullName}`}
                className="org-select"
                value={status}
                disabled={busy}
                onChange={event => {
                  const next = event.target.value
                  setStatus(next)
                  void saveStatus(next)
                }}
              >
                {[...new Set([account.status, ...STATUS_OPTIONS])].map(option => <option key={option} value={option}>{option}</option>)}
              </select>
              <button className="outline" type="button" disabled={busy} onClick={() => setEditingRoles(!editingRoles)}>
                {editingRoles ? 'Close roles' : 'Edit roles'}
              </button>
            </div>
            {editingRoles && (
              <form onSubmit={saveRoles} style={{ marginTop: 8 }}>
                <div className="segmented">
                  {ROLE_OPTIONS.map(code => (
                    <label key={code} className="live-chip" style={{ cursor: 'pointer' }}>
                      <input type="checkbox" checked={roles.includes(code)} onChange={() => toggleRole(code)} /> {label(code)}
                    </label>
                  ))}
                </div>
                <button className="primary" type="submit" disabled={busy}>Save roles</button>
              </form>
            )}
          </>
        )}
        {error && <p className="sos-error" role="alert" style={{ marginTop: 6 }}>{error}</p>}
      </td>
    </tr>
  )
}

export default function AdminConsole({ user }: { user: UserPublic }) {
  const canUsers = user.permissions.includes('users.manage')
  const canReview = user.permissions.includes('verifications.review')
  const canTrustGuard = user.permissions.includes('flags.review')
  const [tab, setTab] = useState<AdminTab>(canReview ? 'verification' : canTrustGuard ? 'trustguard' : 'users')

  const [verificationFilter, setVerificationFilter] = useState('PENDING')
  const [hospitals, setHospitals] = useState<AdminFacility[]>([])
  const [banks, setBanks] = useState<AdminFacility[]>([])
  const [users, setUsers] = useState<UserPublic[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadVerification = useCallback(async () => {
    const query = verificationFilter ? `?verificationStatus=${verificationFilter}&limit=50` : '?limit=50'
    const [hospitalResult, bankResult] = await Promise.all([
      apiFetch<{ items: AdminFacility[] }>(`/admin/hospitals${query}`),
      apiFetch<{ items: AdminFacility[] }>(`/admin/blood-banks${query}`),
    ])
    setHospitals(hospitalResult.items)
    setBanks(bankResult.items)
  }, [verificationFilter])

  const loadUsers = useCallback(async () => {
    const result = await apiFetch<{ items: UserPublic[]; nextCursor: string | null }>('/admin/users?limit=50')
    setUsers(result.items)
    setNextCursor(result.nextCursor)
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      setError('')
      try {
        if (tab === 'verification' && canReview) await loadVerification()
        if (tab === 'users' && canUsers) await loadUsers()
      } catch (loadError) {
        if (active) setError(errorText(loadError))
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [tab, canReview, canUsers, loadVerification, loadUsers])

  async function reviewFacility(kind: 'hospital' | 'blood-bank', item: AdminFacility, decision: 'VERIFIED' | 'REJECTED') {
    let notes: string | undefined
    if (decision === 'REJECTED') {
      const input = window.prompt('Rejection reason (required, at least 2 characters)', '')
      if (input === null) return
      if (input.trim().length < 2) {
        setError('A short reason is required to reject a facility.')
        return
      }
      notes = input.trim()
    }
    if (!window.confirm(`Mark ${item.name} as ${decision}? The decision is written to the audit log.`)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiFetch(`/admin/${kind === 'hospital' ? 'hospitals' : 'blood-banks'}/${item.id}/verification`, {
        method: 'POST',
        body: notes ? { decision, notes } : { decision },
      })
      setNotice(`${kind === 'hospital' ? 'Hospital' : 'Blood bank'} "${item.name}" marked ${decision}.`)
      await loadVerification()
    } catch (reviewError) {
      setError(errorText(reviewError))
    } finally {
      setBusy(false)
    }
  }

  if (!canUsers && !canReview && !canTrustGuard) {
    return (
      <div className="sos-live">
        <div className="page-header">
          <div>
            <small>ADMINISTRATION</small>
            <h1>Admin console</h1>
            <p>This area needs administrator permissions enforced by the API.</p>
          </div>
          <span className="sos-badge demo">Access denied</span>
        </div>
        <div className="state-box warn">
          <strong>You do not have admin access</strong>
          This account lacks users.manage, verifications.review and flags.review. The server would reject admin API requests from this account.
        </div>
      </div>
    )
  }

  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>ADMINISTRATION · LIVE API</small>
          <h1>Admin console</h1>
          <p>Facility verification, TrustGuard advisory review and account administration from the API. Every decision is checked by the server and written to the audit log.</p>
        </div>
        <span className="sos-badge live">Live API</span>
      </div>

      <div className="org-tabs" role="tablist">
        {canReview && (
          <button type="button" role="tab" aria-selected={tab === 'verification'} className={tab === 'verification' ? 'selected' : ''} onClick={() => setTab('verification')}>
            <ShieldCheck size={14} /> Facility verification
          </button>
        )}
        {canTrustGuard && (
          <button type="button" role="tab" aria-selected={tab === 'trustguard'} className={tab === 'trustguard' ? 'selected' : ''} onClick={() => setTab('trustguard')}>
            <ShieldAlert size={14} /> TrustGuard AI
          </button>
        )}
        {canUsers && (
          <button type="button" role="tab" aria-selected={tab === 'users'} className={tab === 'users' ? 'selected' : ''} onClick={() => setTab('users')}>
            <UsersRound size={14} /> Users &amp; roles
          </button>
        )}
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success" role="status">{notice}</p>}

      {tab === 'verification' && canReview && (
        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h2>Facility verification queue</h2>
              <p className="live-muted">From GET /admin/hospitals and GET /admin/blood-banks. Human review only. Rejections need a reason.</p>
            </div>
            <div className="org-filters" style={{ margin: 0 }}>
              <label>Status
                <select value={verificationFilter} onChange={event => setVerificationFilter(event.target.value)}>
                  {VERIFICATION_FILTERS.map(option => <option key={option || 'ALL'} value={option}>{option || 'All statuses'}</option>)}
                </select>
              </label>
            </div>
          </div>
          {loading && <div className="state-box" role="status"><strong>Loading facility queue</strong>Reading verification records...</div>}
          {!loading && hospitals.length === 0 && banks.length === 0 && (
            <div className="state-box"><strong>No facilities in this filter</strong>Try another verification status.</div>
          )}
          {!loading && (hospitals.length > 0 || banks.length > 0) && (
            <div className="live-table-wrap">
              <table className="live-table">
                <thead><tr><th>Facility</th><th>Registration / licence</th><th>Location</th><th>Contact</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {hospitals.map(item => (
                    <tr key={`hospital-${item.id}`}>
                      <td><strong>{item.name}</strong>{isSyntheticValue(item.name) && <span className="live-chip warn" style={{ marginLeft: 6 }}>Synthetic</span>}<small>Hospital · {label(item.type ?? 'HOSPITAL')}</small></td>
                      <td>{item.registrationNumber ?? '—'}</td>
                      <td>{item.city}, {item.district}, {item.state}</td>
                      <td>{item.phone}{item.email ? <small>{item.email}</small> : null}</td>
                      <td><span className={`live-chip ${item.verificationStatus === 'VERIFIED' ? 'ok' : item.verificationStatus === 'PENDING' ? 'warn' : 'bad'}`}>{item.verificationStatus}</span>{item.verifiedAt ? <small>{formatDate(item.verifiedAt)}</small> : null}</td>
                      <td>
                        <div className="live-head-actions">
                          {item.verificationStatus !== 'VERIFIED' && <button className="primary" type="button" disabled={busy} onClick={() => reviewFacility('hospital', item, 'VERIFIED')}>Verify</button>}
                          {item.verificationStatus !== 'REJECTED' && <button className="outline" type="button" disabled={busy} onClick={() => reviewFacility('hospital', item, 'REJECTED')}>Reject</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {banks.map(item => (
                    <tr key={`bank-${item.id}`}>
                      <td><strong>{item.name}</strong>{isSyntheticValue(item.name) && <span className="live-chip warn" style={{ marginLeft: 6 }}>Synthetic</span>}<small>Blood bank</small></td>
                      <td>{item.licenseNumber ?? '—'}</td>
                      <td>{item.city}, {item.district}, {item.state}</td>
                      <td>{item.phone}{item.email ? <small>{item.email}</small> : null}</td>
                      <td><span className={`live-chip ${item.verificationStatus === 'VERIFIED' ? 'ok' : item.verificationStatus === 'PENDING' ? 'warn' : 'bad'}`}>{item.verificationStatus}</span></td>
                      <td>
                        <div className="live-head-actions">
                          {item.verificationStatus !== 'VERIFIED' && <button className="primary" type="button" disabled={busy} onClick={() => reviewFacility('blood-bank', item, 'VERIFIED')}>Verify</button>}
                          {item.verificationStatus !== 'REJECTED' && <button className="outline" type="button" disabled={busy} onClick={() => reviewFacility('blood-bank', item, 'REJECTED')}>Reject</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="live-note">Audit log read (audit.read permission exists) is not implemented yet. No sample audit rows are shown here. TrustGuard review now lives in the TrustGuard AI tab.</p>
        </div>
      )}

      {tab === 'trustguard' && canTrustGuard && <TrustGuardPanel />}

      {tab === 'users' && canUsers && (
        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h2>Users &amp; roles</h2>
              <p className="live-muted">From GET /admin/users. Status changes and role changes are audited. You cannot change your own account here.</p>
            </div>
            {nextCursor && <span className="live-chip info">More accounts exist</span>}
          </div>
          {loading && <div className="state-box" role="status"><strong>Loading accounts</strong>Reading the admin user list...</div>}
          {!loading && users.length === 0 && <div className="state-box"><strong>No accounts returned</strong>The API returned an empty user list.</div>}
          {!loading && users.length > 0 && (
            <div className="live-table-wrap">
              <table className="live-table">
                <thead><tr><th>Account</th><th>Roles</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
                <tbody>
                  {users.map(account => (
                    <UserRow key={`${account.id}-${account.status}-${account.roles.join(',')}`} account={account} selfId={user.id} onChanged={loadUsers} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="live-note">This view shows the first 50 accounts. Cursor pagination controls exist in the API but are not added to this screen yet.</p>
        </div>
      )}
    </div>
  )
}
