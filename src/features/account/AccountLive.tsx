import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { LogOut, ShieldCheck } from 'lucide-react'
import { apiFetch, type UserPublic } from '../../api/client.ts'
import { errorText, formatDate, label } from '../../api/format.ts'
import { useAuth } from '../../auth/AuthContext.tsx'

interface SessionInfo {
  id: string
  userAgent: string | null
  createdAt: string
  expiresAt: string
}

export default function AccountLive({ user }: { user: UserPublic }) {
  const { logout, refreshUser } = useAuth()
  const [fullName, setFullName] = useState(user.fullName)
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadSessions = useCallback(async () => {
    const result = await apiFetch<{ items: SessionInfo[] }>('/auth/sessions')
    setSessions(result.items)
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      setError('')
      try {
        await loadSessions()
      } catch (loadError) {
        if (active) setError(errorText(loadError))
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [loadSessions])

  async function saveProfile(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (fullName.trim().length < 2) {
      setError('Full name must be at least 2 characters.')
      return
    }
    setBusy(true)
    try {
      await apiFetch<{ user: UserPublic }>('/users/me', { method: 'PATCH', body: { fullName: fullName.trim() } })
      await refreshUser()
      setNotice('Profile name updated.')
    } catch (saveError) {
      setError(errorText(saveError))
    } finally {
      setBusy(false)
    }
  }

  async function revokeSession(session: SessionInfo) {
    if (!window.confirm('Revoke this session? The device will need to sign in again.')) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiFetch(`/auth/sessions/${session.id}`, { method: 'DELETE' })
      await loadSessions()
      setNotice('Session revoked.')
    } catch (revokeError) {
      setError(errorText(revokeError))
    } finally {
      setBusy(false)
    }
  }

  async function revokeAll() {
    if (!window.confirm('Sign out of every session on all devices? You will need to sign in again on this device too.')) return
    setBusy(true)
    setError('')
    try {
      await apiFetch('/auth/sessions', { method: 'DELETE' })
      await logout()
    } catch (revokeError) {
      setError(errorText(revokeError))
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    await logout()
  }

  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>ACCOUNT · LIVE API</small>
          <h1>Account &amp; sessions</h1>
          <p>Your profile, role permissions and active sessions from the API. Tokens are never displayed or written to storage.</p>
        </div>
        <div className="live-head-actions">
          <span className="sos-badge live">Live API</span>
          <button className="outline" type="button" disabled={busy} onClick={() => void signOut()}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success" role="status">{notice}</p>}

      <div className="live-grid two" style={{ alignItems: 'start' }}>
        <div className="live-card">
          <h2>Profile</h2>
          <p className="live-muted">From GET /auth/me. Only the display name can be changed with the current API.</p>
          <div className="live-kv">
            <div><small>User id</small><strong>{user.id}</strong></div>
            <div><small>Status</small><strong>{user.status}</strong></div>
            <div><small>Email</small><strong>{user.email ?? '—'}</strong></div>
            <div><small>Phone</small><strong>{user.phone ?? '—'}</strong></div>
            <div><small>Roles</small><strong>{user.roles.map(label).join(', ') || '—'}</strong></div>
            <div><small>Member since</small><strong>{formatDate(user.createdAt)}</strong></div>
          </div>
          <form onSubmit={saveProfile} noValidate>
            <div className="live-form-grid">
              <label className="span-2">Display name
                <input value={fullName} onChange={event => setFullName(event.target.value)} autoComplete="name" required />
              </label>
            </div>
            <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save name'}</button>
          </form>

          <h3 style={{ marginTop: 18 }}>Permissions on your account</h3>
          <p className="live-muted">The server checks these permissions on every request. Hiding a button is not security.</p>
          <div className="segmented">
            {user.permissions.length === 0 && <span className="live-chip">No permissions</span>}
            {user.permissions.map(permission => <span className="live-chip info" key={permission}>{permission}</span>)}
          </div>
        </div>

        <div className="live-card">
          <div className="live-card-head">
            <div>
              <h2><ShieldCheck size={16} /> Active sessions</h2>
              <p className="live-muted">From GET /auth/sessions. Revoke a session if a device should no longer have access.</p>
            </div>
            <button className="outline" type="button" disabled={busy || sessions.length === 0} onClick={() => void revokeAll()}>
              Sign out all
            </button>
          </div>
          {loading && <div className="state-box" role="status"><strong>Loading sessions</strong>Reading active sessions from the API...</div>}
          {!loading && sessions.length === 0 && <div className="state-box"><strong>No active sessions returned</strong>Try refreshing after signing in again.</div>}
          {!loading && sessions.map(session => (
            <div className="consent-row" key={session.id}>
              <span>
                <strong>{session.userAgent ?? 'Unknown device'}</strong>
                <small>Signed in {formatDate(session.createdAt)} · expires {formatDate(session.expiresAt)}</small>
              </span>
              <button className="outline" type="button" disabled={busy} onClick={() => void revokeSession(session)}>Revoke</button>
            </div>
          ))}
          <p className="live-note">Session list shows refresh-token families. Access tokens expire quickly and are held in memory only.</p>
        </div>
      </div>
    </div>
  )
}
