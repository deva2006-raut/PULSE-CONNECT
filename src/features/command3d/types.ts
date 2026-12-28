export type DataOrigin = 'LIVE' | 'SYNTHETIC' | 'SIMULATED' | 'UNAVAILABLE'

export interface NetworkNode3D {
  id: string
  name: string
  kind: 'HOSPITAL' | 'BLOOD_BANK'
  city: string
  state: string
  x: number
  z: number
  latitude: number | null
  longitude: number | null
  availableUnits: number | null
  openSosCount: number | null
  status: 'OPERATIONAL' | 'LOW_STOCK' | 'ALERT' | 'UNKNOWN'
  dataOrigin: DataOrigin
  description: string
}

export interface NetworkEdge3D {
  id: string
  fromId: string
  toId: string
  label: string
  advisory: boolean
  dataOrigin: DataOrigin
}

export interface HospitalZone3D {
  id: string
  name: string
  floor: 1 | 2 | 3
  color: string
  position: [number, number, number]
  size: [number, number, number]
  category: string
  description: string
  operationalNote: string
}
