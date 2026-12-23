import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Building2, Plus, Search } from 'lucide-react'
import { apiFetch, type HospitalPublic } from '../../api/client.ts'
import { errorText, isSyntheticValue, label } from '../../api/format.ts'

interface HospitalRegistrationForm {
  name: string
  registrationNumber: string
  type: string
  phone: string
  email: string
  state: string
  district: string
  city: string
  area: string
  address: string
}

const EMPTY_FORM: HospitalRegistrationForm = {
  name: '',
  registrationNumber: '',
  type: 'HOSPITAL',
  phone: '',
  email: '',
  state: 'Maharashtra',
  district: 'Nagpur',
  city: 'Nagpur',
  area: '',
  address: '',
}

const HOSPITAL_TYPES = ['HOSPITAL', 'CLINIC', 'NURSING_HOME', 'MEDICAL_COLLEGE', 'TRAUMA_CENTRE']

export default function HospitalsLive() {
  const [hospitals, setHospitals] = useState<HospitalPublic[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<HospitalRegistrationForm>(EMPTY_FORM)

  const load = useCallback(async () => {
    const result = await apiFetch<{ items: HospitalPublic[] }>('/hospitals?limit=50')
    setHospitals(result.items)
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      setError('')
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
  }, [load])

  const normalized = query.trim().toLowerCase()
  const visible = hospitals.filter(item =>
    `${item.name} ${item.type} ${item.city} ${item.district} ${item.state}`.toLowerCase().includes(normalized),
  )

  async function registerHospital(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (form.name.trim().length < 2) {
      setError('Enter the hospital name.')
      return
    }
    if (!/^[A-Za-z0-9/_-]{3,80}$/.test(form.registrationNumber.trim())) {
      setError('Use 3-80 letters, digits, /, _ or - for the registration number.')
      return
    }
    if (!/^\+[1-9]\d{7,14}$/.test(form.phone.trim())) {
      setError('Enter a phone number in international format, for example +919876543210.')
      return
    }
    if (!form.state.trim() || !form.district.trim() || !form.city.trim()) {
      setError('State, district and city are required.')
      return
    }
    if (!window.confirm('Submit this hospital for verification? It stays PENDING until a platform admin reviews it.')) return
    setBusy(true)
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        registrationNumber: form.registrationNumber.trim(),
        type: form.type,
        phone: form.phone.trim(),
        state: form.state.trim(),
        district: form.district.trim(),
        city: form.city.trim(),
      }
      if (form.email.trim()) payload.email = form.email.trim()
      if (form.area.trim()) payload.area = form.area.trim()
      if (form.address.trim()) payload.address = form.address.trim()
      const created = await apiFetch<{ hospital: { name: string; verificationStatus: string } }>('/hospitals/register', {
        method: 'POST',
        body: payload,
      })
      setNotice(`${created.hospital.name} registered with status ${created.hospital.verificationStatus}. A platform admin must verify it before it appears in the verified directory.`)
      setForm(EMPTY_FORM)
      setShowForm(false)
      await load()
    } catch (registerError) {
      setError(errorText(registerError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sos-live">
      <div className="page-header">
        <div>
          <small>VERIFIED DIRECTORY · LIVE API</small>
          <h1>Verified hospitals</h1>
          <p>Search verified hospitals from GET /hospitals. Only verified facilities appear here. Blood bank directory data is available to authorized staff in the facilities console.</p>
        </div>
        <div className="live-head-actions">
          <span className="sos-badge live">Live API</span>
          <button className="primary" type="button" onClick={() => setShowForm(!showForm)}>
            <Plus size={16} /> {showForm ? 'Close form' : 'Register hospital'}
          </button>
        </div>
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success" role="status">{notice}</p>}

      {showForm && (
        <form className="live-card" onSubmit={registerHospital} noValidate>
          <h2>Register a hospital</h2>
          <p className="live-muted">POST /hospitals/register. Registration stays PENDING until a platform admin verifies it. Do not enter real patient data.</p>
          <div className="live-form-grid">
            <label>Hospital name<input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} required /></label>
            <label>Registration number<input value={form.registrationNumber} onChange={event => setForm({ ...form, registrationNumber: event.target.value })} placeholder="MH-HOSP-001" required /></label>
            <label>Type
              <select value={form.type} onChange={event => setForm({ ...form, type: event.target.value })}>
                {HOSPITAL_TYPES.map(item => <option key={item} value={item}>{label(item)}</option>)}
              </select>
            </label>
            <label>Phone (international format)<input value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} placeholder="+919876543210" required /></label>
            <label>Email (optional)<input type="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></label>
            <label>State<input value={form.state} onChange={event => setForm({ ...form, state: event.target.value })} required /></label>
            <label>District<input value={form.district} onChange={event => setForm({ ...form, district: event.target.value })} required /></label>
            <label>City<input value={form.city} onChange={event => setForm({ ...form, city: event.target.value })} required /></label>
            <label>Area (optional)<input value={form.area} onChange={event => setForm({ ...form, area: event.target.value })} /></label>
            <label>Address (optional, stored encrypted)<input value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} /></label>
          </div>
          <div className="live-head-actions">
            <button className="primary" type="submit" disabled={busy}>{busy ? 'Submitting...' : 'Submit for verification'}</button>
            <button className="secondary" type="button" onClick={() => setShowForm(false)} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}

      <div className="live-card">
        <div className="live-card-head">
          <div>
            <h2>Hospital directory</h2>
            <p className="live-muted">Minimal public fields only: name, type, city, district and state.</p>
          </div>
          <label className="live-form-grid" style={{ margin: 0 }}>
            <span className="search" style={{ margin: 0 }}>
              <Search size={15} />
              <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, city, district or state" aria-label="Search verified hospitals" />
            </span>
          </label>
        </div>

        {loading && <div className="state-box" role="status"><strong>Loading hospitals</strong>Reading the verified directory from the API...</div>}
        {!loading && hospitals.length === 0 && (
          <div className="state-box"><strong>No verified hospitals yet</strong>Register a hospital or wait for a platform admin to verify a pending registration.</div>
        )}
        {!loading && hospitals.length > 0 && visible.length === 0 && (
          <div className="state-box"><strong>No hospitals match your search</strong>Try another name, city, district or state.</div>
        )}
        {!loading && visible.length > 0 && (
          <div className="live-grid three" style={{ marginTop: 12 }}>
            {visible.map(hospital => (
              <div className="live-card" key={hospital.id}>
                <div className="live-card-head">
                  <span className="stat-icon blue"><Building2 size={17} /></span>
                  <span className="live-chip ok">Verified</span>
                </div>
                <h3>{hospital.name} {isSyntheticValue(hospital.name) && <span className="live-chip warn">Synthetic</span>}</h3>
                <p className="live-muted">{label(hospital.type)} · {hospital.city}, {hospital.district}, {hospital.state}</p>
              </div>
            ))}
          </div>
        )}
        <p className="live-note">Missing API: there is no public verified blood-bank directory endpoint yet. Blood bank registration is supported in Hospitals &amp; blood banks, and authorized staff see verified network availability in the Network &amp; transfers tab.</p>
      </div>
    </div>
  )
}
