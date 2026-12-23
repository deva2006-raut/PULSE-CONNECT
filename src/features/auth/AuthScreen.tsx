import { useState, type FormEvent } from 'react'
import { ArrowRight, Droplets, ShieldCheck } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext.tsx'
import { errorText } from '../../api/format.ts'

type AuthMode = 'login' | 'register'

const ROLE_OPTIONS: Array<{ value: 'DONOR' | 'PATIENT'; label: string }> = [
  { value: 'PATIENT', label: 'Patient / attendant' },
  { value: 'DONOR', label: 'Donor' },
]

export default function AuthScreen({
  initialMode = 'login',
  onBack,
  onSuccess,
}: {
  initialMode?: AuthMode
  onBack: () => void
  onSuccess: () => void
}) {
  const { login, register, sessionExpired, clearExpiredAlert } = useAuth()
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Login fields
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')

  // Register fields
  const [fullName, setFullName] = useState('')
  const [contactType, setContactType] = useState<'email' | 'phone'>('email')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [registerPassword, setRegisterPassword] = useState('')
  const [role, setRole] = useState<'DONOR' | 'PATIENT'>('PATIENT')
  const [accepted, setAccepted] = useState(false)

  function switchMode(next: AuthMode) {
    setMode(next)
    setError('')
  }

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!identifier.trim() || !password) {
      setError('Enter your email or phone and your password.')
      return
    }
    setBusy(true)
    try {
      await login(identifier, password)
      setPassword('')
      clearExpiredAlert()
      onSuccess()
    } catch (loginError) {
      setError(errorText(loginError))
    } finally {
      setBusy(false)
    }
  }

  async function handleRegister(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (fullName.trim().length < 2) {
      setError('Enter your full name (at least 2 characters).')
      return
    }
    if (contactType === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (contactType === 'phone' && !/^\+[1-9]\d{7,14}$/.test(phone.trim())) {
      setError('Enter a phone number in international format, for example +919876543210.')
      return
    }
    if (registerPassword.length < 1) {
      setError('Enter a password.')
      return
    }
    if (!accepted) {
      setError('Confirm that you agree to the privacy and coordination terms.')
      return
    }
    setBusy(true)
    try {
      const message = await register({
        fullName: fullName.trim(),
        ...(contactType === 'email' ? { email: email.trim() } : { phone: phone.trim() }),
        password: registerPassword,
        role,
      })
      setNotice(`${message} You can sign in after an administrator activates your account.`)
      setIdentifier(contactType === 'email' ? email.trim() : phone.trim())
      setRegisterPassword('')
      setMode('login')
    } catch (registerError) {
      setError(errorText(registerError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <button className="landing-brand" type="button" onClick={onBack} aria-label="Back to home">
        <span className="brand-mark"><Droplets size={19} fill="currentColor" /></span>
        pulse<span className="brand-accent">connect</span>
      </button>
      <div className="auth-layout">
        <div className="auth-copy">
          <span className="panel-kicker">TRUSTED EMERGENCY COORDINATION</span>
          <h1>Move blood where it is needed.</h1>
          <p>Secure access for donors, patients, attendants, hospitals, and blood-service teams. This screen uses the live PULSE CONNECT API.</p>
          <div className="auth-proof">
            <ShieldCheck size={18} />
            <span>
              <strong>Privacy-first by design</strong>
              <small>Minimal personal data. Verified coordination only.</small>
            </span>
          </div>
        </div>
        <div className="panel auth-card">
          {sessionExpired && (
            <p className="sos-error" role="alert">Your session ended or was revoked. Sign in again to continue.</p>
          )}
          <div className="auth-tabs">
            <button type="button" className={mode === 'login' ? 'selected' : ''} onClick={() => switchMode('login')}>Sign in</button>
            <button type="button" className={mode === 'register' ? 'selected' : ''} onClick={() => switchMode('register')}>Create account</button>
          </div>
          {mode === 'login' ? (
            <form onSubmit={handleLogin} noValidate>
              <h2>Welcome back</h2>
              <p>Continue coordinating safely.</p>
              <label>
                Email or phone
                <input
                  value={identifier}
                  onChange={event => setIdentifier(event.target.value)}
                  autoComplete="username"
                  placeholder="name@example.com or +919876543210"
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  required
                />
              </label>
              {error && <p className="sos-error" role="alert">{error}</p>}
              {notice && <p className="sos-success" role="status">{notice}</p>}
              <button className="primary wide" type="submit" disabled={busy}>
                {busy ? 'Signing in...' : 'Sign in securely'} <ArrowRight size={16} />
              </button>
              <small className="auth-note">
                <ShieldCheck size={13} /> Access tokens stay in memory. The refresh token is an HttpOnly cookie.
              </small>
            </form>
          ) : (
            <form onSubmit={handleRegister} noValidate>
              <h2>Join PulseConnect</h2>
              <p>Choose your account type. Self-registration supports donor and patient accounts.</p>
              <label>
                Account type
                <select value={role} onChange={event => setRole(event.target.value as 'DONOR' | 'PATIENT')}>
                  {ROLE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label>
                Full name
                <input value={fullName} onChange={event => setFullName(event.target.value)} autoComplete="name" required />
              </label>
              <label>
                Contact method
                <select value={contactType} onChange={event => setContactType(event.target.value as 'email' | 'phone')}>
                  <option value="email">Email</option>
                  <option value="phone">Phone (international format)</option>
                </select>
              </label>
              {contactType === 'email' ? (
                <label>
                  Email
                  <input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" placeholder="name@example.com" required />
                </label>
              ) : (
                <label>
                  Phone
                  <input value={phone} onChange={event => setPhone(event.target.value)} autoComplete="tel" placeholder="+919876543210" required />
                </label>
              )}
              <label>
                Password
                <input type="password" value={registerPassword} onChange={event => setRegisterPassword(event.target.value)} autoComplete="new-password" required />
              </label>
              <label className="privacy-check">
                <input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} />
                I agree to the privacy and coordination terms.
              </label>
              {error && <p className="sos-error" role="alert">{error}</p>}
              {notice && <p className="sos-success" role="status">{notice}</p>}
              <button className="primary wide" type="submit" disabled={busy}>
                {busy ? 'Creating account...' : 'Create account'} <ArrowRight size={16} />
              </button>
              <small className="auth-note">
                <ShieldCheck size={13} /> New accounts stay PENDING_VERIFICATION until an administrator activates them. Hospital and blood bank staff accounts are linked by an administrator.
              </small>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
