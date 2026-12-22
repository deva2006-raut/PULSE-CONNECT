import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { API_BASE_URL, ApiError, apiFetch, apiLogin, apiLogout, setAccessToken, tryRefresh } from '../../api/client.ts'
import type { DonorMatchItem, HospitalPublic, SosRequest, UserPublic } from '../../api/client.ts'
import './SosLive.css'

const BLOOD_GROUPS = [
  'O_NEG', 'O_POS', 'A_NEG', 'A_POS', 'B_NEG', 'B_POS', 'AB_NEG', 'AB_POS', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE', 'UNKNOWN',
]
const COMPONENTS = ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE']
const PRIORITIES = ['NORMAL', 'URGENT', 'CRITICAL']
const DEMO_MARKERS = ['[DEMO]', 'DEMO-']

function label(value: string): string {
  return value.replaceAll('_', ' ')
}

function isSyntheticRecord(request: { patientName?: string; hospital?: { name: string }; hospitalName?: string; code?: string }): boolean {
  const text = `${request.patientName ?? ''} ${request.hospital?.name ?? request.hospitalName ?? ''} ${request.code ?? ''}`
  return DEMO_MARKERS.some(marker => text.includes(marker))
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Array.isArray(error.details)
      ? ` (${error.details.map(item => String((item as { message?: string }).message ?? '')).join('; ')})`
      : ''
    return `${error.message}${details}`
  }
  if (error instanceof TypeError) {
    return `The API at ${API_BASE_URL} is not reachable. Start the server with: cd server && npm run dev`
  }
  return error instanceof Error ? error.message : 'Something went wrong.'
}

export default function SosLive() {
  const [user, setUser] = useState<UserPublic | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [requests, setRequests] = useState<SosRequest[]>([])
  const [donorMatches, setDonorMatches] = useState<DonorMatchItem[]>([])
  const [selected, setSelected] = useState<SosRequest | null>(null)
  const [hospitals, setHospitals] = useState<HospitalPublic[]>([])
  const [filter, setFilter] = useState<'all' | 'open' | 'closed'>('all')

  const [form, setForm] = useState({
    bloodGroup: 'O_NEG',
    component: 'PACKED_RBC',
    priority: 'CRITICAL',
    unitsRequired: '2',
    patientName: '',
    patientAge: '',
    patientGender: '',
    hospitalId: '',
    hospitalName: '',
    state: 'Maharashtra',
    district: 'Nagpur',
    city: 'Nagpur',
    area: '',
    searchRadiusKm: '10',
    neededBy: '',
    contactPhone: '',
  })

  const permissions = user?.permissions ?? []
  const canCreate = permissions.includes('requests.create')
  const canVerify = permissions.includes('requests.verify')
  const canCoordinate = permissions.includes('requests.coordinate')
  const canListRequests = canCreate || permissions.includes('requests.read.any')
  const isDonor = Boolean(user?.roles.includes('DONOR'))

  const loadData = useCallback(async (currentUser: UserPublic) => {
    const nextPermissions = currentUser.permissions
    if (nextPermissions.includes('requests.create') || nextPermissions.includes('requests.read.any')) {
      const list = await apiFetch<{ items: SosRequest[] }>('/requests?limit=25')
      setRequests(list.items)
    } else {
      setRequests([])
    }
    if (currentUser.roles.includes('DONOR')) {
      const matches = await apiFetch<{ items: DonorMatchItem[] }>('/matches')
      setDonorMatches(matches.items)
    } else {
      setDonorMatches([])
    }
    const directory = await apiFetch<{ items: HospitalPublic[] }>('/hospitals')
    setHospitals(directory.items)
  }, [])

  const loadMe = useCallback(async () => {
    const me = await apiFetch<{ user: UserPublic }>('/auth/me')
    setUser(me.user)
    await loadData(me.user)
  }, [loadData])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const refreshed = await tryRefresh()
        if (refreshed && active) await loadMe()
      } catch {
        // Not logged in yet. The login form is shown.
        setAccessToken(null)
      } finally {
        if (active) setCheckingSession(false)
      }
    })()
    return () => {
      active = false
    }
  }, [loadMe])

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result = await apiLogin(identifier.trim(), password)
      setPassword('')
      setUser(result.user)
      await loadData(result.user)
      setNotice(`Signed in as ${result.user.fullName} (${result.user.roles.join(', ')})`)
    } catch (loginError) {
      setError(errorText(loginError))
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    await apiLogout()
    setUser(null)
    setRequests([])
    setDonorMatches([])
    setSelected(null)
    setNotice('Signed out')
  }

  async function openRequest(requestId: string) {
    setError('')
    try {
      const result = await apiFetch<{ request: SosRequest }>(`/requests/${requestId}`)
      setSelected(result.request)
    } catch (openError) {
      setError(errorText(openError))
    }
  }

  async function runAction(actionName: 'verify' | 'matching' | 'escalate' | 'confirm' | 'expire' | 'cancel' | 'fulfill', body: Record<string, unknown> = {}) {
    if (!selected) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result = await apiFetch<{ request: SosRequest }>(`/requests/${selected.id}/${actionName}`, {
        method: 'POST',
        body,
      })
      setSelected(result.request)
      if (user) await loadData(user)
      setNotice(`Action "${actionName}" completed. Status: ${result.request.status}`)
    } catch (actionError) {
      setError(errorText(actionError))
    } finally {
      setBusy(false)
    }
  }

  async function handleFulfill() {
    if (!selected) return
    const units = Number(window.prompt(`Units fulfilled (1-${selected.unitsRequired})`, String(selected.unitsRequired)))
    if (!Number.isInteger(units)) return
    await runAction('fulfill', { unitsFulfilled: units })
  }

  async function handleCancel() {
    if (!selected) return
    const reason = window.prompt('Cancel reason (optional)', '') ?? ''
    await runAction('cancel', reason ? { reason } : {})
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const body: Record<string, unknown> = {
        type: 'SOS',
        priority: form.priority,
        bloodGroup: form.bloodGroup,
        component: form.component,
        unitsRequired: Number(form.unitsRequired),
        patientName: form.patientName.trim(),
        state: form.state.trim(),
        district: form.district.trim(),
        searchRadiusKm: Number(form.searchRadiusKm),
      }
      if (form.patientAge) body.patientAge = Number(form.patientAge)
      if (form.patientGender) body.patientGender = form.patientGender
      if (form.hospitalId) body.hospitalId = form.hospitalId
      else body.hospitalName = form.hospitalName.trim()
      if (form.city.trim()) body.city = form.city.trim()
      if (form.area.trim()) body.area = form.area.trim()
      if (form.neededBy) body.neededBy = new Date(form.neededBy).toISOString()
      if (form.contactPhone.trim()) body.contactPhone = form.contactPhone.trim()

      const result = await apiFetch<{ request: SosRequest; idempotent: boolean }>('/requests', {
        method: 'POST',
        headers: { 'Idempotency-Key': newIdempotencyKey() },
        body,
      })
      setSelected(result.request)
      if (user) await loadData(user)
      setNotice(
        `${result.idempotent ? 'Existing request returned' : 'SOS created'}: ${result.request.code} (${result.request.status}). Hospital staff must verify it before matching starts.`,
      )
    } catch (createError) {
      setError(errorText(createError))
    } finally {
      setBusy(false)
    }
  }

  async function respondToMatch(matchId: string, response: 'accept' | 'decline') {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const body = response === 'decline' ? { reason: 'Declined from web app' } : {}
      const result = await apiFetch<{ idempotent: boolean; match: { status: string }; request: { code: string; status: string } }>(
        `/matches/${matchId}/${response}`,
        { method: 'POST', body },
      )
      if (user) await loadData(user)
      setNotice(`Match ${response === 'accept' ? 'accepted' : 'declined'} for ${result.request.code}. Request status: ${result.request.status}.`)
    } catch (responseError) {
      setError(errorText(responseError))
    } finally {
      setBusy(false)
    }
  }

  const visibleRequests = useMemo(() => {
    const closed = ['FULFILLED', 'CANCELLED', 'EXPIRED']
    if (filter === 'open') return requests.filter(item => !closed.includes(item.status))
    if (filter === 'closed') return requests.filter(item => closed.includes(item.status))
    return requests
  }, [requests, filter])

  if (checkingSession) {
    return <div className="sos-live"><div className="panel sos-card">Checking API session...</div></div>
  }

  if (!user) {
    return (
      <div className="sos-live">
        <div className="page-header">
          <div>
            <small>LIVE API · SOS WORKFLOW</small>
            <h1>Live SOS (connected to the PULSE CONNECT API)</h1>
            <p>This screen uses real database records from the API. It never shows sample donors or fake responses.</p>
          </div>
          <span className="sos-badge live">Live API</span>
        </div>
        <div className="sos-grid">
          <form className="panel sos-card" onSubmit={handleLogin}>
            <h2>Sign in to the API</h2>
            <p className="sos-muted">
              Use your email or phone and password. The refresh token is stored in an HttpOnly cookie. The existing
              demo login on the landing page is a UI sample only and is not connected to the API.
            </p>
            <div className="form">
              <label>
                Email or phone
                <input value={identifier} onChange={event => setIdentifier(event.target.value)} autoComplete="username" required />
              </label>
              <label>
                Password
                <input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required />
              </label>
            </div>
            {error && <p className="sos-error" role="alert">{error}</p>}
            {notice && <p className="sos-success">{notice}</p>}
            <button className="primary wide" type="submit" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
          </form>
          <div className="panel sos-card">
            <h2>Before you sign in</h2>
            <ul className="sos-muted">
              <li>New self-registered accounts stay <strong>PENDING_VERIFICATION</strong> until a Super Admin activates them.</li>
              <li>Demo seed accounts have no password. Create a Super Admin with <code>npm run auth:create-admin</code> in <code>server/</code>.</li>
              <li>Donors only see matches offered to their own donor profile. Patient names and contact numbers are never shown to donors.</li>
              <li>Blood compatibility and donor eligibility are confirmed by qualified hospital and blood-bank staff. This app never guarantees blood availability.</li>
            </ul>
            <p className="sos-muted">API base URL: <code>{API_BASE_URL}</code></p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>LIVE API · SOS WORKFLOW</small>
          <h1>Live SOS coordination</h1>
          <p>Signed in as {user.fullName} · roles: {user.roles.join(', ')}. Data below comes from the PostgreSQL database through the API.</p>
        </div>
        <div className="header-actions">
          <span className="sos-badge live">Live API</span>
          <button className="outline" type="button" onClick={handleLogout}>Sign out</button>
        </div>
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success">{notice}</p>}

      <div className="panel sos-disclaimer">
        <strong>Safety:</strong> PULSE CONNECT proposes candidates only. Qualified hospital and blood-bank staff must
        confirm ABO/Rh compatibility, cross-match and donor eligibility. Blood availability is never guaranteed.
        Notifications are stored as queued records only; no real messages are sent in this phase.
      </div>

      {isDonor && (
        <div className="panel sos-card">
          <h2>My donor matches</h2>
          <p className="sos-muted">You only see matches for your own donor profile. Patient identity and contact details are hidden.</p>
          {donorMatches.length === 0 && <p className="sos-muted">No matches yet. Your donor profile must be verified, available and have data-processing and location-sharing consent.</p>}
          {donorMatches.map(match => (
            <div className="sos-match" key={match.id}>
              <div>
                <strong>{match.request.code} · {label(match.request.bloodGroup)} · {label(match.request.component)} · {match.request.unitsRequired} unit(s)</strong>
                <small>
                  {match.request.priority} · {match.request.hospitalName} · {match.request.district}, {match.request.state}
                  {match.distanceBand ? ` · approx. ${match.distanceBand}` : ''}
                </small>
                <small>Status: {label(match.status)} · Wave {match.wave}{match.expiresAt ? ` · respond by ${new Date(match.expiresAt).toLocaleString()}` : ''}</small>
                {match.compatibilityNote && <small>{match.compatibilityNote}</small>}
              </div>
              <div className="sos-actions">
                {isSyntheticRecord({ hospitalName: match.request.hospitalName, code: match.request.code }) && <span className="sos-badge demo">Synthetic demo record</span>}
                {match.status === 'NOTIFIED' && (
                  <>
                    <button className="primary" type="button" disabled={busy} onClick={() => respondToMatch(match.id, 'accept')}>Accept</button>
                    <button className="outline" type="button" disabled={busy} onClick={() => respondToMatch(match.id, 'decline')}>Decline</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={canCreate ? 'sos-grid' : ''}>
        {canCreate && (
          <form className="panel sos-card" onSubmit={handleCreate}>
            <h2>Create SOS request</h2>
            <p className="sos-muted">The request is saved as PENDING. Hospital staff verify it, then start matching. Contact phone is encrypted and never returned.</p>
            <div className="sos-form-grid">
              <label>Blood group
                <select value={form.bloodGroup} onChange={event => setForm({ ...form, bloodGroup: event.target.value })}>
                  {BLOOD_GROUPS.map(group => <option key={group} value={group}>{label(group)}</option>)}
                </select>
              </label>
              <label>Component
                <select value={form.component} onChange={event => setForm({ ...form, component: event.target.value })}>
                  {COMPONENTS.map(component => <option key={component} value={component}>{label(component)}</option>)}
                </select>
              </label>
              <label>Priority
                <select value={form.priority} onChange={event => setForm({ ...form, priority: event.target.value })}>
                  {PRIORITIES.map(priority => <option key={priority} value={priority}>{label(priority)}</option>)}
                </select>
              </label>
              <label>Units required
                <input type="number" min="1" max="10" value={form.unitsRequired} onChange={event => setForm({ ...form, unitsRequired: event.target.value })} required />
              </label>
              <label>Patient name
                <input value={form.patientName} onChange={event => setForm({ ...form, patientName: event.target.value })} placeholder="Synthetic test name only" required />
              </label>
              <label>Patient age (optional)
                <input type="number" min="0" max="120" value={form.patientAge} onChange={event => setForm({ ...form, patientAge: event.target.value })} />
              </label>
              <label>Patient gender (optional)
                <select value={form.patientGender} onChange={event => setForm({ ...form, patientGender: event.target.value })}>
                  <option value="">Not specified</option>
                  <option value="FEMALE">Female</option>
                  <option value="MALE">Male</option>
                  <option value="OTHER">Other</option>
                  <option value="UNDISCLOSED">Undisclosed</option>
                </select>
              </label>
              <label>Verified hospital (directory)
                <select value={form.hospitalId} onChange={event => setForm({ ...form, hospitalId: event.target.value })}>
                  <option value="">Other / not listed</option>
                  {hospitals.map(hospital => <option key={hospital.id} value={hospital.id}>{hospital.name} · {hospital.city}</option>)}
                </select>
              </label>
              {!form.hospitalId && (
                <label>Hospital name
                  <input value={form.hospitalName} onChange={event => setForm({ ...form, hospitalName: event.target.value })} placeholder="Hospital not in the verified directory" required />
                </label>
              )}
              <label>State
                <input value={form.state} onChange={event => setForm({ ...form, state: event.target.value })} required />
              </label>
              <label>District
                <input value={form.district} onChange={event => setForm({ ...form, district: event.target.value })} required />
              </label>
              <label>City (optional)
                <input value={form.city} onChange={event => setForm({ ...form, city: event.target.value })} />
              </label>
              <label>Area (optional, coarse)
                <input value={form.area} onChange={event => setForm({ ...form, area: event.target.value })} />
              </label>
              <label>Search radius (km)
                <input type="number" min="1" max="100" value={form.searchRadiusKm} onChange={event => setForm({ ...form, searchRadiusKm: event.target.value })} required />
              </label>
              <label>Needed by (optional)
                <input type="datetime-local" value={form.neededBy} onChange={event => setForm({ ...form, neededBy: event.target.value })} />
              </label>
              <label>Contact phone (optional, encrypted)
                <input value={form.contactPhone} onChange={event => setForm({ ...form, contactPhone: event.target.value })} placeholder="+919876543210" />
              </label>
            </div>
            <button className="primary wide" type="submit" disabled={busy}>{busy ? 'Creating...' : 'Create SOS request'}</button>
          </form>
        )}

        <div className="sos-stack">
          {canListRequests && (
            <div className="panel sos-card">
              <div className="sos-card-head">
                <h2>Requests visible to you</h2>
                <div className="sos-tabs">
                  {(['all', 'open', 'closed'] as const).map(tab => (
                    <button key={tab} type="button" className={filter === tab ? 'selected' : ''} onClick={() => setFilter(tab)}>{tab}</button>
                  ))}
                </div>
              </div>
              {visibleRequests.length === 0 && <p className="sos-muted">No requests in this scope yet.</p>}
              {visibleRequests.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`sos-item ${selected?.id === item.id ? 'selected' : ''}`}
                  onClick={() => openRequest(item.id)}
                >
                  <span>
                    <strong>{item.code} · {label(item.bloodGroup)} · {label(item.component)} · {item.unitsRequired}u</strong>
                    <small>{item.priority} · {item.hospital.name} · {item.district}, {item.state}</small>
                  </span>
                  <span className="sos-item-status">
                    {item.isDuplicateSuspect && <em>Duplicate suspect</em>}
                    {isSyntheticRecord(item) && <span className="sos-badge demo">Synthetic demo</span>}
                    <b>{item.status}</b>
                    {item.escalated && <i>Escalated</i>}
                  </span>
                </button>
              ))}
            </div>
          )}

          {selected && (
            <div className="panel sos-card">
              <div className="sos-card-head">
                <h2>{selected.code} · {selected.status}</h2>
                <div className="sos-actions">
                  {isSyntheticRecord(selected) ? <span className="sos-badge demo">Synthetic demo record</span> : <span className="sos-badge live">Live API record</span>}
                  <button className="outline" type="button" onClick={() => openRequest(selected.id)}>Refresh</button>
                </div>
              </div>
              <div className="sos-meta">
                <span><small>Patient</small><strong>{selected.patientName}</strong></span>
                <span><small>Hospital</small><strong>{selected.hospital.name}</strong></span>
                <span><small>Location</small><strong>{selected.district}, {selected.state}</strong></span>
                <span><small>Requirement</small><strong>{label(selected.bloodGroup)} · {label(selected.component)} · {selected.unitsRequired}u</strong></span>
                <span><small>Priority</small><strong>{selected.priority}</strong></span>
                <span><small>Contact phone</small><strong>{selected.hasContactPhone ? 'Stored encrypted (hidden)' : 'Not provided'}</strong></span>
              </div>
              {selected.escalated && <p className="sos-muted">Backup escalation is active. Staff should keep coordinating alternatives.</p>}
              {selected.isDuplicateSuspect && <p className="sos-muted">This request looks similar to a recent request and is flagged for staff review.</p>}

              <div className="sos-actions">
                {selected.status === 'PENDING' && canVerify && <button className="primary" type="button" disabled={busy} onClick={() => runAction('verify')}>Verify (hospital staff)</button>}
                {selected.status === 'VERIFIED' && canCoordinate && <button className="primary" type="button" disabled={busy} onClick={() => runAction('matching')}>Start matching</button>}
                {selected.status === 'MATCHING' && canCoordinate && !selected.escalated && <button className="outline" type="button" disabled={busy} onClick={() => runAction('escalate')}>Escalate to backup</button>}
                {selected.status === 'MATCHED' && canCoordinate && <button className="primary" type="button" disabled={busy} onClick={() => runAction('confirm')}>Confirm in progress</button>}
                {selected.status === 'IN_PROGRESS' && canCoordinate && <button className="primary" type="button" disabled={busy} onClick={handleFulfill}>Mark fulfilled</button>}
                {!['FULFILLED', 'CANCELLED', 'EXPIRED'].includes(selected.status) && (
                  <button className="outline" type="button" disabled={busy} onClick={handleCancel}>Cancel request</button>
                )}
                {!['FULFILLED', 'CANCELLED', 'EXPIRED'].includes(selected.status) && canCoordinate && (
                  <button className="outline" type="button" disabled={busy} onClick={() => runAction('expire')}>Expire</button>
                )}
              </div>
              {!canVerify && selected.status === 'PENDING' && <p className="sos-muted">Waiting for authorized hospital staff (linked to this hospital) to verify.</p>}

              {selected.matches && selected.matches.length > 0 && (
                <div className="sos-section">
                  <h3>Donor candidates ({selected.matches.length})</h3>
                  <p className="sos-muted">Donor identities, contacts and exact locations are hidden. Distances are coarse bands.</p>
                  {selected.matches.map(match => (
                    <div className="sos-match" key={match.id}>
                      <div>
                        <strong>{match.donorLabel} · Wave {match.wave} · {label(match.status)}</strong>
                        <small>{match.distanceBand ? `Approx. ${match.distanceBand}` : 'Approx. distance unknown'}{match.expiresAt ? ` · respond by ${new Date(match.expiresAt).toLocaleString()}` : ''}</small>
                        <small>{match.compatibilityNote}</small>
                      </div>
                      {match.response && <span className="sos-badge live">{label(match.response.type)}</span>}
                    </div>
                  ))}
                </div>
              )}

              {selected.timeline && (
                <div className="sos-section">
                  <h3>Status history</h3>
                  {selected.timeline.map(entry => (
                    <div className="sos-timeline" key={entry.id}>
                      <b>{label(entry.type)}</b>
                      <span>{entry.message}<small>{new Date(entry.createdAt).toLocaleString()}{entry.actorRole ? ` · ${entry.actorRole}` : ''}</small></span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
