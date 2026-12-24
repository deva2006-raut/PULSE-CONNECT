import type { ComponentProps } from 'react'
import type { Ionicons } from '@expo/vector-icons'
import type { Workspace } from '../auth/AuthContext'

type IoniconName = ComponentProps<typeof Ionicons>['name']

export interface TabDefinition {
  href: string
  label: string
  icon: IoniconName
  iconActive: IoniconName
  primary?: boolean
}

export const WORKSPACE_META: Record<Workspace, { label: string; shortLabel: string; description: string }> = {
  patient: {
    label: 'Patient & attendant',
    shortLabel: 'Patient',
    description: 'Create requests, follow the timeline and find verified hospitals.',
  },
  donor: {
    label: 'Donor',
    shortLabel: 'Donor',
    description: 'Manage availability, respond to requests, view your card and privacy controls.',
  },
  hospital: {
    label: 'Hospital operations',
    shortLabel: 'Hospital',
    description: 'Monitor incoming SOS requests and coordinate blood component transfers.',
  },
  blood_bank: {
    label: 'Blood bank operations',
    shortLabel: 'Blood bank',
    description: 'Track inventory, alerts and transfers for your blood bank.',
  },
  admin: {
    label: 'Platform admin',
    shortLabel: 'Admin',
    description: 'Review pending facility registrations and platform requests.',
  },
}

export function getWorkspaceTabs(workspace: Workspace | null): TabDefinition[] {
  switch (workspace) {
    case 'donor':
      return [
        { href: '/app', label: 'Home', icon: 'home-outline', iconActive: 'home' },
        { href: '/app/requests', label: 'Requests', icon: 'notifications-outline', iconActive: 'notifications' },
        { href: '/app/card', label: 'Donor card', icon: 'card-outline', iconActive: 'card' },
        { href: '/app/privacy', label: 'Privacy', icon: 'lock-closed-outline', iconActive: 'lock-closed' },
        { href: '/app/account', label: 'Account', icon: 'person-outline', iconActive: 'person' },
      ]
    case 'hospital':
      return [
        { href: '/app', label: 'Home', icon: 'home-outline', iconActive: 'home' },
        { href: '/app/requests', label: 'Requests', icon: 'list-outline', iconActive: 'list' },
        { href: '/app/facility', label: 'Facility', icon: 'business-outline', iconActive: 'business' },
        { href: '/app/transfers', label: 'Transfers', icon: 'swap-horizontal-outline', iconActive: 'swap-horizontal' },
        { href: '/app/account', label: 'Account', icon: 'person-outline', iconActive: 'person' },
      ]
    case 'blood_bank':
      return [
        { href: '/app', label: 'Home', icon: 'home-outline', iconActive: 'home' },
        { href: '/app/inventory', label: 'Inventory', icon: 'file-tray-stacked-outline', iconActive: 'file-tray-stacked' },
        { href: '/app/facility', label: 'Facility', icon: 'water-outline', iconActive: 'water' },
        { href: '/app/transfers', label: 'Transfers', icon: 'swap-horizontal-outline', iconActive: 'swap-horizontal' },
        { href: '/app/account', label: 'Account', icon: 'person-outline', iconActive: 'person' },
      ]
    case 'admin':
      return [
        { href: '/app', label: 'Home', icon: 'home-outline', iconActive: 'home' },
        { href: '/app/requests', label: 'Requests', icon: 'list-outline', iconActive: 'list' },
        { href: '/app/verify', label: 'Verify', icon: 'shield-checkmark-outline', iconActive: 'shield-checkmark' },
        { href: '/app/users', label: 'Users', icon: 'people-outline', iconActive: 'people' },
        { href: '/app/account', label: 'Account', icon: 'person-outline', iconActive: 'person' },
      ]
    case 'patient':
    default:
      return [
        { href: '/app', label: 'Home', icon: 'home-outline', iconActive: 'home' },
        { href: '/app/requests', label: 'Requests', icon: 'list-outline', iconActive: 'list' },
        { href: '/app/sos', label: 'SOS', icon: 'radio-button-on', iconActive: 'radio-button-on', primary: true },
        { href: '/app/discover', label: 'Discover', icon: 'business-outline', iconActive: 'business' },
        { href: '/app/account', label: 'Account', icon: 'person-outline', iconActive: 'person' },
      ]
  }
}

export function isTabActive(pathname: string, href: string): boolean {
  const clean = pathname.replace(/\/+$/, '') || '/'
  if (href === '/app') return clean === '/app'
  return clean === href || clean.startsWith(`${href}/`)
}

export function workspaceForPath(pathname: string): Workspace | null {
  if (pathname.includes('/verify') || pathname.includes('/users')) return 'admin'
  if (pathname.includes('/inventory')) return 'blood_bank'
  if (pathname.includes('/card') || pathname.includes('/privacy')) return 'donor'
  return null
}
