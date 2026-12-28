import type { UserPublic } from '../api/client.ts'

export type AppView =
  | 'overview'
  | 'requests'
  | 'donor'
  | 'facilities'
  | 'directory'
  | 'admin'
  | 'predictive'
  | 'digital-twin'
  | 'resource-router'
  | 'campaigns'
  | 'command-center'
  | 'command-3d'
  | 'documents'
  | 'notifications'
  | 'assistant'
  | 'account'

export interface NavigateOptions {
  requestId?: string
  create?: boolean
}

export type Navigate = (view: AppView, options?: NavigateOptions) => void

export function hasPermission(user: UserPublic, permission: string): boolean {
  return user.permissions.includes(permission)
}

export function canViewAdmin(user: UserPublic): boolean {
  return hasPermission(user, 'users.manage') || hasPermission(user, 'verifications.review')
}

export function canViewDonor(user: UserPublic): boolean {
  return user.roles.includes('DONOR') && hasPermission(user, 'donors.manage.self')
}

export function canViewPredictive(user: UserPublic): boolean {
  return hasPermission(user, 'analytics.read')
}

export function canViewDigitalTwin(user: UserPublic): boolean {
  return hasPermission(user, 'analytics.read')
}

export function canViewResourceRouter(user: UserPublic): boolean {
  return hasPermission(user, 'transfers.manage')
}

export function canViewCommandCenter(user: UserPublic): boolean {
  return hasPermission(user, 'analytics.read')
}

export function canViewCommand3D(user: UserPublic): boolean {
  return hasPermission(user, 'analytics.read') || hasPermission(user, 'transfers.manage')
}

export function canViewDocuments(user: UserPublic): boolean {
  return hasPermission(user, 'documents.manage.own') || hasPermission(user, 'documents.read')
}

export function canViewFacilities(user: UserPublic): boolean {
  return (
    hasPermission(user, 'hospitals.manage.own') ||
    hasPermission(user, 'bloodbanks.manage.own') ||
    hasPermission(user, 'transfers.manage') ||
    hasPermission(user, 'inventory.read') ||
    hasPermission(user, 'hospital_staff.manage') ||
    hasPermission(user, 'bloodbank_staff.manage') ||
    hasPermission(user, 'verifications.review')
  )
}
