import { useEffect, useState, type FormEvent } from 'react'
import { API_BASE_URL, ApiError, apiFetch, apiLogin, apiLogout, setAccessToken, tryRefresh } from '../../api/client.ts'
import type { SosRequest, UserPublic } from '../../api/client.ts'
import '../sos/SosLive.css'
import './OrgLive.css'

type OrgTab = 'hospital' | 'blood-bank' | 'transfers'

interface HospitalOwner {
  id: string
  name: string
  type: string
  registrationNumber: string
  phone: string
  email: string | null
  state: string
  district: string
  city: string
  area: string | null
  address: string | null
  verificationStatus: string
  verifiedAt: string | null
}

interface HospitalDashboard {
  hospital: HospitalOwner
  requests: {
    total: number
    open: number
    byStatus: Array<{ status: string; count: number }>
    recent: SosRequest[]
  }
  staff: { total: number; active: number }
  bloodBanks: Array<{ id: string; name: string; verificationStatus: string }>
}

interface StaffMember {
  id: string
  userId: string
  fullName: string
  staffRole: string
  isActive: boolean
}

interface BloodBankOwner {
  id: string
  name: string
  licenseNumber: string
  hospitalId: string | null
  phone: string
  email: string | null
  state: string
  district: string
  city: string
  area: string | null
  address: string | null
  verificationStatus: string
}

interface InventoryUnit {
  id: string
  unitCode: string
  component: string
  componentName: string
  bloodGroup: string
  collectionDate: string
  expiryDate: string
  status: string
  screeningStatus: string
  storageLocation: string | null
  activeReservationId: string | null
  isExpired: boolean
  daysToExpiry: number
}

interface Reservation {
  id: string
  unitCode: string
  component: string
  bloodGroup: string
  status: string
  expiresAt: string
  requestId: string | null
  notes: string | null
}

interface LowStockAlert {
  component: string
  availableUnits: number
  threshold: number
  shortfall: number
}

interface NearExpiryAlert {
  unitId: string
  unitCode: string
  component: string
  bloodGroup: string
  status: string
  expiryDate: string
  daysLeft: number
}

interface InventorySummary {
  items: Array<{ component: string; bloodGroup: string; available: number; reserved: number; quarantined: number; expired: number; other: number; total: number }>
  totals: { units: number; available: number; reserved: number; quarantined: number; expired: number; other: number }
  thresholds: Record<string, number>
}

interface BankDashboard {
  bloodBank: BloodBankOwner
  inventory: { summary: InventorySummary; alerts: { lowStock: LowStockAlert[]; nearExpiry: NearExpiryAlert[] } }
  reservations: { active: number }
  transfers: { outgoingOpen: number; incomingOpen: number }
}

interface TransferItem {
  id: string
  inventoryUnitId: string
  unitCode: string
  component: string
  bloodGroup: string
  expiryDate: string
  unitStatus: string
  receivedAt: string | null
}

interface Transfer {
  id: string
  code: string
  status: string
  fromBloodBank: { id: string; name: string }
  toHospital: { id: string; name: string } | null
  toBloodBank: { id: string; name: string } | null
  requestedBy: { id: string; fullName: string }
  rejectedReason: string | null
  dispatchNote: string | null
  dispatchedAt: string | null
  receivedAt: string | null
  createdAt: string
  items: TransferItem[]
}

interface HistoryEntry {
  action: string
  actorRole: string | null
  createdAt: string
  metadata: unknown
}

interface NetworkFacility {
  id: string
  kind: 'HOSPITAL' | 'BLOOD_BANK'
  name: string
  state: string
  district: string
  city: string
  hospitalId: string | null
  availableUnits: number
  availability: Array<{ component: string; bloodGroup: string; availableUnits: number }>
}

const COMPONENTS = ['WHOLE_BLOOD', 'PACKED_RBC', 'PLATELETS', 'PLASMA', 'CRYOPRECIPITATE']
const BLOOD_GROUPS = ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'BOMBAY_HH', 'RH_NULL', 'RARE_PHENOTYPE']
const INVENTORY_STATES = ['AVAILABLE', 'RESERVED', 'QUARANTINED', 'EXPIRED', 'ISSUED', 'IN_TRANSIT', 'TRANSFERRED', 'DISCARDED']
const REQUEST_STATUSES = ['PENDING', 'VERIFIED', 'MATCHING', 'MATCHED', 'IN_PROGRESS', 'FULFILLED', 'CANCELLED', 'EXPIRED']

const text = (value: string) => value.replaceAll('_', ' ')
const isSynthetic = (value: string) => value.includes('[DEMO]') || value.startsWith('DEMO-')
const todayIso = () => new Date().toISOString().slice(0, 10)

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Array.isArray(error.details)
      ? ` (${error.details.map(item => String((item as { message?: string }).message ?? '')).join('; ')})`
      : ''
    return `${error.message}${details}`
  }
  if (error instanceof TypeError) return `The API at ${API_BASE_URL} is not reachable. Start the server with: cd server && npm run dev`
  return error instanceof Error ? error.message : 'Something went wrong.'
}

const emptyHospitalForm = {
  name: '', registrationNumber: '', type: 'HOSPITAL', phone: '', email: '',
  state: 'Maharashtra', district: 'Nagpur', city: 'Nagpur', area: '', address: '',
}
const emptyBankForm = {
  name: '', licenseNumber: '', hospitalId: '', phone: '', email: '',
  state: 'Maharashtra', district: 'Nagpur', city: 'Nagpur', area: '', address: '',
}

export default function OrgLive() {
  const [user, setUser] = useState<UserPublic | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<OrgTab>('hospital')

  const [hospitals, setHospitals] = useState<HospitalOwner[]>([])
  const [hospitalId, setHospitalId] = useState('')
  const [hospitalDashboard, setHospitalDashboard] = useState<HospitalDashboard | null>(null)
  const [hospitalRequests, setHospitalRequests] = useState<SosRequest[]>([])
  const [requestFilter, setRequestFilter] = useState('')
  const [hospitalStaff, setHospitalStaff] = useState<StaffMember[]>([])
  const [showHospitalForm, setShowHospitalForm] = useState(false)
  const [hospitalForm, setHospitalForm] = useState(emptyHospitalForm)
  const [staffUserId, setStaffUserId] = useState('')
  const [staffRole, setStaffRole] = useState('COORDINATOR')
  const [hospitalEdit, setHospitalEdit] = useState({ phone: '', email: '', area: '', address: '' })

  const [banks, setBanks] = useState<BloodBankOwner[]>([])
  const [bankId, setBankId] = useState('')
  const [bankDashboard, setBankDashboard] = useState<BankDashboard | null>(null)
  const [units, setUnits] = useState<InventoryUnit[]>([])
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [invFilter, setInvFilter] = useState({ component: '', state: '' })
  const [showBankForm, setShowBankForm] = useState(false)
  const [bankForm, setBankForm] = useState(emptyBankForm)
  const [bankStaff, setBankStaff] = useState<StaffMember[]>([])
  const [bankStaffUserId, setBankStaffUserId] = useState('')
  const [bankStaffRole, setBankStaffRole] = useState('COORDINATOR')
  const [stockForm, setStockForm] = useState({
    component: 'PACKED_RBC', bloodGroup: 'O_NEG', collectionDate: todayIso(), expiryDate: '',
    screeningStatus: 'PENDING', storageLocation: '', unitCode: '',
  })

  const [pendingHospitals, setPendingHospitals] = useState<HospitalOwner[]>([])
  const [pendingBanks, setPendingBanks] = useState<BloodBankOwner[]>([])

  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [selectedTransfer, setSelectedTransfer] = useState<Transfer | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [network, setNetwork] = useState<NetworkFacility[]>([])
  const [transferForm, setTransferForm] = useState({ fromBloodBankId: '', targetKind: 'HOSPITAL' as 'HOSPITAL' | 'BLOOD_BANK', toId: '', unitIds: '', note: '' })

  const perms = user?.permissions ?? []
  const canReview = perms.includes('verifications.review')
  const canHospital = perms.includes('hospitals.manage.own')
  const canHospitalStaff = perms.includes('hospital_staff.manage')
  const canBank = perms.includes('bloodbanks.manage.own')
  const canBankStaff = perms.includes('bloodbank_staff.manage')
  const canInventoryRead = perms.includes('inventory.read')
  const canInventoryManage = perms.includes('inventory.manage')
  const canTransfers = perms.includes('transfers.manage')

  async function loadHospital(id: string, statusFilter = requestFilter) {
    if (!id) return
    const query = statusFilter ? `?limit=20&status=${statusFilter}` : '?limit=20'
    const [dashboard, requests] = await Promise.all([
      apiFetch<HospitalDashboard>(`/hospitals/${id}/dashboard`),
      apiFetch<{ items: SosRequest[] }>(`/hospitals/${id}/requests${query}`),
    ])
    setHospitalDashboard(dashboard)
    setHospitalRequests(requests.items)
    setHospitalEdit({
      phone: dashboard.hospital.phone,
      email: dashboard.hospital.email ?? '',
      area: dashboard.hospital.area ?? '',
      address: dashboard.hospital.address ?? '',
    })
    if (perms.includes('hospital_staff.manage')) {
      const staff = await apiFetch<{ items: StaffMember[] }>(`/hospitals/${id}/staff`)
      setHospitalStaff(staff.items)
    }
  }

  async function loadBank(id: string, filter = invFilter) {
    if (!id) return
    const params = new URLSearchParams({ limit: '100' })
    if (filter.component) params.set('component', filter.component)
    if (filter.state) params.set('state', filter.state)
    const [dashboard, inventory, activeReservations] = await Promise.all([
      apiFetch<BankDashboard>(`/blood-banks/${id}/dashboard`),
      apiFetch<{ items: InventoryUnit[] }>(`/blood-banks/${id}/inventory?${params.toString()}`),
      apiFetch<{ items: Reservation[] }>(`/blood-banks/${id}/inventory/reservations?status=ACTIVE&limit=50`),
    ])
    setBankDashboard(dashboard)
    setUnits(inventory.items)
    setReservations(activeReservations.items)
    if (perms.includes('bloodbank_staff.manage')) {
      const staff = await apiFetch<{ items: StaffMember[] }>(`/blood-banks/${id}/staff`)
      setBankStaff(staff.items)
    }
  }

  async function loadTransfersAndNetwork() {
    const [list, availability] = await Promise.all([
      apiFetch<{ items: Transfer[] }>('/transfers?limit=25'),
      apiFetch<{ items: NetworkFacility[] }>('/network/availability?limit=50'),
    ])
    setTransfers(list.items)
    setNetwork(availability.items)
  }

  async function loadAdminQueues() {
    const [h, b] = await Promise.all([
      apiFetch<{ items: HospitalOwner[] }>('/admin/hospitals?verificationStatus=PENDING&limit=25'),
      apiFetch<{ items: BloodBankOwner[] }>('/admin/blood-banks?verificationStatus=PENDING&limit=25'),
    ])
    setPendingHospitals(h.items)
    setPendingBanks(b.items)
  }

  async function loadSessionData(currentUser: UserPublic, activeTab: OrgTab = tab) {
    const currentPerms = currentUser.permissions
    const tasks: Array<Promise<void>> = []
    if (currentPerms.includes('hospitals.manage.own')) {
      tasks.push((async () => {
        const mine = await apiFetch<{ items: HospitalOwner[] }>('/hospitals/mine')
        setHospitals(mine.items)
        if (mine.items[0]) {
          setHospitalId(mine.items[0].id)
          await loadHospital(mine.items[0].id)
        } else {
          setHospitalDashboard(null)
        }
      })())
    }
    if (currentPerms.includes('bloodbanks.manage.own')) {
      tasks.push((async () => {
        const mine = await apiFetch<{ items: BloodBankOwner[] }>('/blood-banks/mine')
        setBanks(mine.items)
        if (mine.items[0]) {
          setBankId(mine.items[0].id)
          await loadBank(mine.items[0].id)
        } else {
          setBankDashboard(null)
        }
      })())
    }
    if (currentPerms.includes('verifications.review')) tasks.push(loadAdminQueues())
    if (currentPerms.includes('transfers.manage')) tasks.push(loadTransfersAndNetwork())
    await Promise.all(tasks)
    setNotice(`Signed in as ${currentUser.fullName} (${currentUser.roles.join(', ')})`)
    if (activeTab === 'blood-bank' && !currentPerms.includes('bloodbanks.manage.own')) {
      setNotice('Signed in. This account does not manage a blood bank. Register one to start.')
    }
  }

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const refreshed = await tryRefresh()
        if (refreshed && active) {
          const me = await apiFetch<{ user: UserPublic }>('/auth/me')
          if (active) {
            setUser(me.user)
            await loadSessionData(me.user)
          }
        }
      } catch {
        setAccessToken(null)
      } finally {
        if (active) setCheckingSession(false)
      }
    })()
    return () => { active = false }
  }, [])

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result = await apiLogin(identifier.trim(), password)
      setPassword('')
      setUser(result.user)
      await loadSessionData(result.user)
    } catch (loginError) {
      setError(errorText(loginError))
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    await apiLogout()
    setUser(null)
    setHospitals([]); setHospitalDashboard(null); setHospitalRequests([]); setHospitalStaff([])
    setBanks([]); setBankDashboard(null); setUnits([]); setReservations([]); setBankStaff([])
    setPendingHospitals([]); setPendingBanks([]); setTransfers([]); setSelectedTransfer(null); setNetwork([])
    setNotice('Signed out')
  }

  async function run(task: () => Promise<void>, successMessage?: string) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await task()
      if (successMessage) setNotice(successMessage)
    } catch (taskError) {
      setError(errorText(taskError))
    } finally {
      setBusy(false)
    }
  }

  // --- Hospital actions ---
  const submitHospitalRegistration = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const payload: Record<string, unknown> = {
        name: hospitalForm.name.trim(), registrationNumber: hospitalForm.registrationNumber.trim(), type: hospitalForm.type,
        phone: hospitalForm.phone.trim(), state: hospitalForm.state.trim(), district: hospitalForm.district.trim(), city: hospitalForm.city.trim(),
      }
      if (hospitalForm.email.trim()) payload.email = hospitalForm.email.trim()
      if (hospitalForm.area.trim()) payload.area = hospitalForm.area.trim()
      if (hospitalForm.address.trim()) payload.address = hospitalForm.address.trim()
      const created = await apiFetch<{ hospital: HospitalOwner }>('/hospitals/register', { method: 'POST', body: payload })
      setShowHospitalForm(false)
      setHospitalForm(emptyHospitalForm)
      const mine = await apiFetch<{ items: HospitalOwner[] }>('/hospitals/mine')
      setHospitals(mine.items)
      setHospitalId(created.hospital.id)
      await loadHospital(created.hospital.id)
      if (canReview) await loadAdminQueues()
    }, 'Hospital registered. It is PENDING until a platform admin verifies it.')
  }

  const saveHospitalProfile = (event: FormEvent) => {
    event.preventDefault()
    if (!hospitalId) return
    void run(async () => {
      const payload: Record<string, unknown> = {}
      if (hospitalEdit.phone.trim()) payload.phone = hospitalEdit.phone.trim()
      if (hospitalEdit.email.trim()) payload.email = hospitalEdit.email.trim()
      if (hospitalEdit.area.trim()) payload.area = hospitalEdit.area.trim()
      if (hospitalEdit.address.trim()) payload.address = hospitalEdit.address.trim()
      await apiFetch(`/hospitals/${hospitalId}`, { method: 'PATCH', body: payload })
      await loadHospital(hospitalId)
    }, 'Hospital profile updated')
  }

  const linkHospitalStaff = (event: FormEvent) => {
    event.preventDefault()
    if (!hospitalId) return
    void run(async () => {
      await apiFetch(`/hospitals/${hospitalId}/staff`, { method: 'POST', body: { userId: staffUserId.trim(), staffRole } })
      setStaffUserId('')
      await loadHospital(hospitalId)
    }, 'Staff account linked. The account roles update on its next request.')
  }

  const toggleHospitalStaff = (staff: StaffMember) => {
    if (!hospitalId) return
    void run(async () => {
      await apiFetch(`/hospitals/${hospitalId}/staff/${staff.id}`, { method: 'PATCH', body: { isActive: !staff.isActive } })
      await loadHospital(hospitalId)
    }, `Staff link ${staff.isActive ? 'deactivated' : 'reactivated'}`)
  }

  // --- Blood bank actions ---
  const submitBankRegistration = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const payload: Record<string, unknown> = {
        name: bankForm.name.trim(), licenseNumber: bankForm.licenseNumber.trim(), phone: bankForm.phone.trim(),
        state: bankForm.state.trim(), district: bankForm.district.trim(), city: bankForm.city.trim(),
      }
      if (bankForm.hospitalId) payload.hospitalId = bankForm.hospitalId
      if (bankForm.email.trim()) payload.email = bankForm.email.trim()
      if (bankForm.area.trim()) payload.area = bankForm.area.trim()
      if (bankForm.address.trim()) payload.address = bankForm.address.trim()
      const created = await apiFetch<{ bloodBank: BloodBankOwner }>('/blood-banks/register', { method: 'POST', body: payload })
      setShowBankForm(false)
      setBankForm(emptyBankForm)
      const mine = await apiFetch<{ items: BloodBankOwner[] }>('/blood-banks/mine')
      setBanks(mine.items)
      setBankId(created.bloodBank.id)
      await loadBank(created.bloodBank.id)
      if (canReview) await loadAdminQueues()
    }, 'Blood bank registered. It is PENDING until a platform admin verifies it.')
  }

  const linkBankStaff = (event: FormEvent) => {
    event.preventDefault()
    if (!bankId) return
    void run(async () => {
      await apiFetch(`/blood-banks/${bankId}/staff`, { method: 'POST', body: { userId: bankStaffUserId.trim(), staffRole: bankStaffRole } })
      setBankStaffUserId('')
      await loadBank(bankId)
    }, 'Staff account linked to blood bank')
  }

  const toggleBankStaff = (staff: StaffMember) => {
    if (!bankId) return
    void run(async () => {
      await apiFetch(`/blood-banks/${bankId}/staff/${staff.id}`, { method: 'PATCH', body: { isActive: !staff.isActive } })
      await loadBank(bankId)
    }, `Staff link ${staff.isActive ? 'deactivated' : 'reactivated'}`)
  }

  const addStock = (event: FormEvent) => {
    event.preventDefault()
    if (!bankId) return
    void run(async () => {
      const payload: Record<string, unknown> = {
        component: stockForm.component,
        bloodGroup: stockForm.bloodGroup,
        collectionDate: stockForm.collectionDate,
        screeningStatus: stockForm.screeningStatus,
      }
      if (stockForm.expiryDate) payload.expiryDate = stockForm.expiryDate
      if (stockForm.storageLocation.trim()) payload.storageLocation = stockForm.storageLocation.trim()
      if (stockForm.unitCode.trim()) payload.unitCode = stockForm.unitCode.trim()
      await apiFetch<{ unit: InventoryUnit }>(`/blood-banks/${bankId}/inventory`, { method: 'POST', body: payload })
      setStockForm({ ...stockForm, unitCode: '', storageLocation: '', expiryDate: '' })
      await loadBank(bankId)
    }, 'Inventory unit added. Unscreened units stay QUARANTINED until screening clears.')
  }

  const unitAction = (unit: InventoryUnit, action: 'screening' | 'quarantine' | 'discard' | 'reserve' | 'adjust') => {
    if (!bankId) return
    if (action === 'screening') {
      const decision = window.prompt('Screening result: type PASSED, FAILED or NOT_REQUIRED', 'PASSED')
      if (!decision) return
      void run(async () => {
        await apiFetch(`/blood-banks/${bankId}/inventory/units/${unit.id}/screening`, { method: 'POST', body: { screeningStatus: decision.trim().toUpperCase() } })
        await loadBank(bankId)
      }, `Screening saved for ${unit.unitCode}`)
      return
    }
    if (action === 'reserve') {
      void run(async () => {
        await apiFetch(`/blood-banks/${bankId}/inventory/units/${unit.id}/reserve`, { method: 'POST', body: {} })
        await loadBank(bankId)
      }, `Unit ${unit.unitCode} reserved`)
      return
    }
    if (action === 'adjust') {
      const expiryDate = window.prompt('New expiry date (YYYY-MM-DD)', unit.expiryDate)
      if (!expiryDate) return
      const reason = window.prompt('Adjustment reason', 'Synthetic label correction')
      if (!reason) return
      void run(async () => {
        await apiFetch(`/blood-banks/${bankId}/inventory/units/${unit.id}/adjust`, { method: 'POST', body: { expiryDate: expiryDate.trim(), reason: reason.trim() } })
        await loadBank(bankId)
      }, `Unit ${unit.unitCode} adjusted`)
      return
    }
    const reason = window.prompt(action === 'quarantine' ? 'Quarantine reason' : 'Discard reason', action === 'quarantine' ? 'Synthetic quarantine hold' : 'Synthetic discard')
    if (!reason) return
    void run(async () => {
      await apiFetch(`/blood-banks/${bankId}/inventory/units/${unit.id}/${action}`, { method: 'POST', body: { reason: reason.trim() } })
      await loadBank(bankId)
    }, `Unit ${unit.unitCode} ${action === 'quarantine' ? 'quarantined' : 'discarded'}`)
  }

  const releaseReservation = (reservationId: string) => {
    if (!bankId) return
    void run(async () => {
      await apiFetch(`/blood-banks/${bankId}/inventory/reservations/${reservationId}/release`, { method: 'POST', body: {} })
      await loadBank(bankId)
    }, 'Reservation released')
  }

  const expireStock = () => {
    if (!bankId) return
    void run(async () => {
      const result = await apiFetch<{ expiredUnits: number; expiredReservations: number }>(`/blood-banks/${bankId}/inventory/expire`, { method: 'POST', body: {} })
      await loadBank(bankId)
      setNotice(`Expiry sweep finished: ${result.expiredUnits} unit(s) expired, ${result.expiredReservations} reservation(s) closed.`)
    })
  }

  // --- Admin verification ---
  const reviewFacility = (kind: 'hospital' | 'blood-bank', id: string, decision: 'VERIFIED' | 'REJECTED') => {
    let notes: string | null = null
    if (decision === 'REJECTED') {
      notes = window.prompt('Rejection reason (required)', 'Synthetic document mismatch')
      if (notes === null) return
      if (notes.trim().length < 2) {
        setError('A short reason is required to reject a facility.')
        return
      }
    }
    void run(async () => {
      await apiFetch(`/admin/${kind === 'hospital' ? 'hospitals' : 'blood-banks'}/${id}/verification`, {
        method: 'POST',
        body: notes ? { decision, notes: notes.trim() } : { decision },
      })
      await loadAdminQueues()
      if (kind === 'hospital' && canHospital) {
        const mine = await apiFetch<{ items: HospitalOwner[] }>('/hospitals/mine')
        setHospitals(mine.items)
        if (hospitalId) await loadHospital(hospitalId)
      }
      if (kind === 'blood-bank' && canBank) {
        const mine = await apiFetch<{ items: BloodBankOwner[] }>('/blood-banks/mine')
        setBanks(mine.items)
        if (bankId) await loadBank(bankId)
      }
    }, `${kind === 'hospital' ? 'Hospital' : 'Blood bank'} marked ${decision}`)
  }

  // --- Transfers ---
  const submitTransfer = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const unitIds = transferForm.unitIds.split(/[\s,]+/).map(value => value.trim()).filter(Boolean)
      const payload: Record<string, unknown> = {
        fromBloodBankId: transferForm.fromBloodBankId,
        unitIds,
      }
      if (transferForm.targetKind === 'HOSPITAL') payload.toHospitalId = transferForm.toId
      else payload.toBloodBankId = transferForm.toId
      if (transferForm.note.trim()) payload.note = transferForm.note.trim()
      const created = await apiFetch<{ transfer: Transfer }>('/transfers', { method: 'POST', body: payload })
      setSelectedTransfer(created.transfer)
      setHistory([])
      setTransferForm({ ...transferForm, unitIds: '', note: '' })
      await loadTransfersAndNetwork()
    }, 'Transfer request created. The sending blood bank must approve it.')
  }

  const selectTransfer = (transfer: Transfer) => {
    setSelectedTransfer(transfer)
    setHistory([])
    void run(async () => {
      const result = await apiFetch<{ transfer: Transfer }>(`/transfers/${transfer.id}`)
      setSelectedTransfer(result.transfer)
      const h = await apiFetch<{ items: HistoryEntry[] }>(`/transfers/${transfer.id}/history`)
      setHistory(h.items)
    })
  }

  const transferAction = (transfer: Transfer, action: 'approve' | 'reject' | 'dispatch' | 'receive' | 'cancel') => {
    let body: Record<string, unknown> = {}
    if (action === 'reject') {
      const reason = window.prompt('Rejection reason', 'Synthetic stock unavailable')
      if (!reason || reason.trim().length < 2) return
      body = { reason: reason.trim() }
    } else if (action === 'dispatch') {
      const note = window.prompt('Dispatch note (optional)', 'Synthetic courier')
      if (note === null) return
      if (note.trim()) body = { note: note.trim() }
    } else if (action === 'cancel') {
      const reason = window.prompt('Cancel reason (optional)', '')
      if (reason === null) return
      if (reason.trim()) body = { reason: reason.trim() }
    }
    void run(async () => {
      const result = await apiFetch<{ transfer: Transfer }>(`/transfers/${transfer.id}/${action}`, { method: 'POST', body })
      setSelectedTransfer(result.transfer)
      const h = await apiFetch<{ items: HistoryEntry[] }>(`/transfers/${transfer.id}/history`)
      setHistory(h.items)
      await loadTransfersAndNetwork()
      if (canBank && bankId) await loadBank(bankId)
      setNotice(`Transfer ${result.transfer.code} is now ${result.transfer.status}`)
    })
  }

  if (checkingSession) return <div className="sos-live"><div className="panel sos-card">Checking API session...</div></div>

  if (!user) {
    return (
      <div className="sos-live">
        <div className="page-header">
          <div>
            <small>LIVE API · PHASE 5</small>
            <h1>Hospital &amp; blood bank console</h1>
            <p>Real hospital, blood bank, inventory and transfer records from the API. No sample inventory is shown.</p>
          </div>
          <span className="sos-badge live">Live API</span>
        </div>
        <div className="sos-grid">
          <form className="panel sos-card" onSubmit={handleLogin}>
            <h2>Sign in to the API</h2>
            <p className="sos-muted">Use the account you created or the Super Admin from <code>npm run auth:create-admin</code>. Demo seed accounts have no password.</p>
            <div className="form">
              <label>Email or phone<input value={identifier} onChange={event => setIdentifier(event.target.value)} autoComplete="username" required /></label>
              <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required /></label>
            </div>
            {error && <p className="sos-error" role="alert">{error}</p>}
            {notice && <p className="sos-success">{notice}</p>}
            <button className="primary wide" type="submit" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
          </form>
          <div className="panel sos-card">
            <h2>How this console works</h2>
            <ul className="sos-muted">
              <li>Any signed-in account can submit a hospital or blood bank registration. It stays <strong>PENDING</strong> until a platform admin verifies it.</li>
              <li>Hospital staff manage their own hospital profile, staff, dashboard and incoming SOS requests.</li>
              <li>Blood bank staff manage their own inventory, screening, quarantine, reservations and alerts.</li>
              <li>Verified organisations can request and approve blood component transfers after staff review.</li>
              <li>Stock states (available, reserved, quarantined, expired) are records only. Qualified staff decide compatibility and transfusion.</li>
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
          <small>LIVE API · HOSPITAL &amp; BLOOD BANK INTELLIGENCE</small>
          <h1>Hospital &amp; blood bank console</h1>
          <p>Signed in as {user.fullName} · roles: {user.roles.join(', ')}. Every record below comes from the PostgreSQL database through the API.</p>
        </div>
        <div className="header-actions">
          <span className="sos-badge live">Live API</span>
          <button className="outline" type="button" onClick={handleLogout}>Sign out</button>
        </div>
      </div>

      {error && <p className="sos-error" role="alert">{error}</p>}
      {notice && <p className="sos-success">{notice}</p>}

      <div className="panel sos-disclaimer">
        <strong>Safety:</strong> Inventory counts are stock records only. They do not confirm ABO/Rh compatibility, screening release for a patient, or transfusion suitability. Qualified hospital and blood-bank staff make every clinical decision. Records with <code>[DEMO]</code> or <code>DEMO-</code> labels are synthetic seed data.
      </div>

      <div className="org-tabs" role="tablist">
        <button type="button" className={tab === 'hospital' ? 'selected' : ''} onClick={() => setTab('hospital')}>Hospitals</button>
        <button type="button" className={tab === 'blood-bank' ? 'selected' : ''} onClick={() => setTab('blood-bank')}>Blood banks &amp; inventory</button>
        <button type="button" className={tab === 'transfers' ? 'selected' : ''} onClick={() => setTab('transfers')}>Network &amp; transfers</button>
      </div>

      {canReview && (pendingHospitals.length > 0 || pendingBanks.length > 0) && (
        <div className="panel sos-card">
          <h2>Verification queue (platform admin)</h2>
          <p className="sos-muted">Review pending facility registrations. Decisions are written to the audit log.</p>
          {pendingHospitals.map(item => (
            <div className="sos-match" key={item.id}>
              <div>
                <strong>Hospital · {item.name} {isSynthetic(item.name) && <span className="sos-badge demo">Synthetic demo</span>}</strong>
                <small>{item.registrationNumber} · {item.city}, {item.district}, {item.state} · {item.phone}</small>
              </div>
              <div className="sos-actions">
                <button className="primary" type="button" disabled={busy} onClick={() => reviewFacility('hospital', item.id, 'VERIFIED')}>Verify</button>
                <button className="outline" type="button" disabled={busy} onClick={() => reviewFacility('hospital', item.id, 'REJECTED')}>Reject</button>
              </div>
            </div>
          ))}
          {pendingBanks.map(item => (
            <div className="sos-match" key={item.id}>
              <div>
                <strong>Blood bank · {item.name} {isSynthetic(item.name) && <span className="sos-badge demo">Synthetic demo</span>}</strong>
                <small>{item.licenseNumber} · {item.city}, {item.district}, {item.state} · {item.phone}</small>
              </div>
              <div className="sos-actions">
                <button className="primary" type="button" disabled={busy} onClick={() => reviewFacility('blood-bank', item.id, 'VERIFIED')}>Verify</button>
                <button className="outline" type="button" disabled={busy} onClick={() => reviewFacility('blood-bank', item.id, 'REJECTED')}>Reject</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'hospital' && (
        <div className="sos-stack">
          <div className="panel sos-card">
            <div className="sos-card-head">
              <div>
                <h2>Hospital registration &amp; profile</h2>
                <p className="sos-muted">Register a hospital (status PENDING), then wait for platform verification. The creator becomes hospital admin staff.</p>
              </div>
              <button className="primary" type="button" onClick={() => setShowHospitalForm(!showHospitalForm)}>{showHospitalForm ? 'Close form' : 'Register hospital'}</button>
            </div>
            {showHospitalForm && (
              <form onSubmit={submitHospitalRegistration}>
                <div className="sos-form-grid">
                  <label>Hospital name<input value={hospitalForm.name} onChange={event => setHospitalForm({ ...hospitalForm, name: event.target.value })} required /></label>
                  <label>Registration number<input value={hospitalForm.registrationNumber} onChange={event => setHospitalForm({ ...hospitalForm, registrationNumber: event.target.value })} required /></label>
                  <label>Type
                    <select value={hospitalForm.type} onChange={event => setHospitalForm({ ...hospitalForm, type: event.target.value })}>
                      {['HOSPITAL', 'CLINIC', 'NURSING_HOME', 'MEDICAL_COLLEGE', 'TRAUMA_CENTRE'].map(item => <option key={item} value={item}>{text(item)}</option>)}
                    </select>
                  </label>
                  <label>Phone (international format)<input value={hospitalForm.phone} onChange={event => setHospitalForm({ ...hospitalForm, phone: event.target.value })} placeholder="+919876543210" required /></label>
                  <label>Email (optional)<input type="email" value={hospitalForm.email} onChange={event => setHospitalForm({ ...hospitalForm, email: event.target.value })} /></label>
                  <label>State<input value={hospitalForm.state} onChange={event => setHospitalForm({ ...hospitalForm, state: event.target.value })} required /></label>
                  <label>District<input value={hospitalForm.district} onChange={event => setHospitalForm({ ...hospitalForm, district: event.target.value })} required /></label>
                  <label>City<input value={hospitalForm.city} onChange={event => setHospitalForm({ ...hospitalForm, city: event.target.value })} required /></label>
                  <label>Area (optional)<input value={hospitalForm.area} onChange={event => setHospitalForm({ ...hospitalForm, area: event.target.value })} /></label>
                  <label>Address (optional, stored encrypted)<input value={hospitalForm.address} onChange={event => setHospitalForm({ ...hospitalForm, address: event.target.value })} /></label>
                </div>
                <button className="primary wide" type="submit" disabled={busy}>Submit hospital registration</button>
              </form>
            )}
          </div>

          {canHospital && (
            <div className="panel sos-card">
              <div className="sos-card-head">
                <h2>My hospitals</h2>
                <select
                  className="org-select"
                  value={hospitalId}
                  onChange={event => {
                    const id = event.target.value
                    setHospitalId(id)
                    void run(async () => { await loadHospital(id) })
                  }}
                >
                  {hospitals.length === 0 && <option value="">No hospital linked yet</option>}
                  {hospitals.map(item => <option key={item.id} value={item.id}>{item.name} · {item.verificationStatus}</option>)}
                </select>
              </div>
              {!hospitalId && <p className="sos-muted">No hospital is linked to this account. Register a hospital or ask an admin to link you.</p>}
              {hospitalDashboard && (
                <>
                  <div className="org-stat-grid">
                    <div className="org-stat"><small>VERIFICATION</small><strong>{hospitalDashboard.hospital.verificationStatus}</strong></div>
                    <div className="org-stat"><small>REQUESTS</small><strong>{hospitalDashboard.requests.total}</strong></div>
                    <div className="org-stat"><small>OPEN REQUESTS</small><strong>{hospitalDashboard.requests.open}</strong></div>
                    <div className="org-stat"><small>ACTIVE STAFF</small><strong>{hospitalDashboard.staff.active} / {hospitalDashboard.staff.total}</strong></div>
                    <div className="org-stat"><small>LINKED BLOOD BANKS</small><strong>{hospitalDashboard.bloodBanks.length}</strong></div>
                  </div>
                  <div className="sos-section">
                    <h3>Profile, address and contact</h3>
                    <form onSubmit={saveHospitalProfile}>
                      <div className="sos-form-grid">
                        <label>Phone<input value={hospitalEdit.phone} onChange={event => setHospitalEdit({ ...hospitalEdit, phone: event.target.value })} /></label>
                        <label>Email<input type="email" value={hospitalEdit.email} onChange={event => setHospitalEdit({ ...hospitalEdit, email: event.target.value })} /></label>
                        <label>Area<input value={hospitalEdit.area} onChange={event => setHospitalEdit({ ...hospitalEdit, area: event.target.value })} /></label>
                        <label>Address (encrypted at rest)<input value={hospitalEdit.address} onChange={event => setHospitalEdit({ ...hospitalEdit, address: event.target.value })} /></label>
                      </div>
                      <button className="outline" type="submit" disabled={busy}>Save hospital profile</button>
                    </form>
                    <p className="sos-muted">Registration number: {hospitalDashboard.hospital.registrationNumber} · {hospitalDashboard.hospital.city}, {hospitalDashboard.hospital.district}, {hospitalDashboard.hospital.state}</p>
                  </div>
                </>
              )}
            </div>
          )}

          {canHospital && hospitalId && (
            <div className="panel sos-card">
              <h2>Incoming SOS requests</h2>
              <p className="sos-muted">Visible only to active staff of this hospital. Use <strong>Live SOS (API)</strong> to verify and coordinate requests.</p>
              <div className="org-filters">
                <label>Status
                  <select
                    value={requestFilter}
                    onChange={event => {
                      const next = event.target.value
                      setRequestFilter(next)
                      void run(async () => { await loadHospital(hospitalId, next) })
                    }}
                  >
                    <option value="">All statuses</option>
                    {REQUEST_STATUSES.map(status => <option key={status} value={status}>{status}</option>)}
                  </select>
                </label>
              </div>
              {hospitalRequests.length === 0 && <p className="sos-muted">No requests in this view.</p>}
              {hospitalRequests.map(item => (
                <div className="sos-item org-static" key={item.id}>
                  <span>
                    <strong>{item.code} · {text(item.bloodGroup)} · {text(item.component)} · {item.unitsRequired}u</strong>
                    <small>{item.patientName} · {item.priority} · {item.district}, {item.state}</small>
                  </span>
                  <span className="sos-item-status">
                    {isSynthetic(item.patientName) && <span className="sos-badge demo">Synthetic demo</span>}
                    <b>{item.status}</b>
                  </span>
                </div>
              ))}
            </div>
          )}

          {canHospitalStaff && hospitalId && (
            <div className="panel sos-card">
              <h2>Hospital staff</h2>
              <p className="sos-muted">Link accounts by user id. Role ADMIN grants hospital admin permissions; other roles grant hospital staff permissions.</p>
              {hospitalStaff.map(staff => (
                <div className="sos-match" key={staff.id}>
                  <div>
                    <strong>{staff.fullName} {!staff.isActive && <span className="sos-badge demo">Inactive</span>}</strong>
                    <small>{staff.staffRole} · user {staff.userId}</small>
                  </div>
                  <div className="sos-actions">
                    <button className="outline" type="button" disabled={busy} onClick={() => toggleHospitalStaff(staff)}>{staff.isActive ? 'Deactivate' : 'Reactivate'}</button>
                  </div>
                </div>
              ))}
              <form onSubmit={linkHospitalStaff} className="org-inline-form">
                <input value={staffUserId} onChange={event => setStaffUserId(event.target.value)} placeholder="User id (UUID)" required />
                <select value={staffRole} onChange={event => setStaffRole(event.target.value)}>
                  {['COORDINATOR', 'NURSE', 'DOCTOR', 'ADMIN'].map(role => <option key={role} value={role}>{role}</option>)}
                </select>
                <button className="primary" type="submit" disabled={busy}>Link staff</button>
              </form>
            </div>
          )}
        </div>
      )}

      {tab === 'blood-bank' && (
        <div className="sos-stack">
          <div className="panel sos-card">
            <div className="sos-card-head">
              <div>
                <h2>Blood bank registration</h2>
                <p className="sos-muted">Register a blood bank (PENDING until platform verification). The creator becomes the blood bank admin.</p>
              </div>
              <button className="primary" type="button" onClick={() => setShowBankForm(!showBankForm)}>{showBankForm ? 'Close form' : 'Register blood bank'}</button>
            </div>
            {showBankForm && (
              <form onSubmit={submitBankRegistration}>
                <div className="sos-form-grid">
                  <label>Blood bank name<input value={bankForm.name} onChange={event => setBankForm({ ...bankForm, name: event.target.value })} required /></label>
                  <label>License number<input value={bankForm.licenseNumber} onChange={event => setBankForm({ ...bankForm, licenseNumber: event.target.value })} required /></label>
                  <label>Linked hospital (optional)
                    <select value={bankForm.hospitalId} onChange={event => setBankForm({ ...bankForm, hospitalId: event.target.value })}>
                      <option value="">No linked hospital</option>
                      {hospitals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <label>Phone (international format)<input value={bankForm.phone} onChange={event => setBankForm({ ...bankForm, phone: event.target.value })} placeholder="+919876543210" required /></label>
                  <label>Email (optional)<input type="email" value={bankForm.email} onChange={event => setBankForm({ ...bankForm, email: event.target.value })} /></label>
                  <label>State<input value={bankForm.state} onChange={event => setBankForm({ ...bankForm, state: event.target.value })} required /></label>
                  <label>District<input value={bankForm.district} onChange={event => setBankForm({ ...bankForm, district: event.target.value })} required /></label>
                  <label>City<input value={bankForm.city} onChange={event => setBankForm({ ...bankForm, city: event.target.value })} required /></label>
                  <label>Area (optional)<input value={bankForm.area} onChange={event => setBankForm({ ...bankForm, area: event.target.value })} /></label>
                  <label>Address (optional, stored encrypted)<input value={bankForm.address} onChange={event => setBankForm({ ...bankForm, address: event.target.value })} /></label>
                </div>
                <button className="primary wide" type="submit" disabled={busy}>Submit blood bank registration</button>
              </form>
            )}
          </div>

          {canBank && (
            <div className="panel sos-card">
              <div className="sos-card-head">
                <h2>My blood banks</h2>
                <select
                  className="org-select"
                  value={bankId}
                  onChange={event => {
                    const id = event.target.value
                    setBankId(id)
                    void run(async () => { await loadBank(id) })
                  }}
                >
                  {banks.length === 0 && <option value="">No blood bank linked yet</option>}
                  {banks.map(item => <option key={item.id} value={item.id}>{item.name} · {item.verificationStatus}</option>)}
                </select>
              </div>
              {!bankId && <p className="sos-muted">No blood bank is linked to this account. Register one above.</p>}
              {bankDashboard && (
                <>
                  {isSynthetic(bankDashboard.bloodBank.name) && <p className="sos-muted"><span className="sos-badge demo">Synthetic demo</span> This is a seeded synthetic blood bank.</p>}
                  <div className="org-stat-grid">
                    <div className="org-stat"><small>VERIFICATION</small><strong>{bankDashboard.bloodBank.verificationStatus}</strong></div>
                    <div className="org-stat"><small>AVAILABLE</small><strong>{bankDashboard.inventory.summary.totals.available}</strong></div>
                    <div className="org-stat"><small>RESERVED</small><strong>{bankDashboard.inventory.summary.totals.reserved}</strong></div>
                    <div className="org-stat"><small>QUARANTINED</small><strong>{bankDashboard.inventory.summary.totals.quarantined}</strong></div>
                    <div className="org-stat"><small>EXPIRED</small><strong>{bankDashboard.inventory.summary.totals.expired}</strong></div>
                    <div className="org-stat"><small>ACTIVE RESERVATIONS</small><strong>{bankDashboard.reservations.active}</strong></div>
                    <div className="org-stat"><small>OUTGOING TRANSFERS</small><strong>{bankDashboard.transfers.outgoingOpen}</strong></div>
                    <div className="org-stat"><small>INCOMING TRANSFERS</small><strong>{bankDashboard.transfers.incomingOpen}</strong></div>
                  </div>
                  <div className="org-two-col">
                    <div className="org-alert">
                      <h3>Low-stock alerts</h3>
                      {bankDashboard.inventory.alerts.lowStock.length === 0 && <p className="sos-muted">No low-stock alerts.</p>}
                      {bankDashboard.inventory.alerts.lowStock.map(alert => (
                        <p key={alert.component}><strong>{text(alert.component)}</strong>: {alert.availableUnits} available, threshold {alert.threshold} (short by {alert.shortfall})</p>
                      ))}
                    </div>
                    <div className="org-alert">
                      <h3>Near-expiry alerts (3 days)</h3>
                      {bankDashboard.inventory.alerts.nearExpiry.length === 0 && <p className="sos-muted">No near-expiry units.</p>}
                      {bankDashboard.inventory.alerts.nearExpiry.map(alert => (
                        <p key={alert.unitId}><strong>{alert.unitCode}</strong> · {text(alert.component)} {text(alert.bloodGroup)} · {alert.expiryDate} ({alert.daysLeft === 0 ? 'today' : `${alert.daysLeft} day(s) left`}) · {alert.status}</p>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {canBank && bankId && canInventoryRead && (
            <div className="panel sos-card">
              <div className="sos-card-head">
                <h2>Component-wise inventory</h2>
                <div className="sos-actions">
                  <button className="outline" type="button" disabled={busy} onClick={() => void run(async () => { await loadBank(bankId) })}>Refresh</button>
                  {canInventoryManage && <button className="outline" type="button" disabled={busy} onClick={expireStock}>Run expiry sweep</button>}
                </div>
              </div>
              <p className="sos-muted">Stock states: AVAILABLE (screened, unexpired), RESERVED, QUARANTINED (unscreened or held), EXPIRED, plus in-transit/issued/discarded history. Never negative stock.</p>
              <div className="org-filters">
                <label>Component
                  <select
                    value={invFilter.component}
                    onChange={event => {
                      const next = { ...invFilter, component: event.target.value }
                      setInvFilter(next)
                      void run(async () => { await loadBank(bankId, next) })
                    }}
                  >
                    <option value="">All components</option>
                    {COMPONENTS.map(item => <option key={item} value={item}>{text(item)}</option>)}
                  </select>
                </label>
                <label>State
                  <select
                    value={invFilter.state}
                    onChange={event => {
                      const next = { ...invFilter, state: event.target.value }
                      setInvFilter(next)
                      void run(async () => { await loadBank(bankId, next) })
                    }}
                  >
                    <option value="">All states</option>
                    {INVENTORY_STATES.map(item => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
              </div>
              {canInventoryManage && (
                <form onSubmit={addStock} className="org-stock-form">
                  <h3>Add stock / collection</h3>
                  <div className="sos-form-grid">
                    <label>Component
                      <select value={stockForm.component} onChange={event => setStockForm({ ...stockForm, component: event.target.value })}>
                        {COMPONENTS.map(item => <option key={item} value={item}>{text(item)}</option>)}
                      </select>
                    </label>
                    <label>Blood group
                      <select value={stockForm.bloodGroup} onChange={event => setStockForm({ ...stockForm, bloodGroup: event.target.value })}>
                        {BLOOD_GROUPS.map(item => <option key={item} value={item}>{text(item)}</option>)}
                      </select>
                    </label>
                    <label>Collection date<input type="date" value={stockForm.collectionDate} onChange={event => setStockForm({ ...stockForm, collectionDate: event.target.value })} required /></label>
                    <label>Expiry date (optional, default from shelf life)<input type="date" value={stockForm.expiryDate} onChange={event => setStockForm({ ...stockForm, expiryDate: event.target.value })} /></label>
                    <label>Testing / screening status
                      <select value={stockForm.screeningStatus} onChange={event => setStockForm({ ...stockForm, screeningStatus: event.target.value })}>
                        {['PENDING', 'PASSED', 'FAILED', 'NOT_REQUIRED'].map(item => <option key={item} value={item}>{item}</option>)}
                      </select>
                    </label>
                    <label>Storage location (optional)<input value={stockForm.storageLocation} onChange={event => setStockForm({ ...stockForm, storageLocation: event.target.value })} /></label>
                    <label>Unit code (optional, auto-generated)<input value={stockForm.unitCode} onChange={event => setStockForm({ ...stockForm, unitCode: event.target.value })} placeholder="E.g. SYNTH-U-001" /></label>
                  </div>
                  <button className="primary" type="submit" disabled={busy}>Add inventory unit</button>
                </form>
              )}
              <div className="org-table-wrap">
                <table className="org-table">
                  <thead>
                    <tr><th>Unit</th><th>Component / group</th><th>Expiry</th><th>Status</th><th>Screening</th><th>Storage</th><th>Actions</th></tr>
                  </thead>
                  <tbody>
                    {units.length === 0 && <tr><td colSpan={7} className="sos-muted">No inventory units yet. Add a synthetic test unit to start.</td></tr>}
                    {units.map(unit => (
                      <tr key={unit.id}>
                        <td><strong>{unit.unitCode}</strong>{isSynthetic(unit.unitCode) && <span className="sos-badge demo">Synthetic demo</span>}<br /><small>{unit.collectionDate} → {unit.expiryDate}</small></td>
                        <td>{text(unit.component)}<br /><small>{text(unit.bloodGroup)}</small></td>
                        <td>{unit.expiryDate}<br /><small>{unit.isExpired ? 'expired' : `${unit.daysToExpiry} day(s) left`}</small></td>
                        <td><span className={`org-chip ${unit.status.toLowerCase()}`}>{unit.status}</span></td>
                        <td>{unit.screeningStatus}</td>
                        <td>{unit.storageLocation ?? '—'}</td>
                        <td>
                          {canInventoryManage ? (
                            <div className="org-row-actions">
                              {unit.status === 'QUARANTINED' && (
                                <>
                                  <button className="outline" type="button" disabled={busy} onClick={() => unitAction(unit, 'screening')}>Screening</button>
                                  <button className="outline" type="button" disabled={busy} onClick={() => unitAction(unit, 'discard')}>Discard</button>
                                  <button className="outline" type="button" disabled={busy} onClick={() => unitAction(unit, 'adjust')}>Adjust</button>
                                </>
                              )}
                              {unit.status === 'AVAILABLE' && (
                                <>
                                  <button className="primary" type="button" disabled={busy} onClick={() => unitAction(unit, 'reserve')}>Reserve</button>
                                  <button className="outline" type="button" disabled={busy} onClick={() => unitAction(unit, 'quarantine')}>Quarantine</button>
                                  <button className="outline" type="button" disabled={busy} onClick={() => unitAction(unit, 'adjust')}>Adjust</button>
                                </>
                              )}
                              {unit.status === 'EXPIRED' && <button className="outline" type="button" disabled={busy} onClick={() => unitAction(unit, 'discard')}>Discard</button>}
                            </div>
                          ) : <span className="sos-muted">Read only</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="sos-section">
                <h3>Active reservations</h3>
                {reservations.length === 0 && <p className="sos-muted">No active reservations.</p>}
                {reservations.map(reservation => (
                  <div className="sos-match" key={reservation.id}>
                    <div>
                      <strong>{reservation.unitCode} · {text(reservation.component)} {text(reservation.bloodGroup)}</strong>
                      <small>Status {reservation.status} · expires {new Date(reservation.expiresAt).toLocaleString()}{reservation.requestId ? ` · request ${reservation.requestId}` : ' · no request linked'}</small>
                    </div>
                    {canInventoryManage && <button className="outline" type="button" disabled={busy} onClick={() => releaseReservation(reservation.id)}>Release</button>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {canBank && bankId && canBankStaff && (
            <div className="panel sos-card">
              <h2>Blood bank staff</h2>
              <p className="sos-muted">Role ADMIN grants blood bank admin permissions; other roles grant blood bank staff permissions.</p>
              {bankStaff.map(staff => (
                <div className="sos-match" key={staff.id}>
                  <div>
                    <strong>{staff.fullName} {!staff.isActive && <span className="sos-badge demo">Inactive</span>}</strong>
                    <small>{staff.staffRole} · user {staff.userId}</small>
                  </div>
                  <div className="sos-actions">
                    <button className="outline" type="button" disabled={busy} onClick={() => toggleBankStaff(staff)}>{staff.isActive ? 'Deactivate' : 'Reactivate'}</button>
                  </div>
                </div>
              ))}
              <form onSubmit={linkBankStaff} className="org-inline-form">
                <input value={bankStaffUserId} onChange={event => setBankStaffUserId(event.target.value)} placeholder="User id (UUID)" required />
                <select value={bankStaffRole} onChange={event => setBankStaffRole(event.target.value)}>
                  {['COORDINATOR', 'TECHNICIAN', 'ADMIN'].map(role => <option key={role} value={role}>{role}</option>)}
                </select>
                <button className="primary" type="submit" disabled={busy}>Link staff</button>
              </form>
            </div>
          )}
        </div>
      )}

      {tab === 'transfers' && (
        <div className="sos-stack">
          {!canTransfers && <div className="panel sos-card"><h2>Transfers and network</h2><p className="sos-muted">This account does not hold the transfers.manage permission. Hospital staff and blood bank staff have access to the verified network and transfer workflow.</p></div>}
          {canTransfers && (
            <>
              <div className="panel sos-card">
                <div className="sos-card-head">
                  <div>
                    <h2>Verified hospital network &amp; aggregate availability</h2>
                    <p className="sos-muted">Verified hospitals and blood banks only. Availability is an aggregate count of screened, unexpired AVAILABLE units; unit codes and exact addresses are never shown here.</p>
                  </div>
                  <button className="outline" type="button" disabled={busy} onClick={() => void run(async () => { await loadTransfersAndNetwork() })}>Refresh network</button>
                </div>
                {network.length === 0 && <p className="sos-muted">No verified facilities in the network yet.</p>}
                {network.map(facility => (
                  <div className="sos-match" key={`${facility.kind}-${facility.id}`}>
                    <div>
                      <strong>{facility.name} {isSynthetic(facility.name) && <span className="sos-badge demo">Synthetic demo</span>}</strong>
                      <small>{facility.kind === 'BLOOD_BANK' ? 'Blood bank' : 'Hospital'} · {facility.city}, {facility.district}, {facility.state}</small>
                      {facility.kind === 'BLOOD_BANK' && (
                        <small>
                          {facility.availability.length === 0
                            ? 'No cleared available units listed'
                            : facility.availability.map(entry => `${text(entry.component)} ${text(entry.bloodGroup)} × ${entry.availableUnits}`).join(' · ')}
                        </small>
                      )}
                    </div>
                    {facility.kind === 'BLOOD_BANK' && (
                      <button className="outline" type="button" onClick={() => setTransferForm({ ...transferForm, fromBloodBankId: facility.id })}>Use as sender</button>
                    )}
                  </div>
                ))}
              </div>

              <div className="panel sos-card">
                <h2>Request a blood component transfer</h2>
                <p className="sos-muted">Requesting organisation staff create the request for their own hospital or blood bank. Only the sending blood bank can approve, reject or dispatch. Only the receiving organisation can confirm receipt.</p>
                <form onSubmit={submitTransfer}>
                  <div className="sos-form-grid">
                    <label>Sending blood bank (verified)
                      <select value={transferForm.fromBloodBankId} onChange={event => setTransferForm({ ...transferForm, fromBloodBankId: event.target.value })} required>
                        <option value="">Select a verified blood bank</option>
                        {network.filter(item => item.kind === 'BLOOD_BANK').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </select>
                    </label>
                    <label>Receiving organisation type
                      <select value={transferForm.targetKind} onChange={event => setTransferForm({ ...transferForm, targetKind: event.target.value as 'HOSPITAL' | 'BLOOD_BANK', toId: '' })}>
                        <option value="HOSPITAL">My hospital</option>
                        <option value="BLOOD_BANK">Blood bank</option>
                      </select>
                    </label>
                    <label>{transferForm.targetKind === 'HOSPITAL' ? 'Receiving hospital' : 'Receiving blood bank'}
                      <select value={transferForm.toId} onChange={event => setTransferForm({ ...transferForm, toId: event.target.value })} required>
                        <option value="">Select receiving organisation</option>
                        {(transferForm.targetKind === 'HOSPITAL' ? hospitals : network.filter(item => item.kind === 'BLOOD_BANK')).map(item => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>Inventory unit ids (comma separated)
                      <input value={transferForm.unitIds} onChange={event => setTransferForm({ ...transferForm, unitIds: event.target.value })} placeholder="UUID, UUID" required />
                    </label>
                    <label>Note (optional)<input value={transferForm.note} onChange={event => setTransferForm({ ...transferForm, note: event.target.value })} /></label>
                  </div>
                  <button className="primary" type="submit" disabled={busy}>Create transfer request</button>
                </form>
              </div>

              <div className="panel sos-card">
                <h2>Transfers visible to your organisations</h2>
                {transfers.length === 0 && <p className="sos-muted">No transfers yet.</p>}
                {transfers.map(transfer => (
                  <button key={transfer.id} type="button" className={`sos-item ${selectedTransfer?.id === transfer.id ? 'selected' : ''}`} onClick={() => selectTransfer(transfer)}>
                    <span>
                      <strong>{transfer.code} · {transfer.items.length} unit(s)</strong>
                      <small>{transfer.fromBloodBank.name} → {transfer.toHospital?.name ?? transfer.toBloodBank?.name ?? 'Unknown'}</small>
                      <small>Requested by {transfer.requestedBy.fullName} · {new Date(transfer.createdAt).toLocaleString()}</small>
                    </span>
                    <span className="sos-item-status">
                      {(isSynthetic(transfer.fromBloodBank.name) || isSynthetic(transfer.toHospital?.name ?? transfer.toBloodBank?.name ?? '')) && <span className="sos-badge demo">Synthetic demo</span>}
                      <b>{transfer.status}</b>
                    </span>
                  </button>
                ))}
              </div>

              {selectedTransfer && (
                <div className="panel sos-card">
                  <div className="sos-card-head">
                    <div>
                      <h2>{selectedTransfer.code} · {selectedTransfer.status}</h2>
                      <p className="sos-muted">{selectedTransfer.fromBloodBank.name} → {selectedTransfer.toHospital?.name ?? selectedTransfer.toBloodBank?.name} · requested by {selectedTransfer.requestedBy.fullName}</p>
                    </div>
                    <span className={`org-chip ${selectedTransfer.status.toLowerCase()}`}>{selectedTransfer.status}</span>
                  </div>
                  {selectedTransfer.rejectedReason && <p className="sos-error">Rejected: {selectedTransfer.rejectedReason}</p>}
                  {selectedTransfer.dispatchNote && <p className="sos-muted">Dispatch note: {selectedTransfer.dispatchNote}</p>}
                  {selectedTransfer.dispatchedAt && <p className="sos-muted">Dispatched: {new Date(selectedTransfer.dispatchedAt).toLocaleString()}</p>}
                  {selectedTransfer.receivedAt && <p className="sos-muted">Received: {new Date(selectedTransfer.receivedAt).toLocaleString()}</p>}
                  <div className="org-table-wrap">
                    <table className="org-table">
                      <thead><tr><th>Unit</th><th>Component / group</th><th>Expiry</th><th>Unit state</th><th>Received</th></tr></thead>
                      <tbody>
                        {selectedTransfer.items.map(item => (
                          <tr key={item.id}>
                            <td>{item.unitCode}</td>
                            <td>{text(item.component)} · {text(item.bloodGroup)}</td>
                            <td>{item.expiryDate}</td>
                            <td>{item.unitStatus}</td>
                            <td>{item.receivedAt ? new Date(item.receivedAt).toLocaleString() : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="sos-actions">
                    {selectedTransfer.status === 'REQUESTED' && (
                      <>
                        <button className="primary" type="button" disabled={busy} onClick={() => transferAction(selectedTransfer, 'approve')}>Approve (sending bank)</button>
                        <button className="outline" type="button" disabled={busy} onClick={() => transferAction(selectedTransfer, 'reject')}>Reject (sending bank)</button>
                        <button className="outline" type="button" disabled={busy} onClick={() => transferAction(selectedTransfer, 'cancel')}>Cancel</button>
                      </>
                    )}
                    {selectedTransfer.status === 'APPROVED' && (
                      <>
                        <button className="primary" type="button" disabled={busy} onClick={() => transferAction(selectedTransfer, 'dispatch')}>Dispatch (sending bank)</button>
                        <button className="outline" type="button" disabled={busy} onClick={() => transferAction(selectedTransfer, 'cancel')}>Cancel (sending bank)</button>
                      </>
                    )}
                    {selectedTransfer.status === 'DISPATCHED' && (
                      <button className="primary" type="button" disabled={busy} onClick={() => transferAction(selectedTransfer, 'receive')}>Confirm receipt (receiving organisation)</button>
                    )}
                    {['RECEIVED', 'REJECTED', 'CANCELLED'].includes(selectedTransfer.status) && <span className="sos-muted">This transfer is closed. The server rejects further transitions.</span>}
                  </div>
                  {history.length > 0 && (
                    <div className="sos-section">
                      <h3>Status history (audit trail)</h3>
                      {history.map((entry, index) => (
                        <div className="sos-timeline" key={`${entry.action}-${index}`}>
                          <b>{entry.action}</b>
                          <span>{entry.actorRole ?? 'system'}<small>{new Date(entry.createdAt).toLocaleString()}</small></span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
