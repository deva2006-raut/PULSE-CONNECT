// Shared API DTO types for the PULSE CONNECT mobile client.
// These mirror the backend DTOs from Phases 3–6.

export interface UserPublic {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  status: string
  roles: string[]
  permissions: string[]
  createdAt: string
}

export interface AuthSession {
  id: string
  userAgent: string | null
  createdAt: string
  expiresAt: string
}

export interface TimelineEntry {
  id: string
  type: string
  message: string
  actorRole: string | null
  createdAt: string
  metadata?: unknown
}

export interface RequestMatchSummary {
  id: string
  donorLabel: string
  wave: number
  rank: number | null
  status: string
  distanceBand: string | null
  compatibilityNote: string | null
  notifiedAt: string | null
  respondedAt: string | null
  expiresAt: string | null
  response: { type: string; reason: string | null; createdAt: string } | null
}

export interface SosRequest {
  id: string
  code: string
  type: string
  priority: string
  status: string
  dbStatus: string
  escalated: boolean
  bloodGroup: string
  component: string
  unitsRequired: number
  unitsFulfilled: number
  patientName: string
  patientAge: number | null
  patientGender: string | null
  hospital: { id: string | null; name: string }
  state: string
  district: string
  city: string | null
  area: string | null
  searchRadiusKm: number
  neededBy: string | null
  isDuplicateSuspect: boolean
  duplicateOfId: string | null
  hasContactPhone: boolean
  cancelledReason: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  matches?: RequestMatchSummary[]
  timeline?: TimelineEntry[]
}

export interface DonorMatchItem {
  id: string
  status: string
  wave: number
  compatibilityNote: string | null
  distanceBand: string | null
  expiresAt: string | null
  notifiedAt: string | null
  respondedAt: string | null
  response: { type: string; reason: string | null; createdAt: string } | null
  request: {
    id: string
    code: string
    status: string
    priority: string
    bloodGroup: string
    component: string
    unitsRequired: number
    hospitalName: string
    state: string
    district: string
    city: string | null
    area: string | null
    neededBy: string | null
    createdAt: string
  }
}

export interface HospitalPublic {
  id: string
  name: string
  type: string
  state: string
  district: string
  city: string
}

export interface DonorConsent {
  type: string
  granted: boolean
  version: string | null
  grantedAt: string | null
  revokedAt: string | null
}

export interface DonorProfile {
  id: string
  fullName: string
  bloodGroup: string
  availability: string
  verificationStatus: string
  searchRadiusKm: number
  state: string | null
  district: string | null
  tehsil: string | null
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

export interface DonationItem {
  id: string
  status: string
  bloodGroup: string
  units: number
  scheduledAt: string | null
  donatedAt: string | null
  deferralReason: string | null
  certificateCode: string | null
  createdAt: string
  bloodBank: { id: string; name: string } | null
  hospital: { id: string; name: string } | null
  component: { code: string; name: string } | null
}

export interface DonorCard {
  cardId: string
  fullName: string
  bloodGroup: string
  availability: string
  verificationStatus: string
  state: string | null
  district: string | null
  approxArea: string | null
  memberSince: string
  lastDonationDate: string | null
  completedDonations: number
  totalUnits: number
  matchingReady: boolean
  note: string
}

export interface HospitalOwner {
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

export interface HospitalDashboard {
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

export interface StaffMember {
  id: string
  userId: string
  fullName: string
  staffRole: string
  isActive: boolean
}

export interface BloodBankOwner {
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

export interface InventoryUnit {
  id: string
  unitCode: string
  bloodBankId?: string
  component: string
  componentName: string
  bloodGroup: string
  collectionDate: string
  expiryDate: string
  status: string
  rawStatus?: string
  screeningStatus: string
  storageLocation: string | null
  activeReservationId: string | null
  isExpired: boolean
  daysToExpiry: number
}

export interface Reservation {
  id: string
  inventoryUnitId?: string
  unitCode: string
  component: string
  componentName?: string
  bloodGroup: string
  status: string
  expiresAt: string
  requestId: string | null
  notes?: string | null
}

export interface LowStockAlert {
  component: string
  availableUnits: number
  threshold: number
  shortfall: number
}

export interface NearExpiryAlert {
  unitId: string
  unitCode: string
  component: string
  bloodGroup: string
  status: string
  expiryDate: string
  daysLeft: number
}

export interface InventorySummary {
  items: Array<{ component: string; bloodGroup: string; available: number; reserved: number; quarantined: number; expired: number; other: number; total: number }>
  totals: { units: number; available: number; reserved: number; quarantined: number; expired: number; other: number }
  thresholds: Record<string, number>
}

export interface BankDashboard {
  bloodBank: BloodBankOwner
  inventory: { summary: InventorySummary; alerts: { lowStock: LowStockAlert[]; nearExpiry: NearExpiryAlert[] } }
  reservations: { active: number }
  transfers: { outgoingOpen: number; incomingOpen: number }
}

export interface TransferItem {
  id: string
  inventoryUnitId: string
  unitCode: string
  component: string
  componentName?: string
  bloodGroup: string
  collectionDate?: string
  expiryDate: string
  unitStatus: string
  screeningStatus?: string
  receivedAt: string | null
}

export interface Transfer {
  id: string
  code: string
  status: string
  fromBloodBank: { id: string; name: string; state?: string; district?: string; city?: string }
  toHospital: { id: string; name: string; state?: string; district?: string; city?: string } | null
  toBloodBank: { id: string; name: string; state?: string; district?: string; city?: string } | null
  requestedBy: { id: string; fullName: string }
  rejectedReason: string | null
  dispatchNote: string | null
  dispatchedAt: string | null
  receivedAt: string | null
  createdAt: string
  updatedAt?: string
  items: TransferItem[]
}

export interface TransferHistoryEntry {
  action: string
  actorId: string | null
  actorRole: string | null
  createdAt: string
  metadata: unknown
}

export interface NetworkFacility {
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
