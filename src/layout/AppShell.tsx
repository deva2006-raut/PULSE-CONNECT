import { lazy, Suspense, useState } from 'react'
import {
  Activity, ArrowRight, Bell, Bot, Box, Building2, CalendarHeart, Compass, Droplets, FileText, LayoutDashboard, Menu, Moon, Radar, ShieldCheck, Sun, TrendingUp, UsersRound, X,
} from 'lucide-react'
import type { UserPublic } from '../api/client.ts'
import { label } from '../api/format.ts'
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton.tsx'
import SosLive from '../features/sos/SosLive.tsx'
import OrgLive from '../features/org/OrgLive.tsx'
import OverviewLive from '../features/overview/OverviewLive.tsx'
import DonorProfileLive from '../features/donor/DonorProfileLive.tsx'
import HospitalsLive from '../features/directory/HospitalsLive.tsx'
import AccountLive from '../features/account/AccountLive.tsx'

// Route-level lazy loading keeps Three.js and heavy analytics/AI modules out of the initial bundle.
const AdminConsole = lazy(() => import('../features/admin/AdminConsole.tsx'))
const AssistantLive = lazy(() => import('../features/assistant/AssistantLive.tsx'))
const PredictiveIntelligenceLive = lazy(() => import('../features/analytics/PredictiveIntelligenceLive.tsx'))
const CampaignsLive = lazy(() => import('../features/ecosystem/CampaignsLive.tsx'))
const CommandCenterLive = lazy(() => import('../features/ecosystem/CommandCenterLive.tsx'))
const CommandCenter3DLive = lazy(() => import('../features/command3d/CommandCenter3DLive.tsx'))
const DigitalTwinLive = lazy(() => import('../features/ecosystem/DigitalTwinLive.tsx'))
const ResourceRouterLive = lazy(() => import('../features/ecosystem/ResourceRouterLive.tsx'))
const DocumentsLive = lazy(() => import('../features/documents/DocumentsLive.tsx'))
import {
  canViewAdmin,
  canViewCommand3D,
  canViewCommandCenter,
  canViewDigitalTwin,
  canViewDocuments,
  canViewDonor,
  canViewPredictive,
  canViewResourceRouter,
  type AppView,
  type Navigate,
} from './navigation.ts'
import NotificationsLive from '../features/notifications/NotificationsLive.tsx'
import { RealtimeProvider, realtimeStatusLabel, useRealtime } from '../features/realtime/RealtimeContext.tsx'
import './live.css'
import '../design/milestone-m.css'

function initials(name: string): string {
  const cleaned = name.replace(/\[DEMO\]/gi, '').replace(/[^\p{L}\p{N}\s]/gu, ' ')
  const parts = cleaned.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'PC'
  return `${parts[0][0] ?? ''}${parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : ''}`.toUpperCase()
}

function AppShellInner({
  user,
  view,
  darkMode,
  setDarkMode,
  onNavigate,
  focusRequestId,
  focusCreate,
  onFocusHandled,
}: {
  user: UserPublic
  view: AppView
  darkMode: boolean
  setDarkMode: (value: boolean) => void
  onNavigate: Navigate
  focusRequestId: string | null
  focusCreate: boolean
  onFocusHandled: () => void
}) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const realtime = useRealtime()
  const realtimeLabel = realtimeStatusLabel(realtime.status, realtime.stale)
  const realtimeTone = realtime.status === 'live' && !realtime.stale ? 'live' : realtime.status === 'unavailable' || realtime.status === 'offline' ? 'demo' : 'stale'
  const staleExplanation = 'Data may be out of date. Refreshing after reconnect.'
  const realtimeAriaLabel = view === 'assistant'
    ? 'AI · read-only tools'
    : `${realtimeLabel}${realtime.stale ? `. ${staleExplanation}` : ''}`
  const realtimeTitle = realtime.lastSyncAt
    ? `${realtimeAriaLabel} · Last realtime sync: ${new Date(realtime.lastSyncAt).toLocaleTimeString()}`
    : realtimeAriaLabel
  const compactRealtimeLabel = view === 'assistant'
    ? 'AI'
    : realtime.status === 'live'
      ? realtime.stale ? 'Stale' : 'Live'
      : realtime.status === 'connecting'
        ? 'Connecting'
        : realtime.status === 'reconnecting'
          ? 'Reconnecting'
          : realtime.status === 'offline'
            ? 'Offline'
            : 'Unavailable'

  const nav = [
    { id: 'overview' as AppView, label: 'Overview', icon: LayoutDashboard },
    { id: 'requests' as AppView, label: 'SOS & blood requests', icon: Droplets },
    ...(canViewDonor(user) ? [{ id: 'donor' as AppView, label: 'Donor profile', icon: ShieldCheck }] : []),
    { id: 'facilities' as AppView, label: 'Hospitals & blood banks', icon: Building2 },
    { id: 'directory' as AppView, label: 'Verified hospitals', icon: Building2 },
    ...(canViewAdmin(user) ? [{ id: 'admin' as AppView, label: 'Admin console', icon: ShieldCheck }] : []),
    ...(canViewPredictive(user) ? [{ id: 'predictive' as AppView, label: 'Predictive intelligence', icon: TrendingUp }] : []),
    ...(canViewDigitalTwin(user) ? [{ id: 'digital-twin' as AppView, label: 'Digital twin', icon: Activity }] : []),
    ...(canViewResourceRouter(user) ? [{ id: 'resource-router' as AppView, label: 'Resource router', icon: Compass }] : []),
    { id: 'campaigns' as AppView, label: 'Donation campaigns', icon: CalendarHeart },
    ...(canViewCommandCenter(user) ? [{ id: 'command-center' as AppView, label: 'Command center', icon: Radar }] : []),
    ...(canViewCommand3D(user) ? [{ id: 'command-3d' as AppView, label: '3D healthcare view', icon: Box }] : []),
    ...(canViewDocuments(user) ? [{ id: 'documents' as AppView, label: 'Documents', icon: FileText }] : []),
    { id: 'notifications' as AppView, label: realtime.unreadCount > 0 ? `Notifications (${realtime.unreadCount})` : 'Notifications', icon: Bell },
    { id: 'assistant' as AppView, label: 'PULSE AI', icon: Bot },
    { id: 'account' as AppView, label: 'Account & sessions', icon: UsersRound },
  ]

  const current = nav.find(item => item.id === view)
  const go = (next: AppView) => {
    setMobileOpen(false)
    onNavigate(next)
  }

  return (
    <div className={`app-shell ${darkMode ? 'dark-mode' : ''}`}>
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`} aria-label="Primary navigation">
        <button className="brand" type="button" onClick={() => go('overview')} style={{ border: 0, background: 'none', cursor: 'pointer' }}>
          <span className="brand-mark"><Droplets size={19} fill="currentColor" /></span>
          pulse<span className="brand-accent">connect</span>
        </button>
        <div className="workspace-label">COORDINATION DESK <i /></div>
        <nav>
          {nav.map(({ id, label: itemLabel, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${view === id ? 'active' : ''}`}
              aria-current={view === id ? 'page' : undefined}
              onClick={() => go(id)}
            >
              <Icon size={18} /><span>{itemLabel}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy">
            <ShieldCheck size={16} />
            <span><strong>Privacy first</strong><small>Exact donor addresses are never shared.</small></span>
          </div>
          <button className="profile" type="button" onClick={() => go('account')} style={{ border: 0, background: 'none', width: '100%', cursor: 'pointer', textAlign: 'left' }}>
            <span className="avatar orange">{initials(user.fullName)}</span>
            <span>
              <strong className="account-sidebar-name">{user.fullName}</strong>
              <small>{user.roles.map(label).join(', ') || 'No role'}</small>
            </span>
            <ArrowRight size={15} />
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button className="mobile-menu" type="button" aria-label="Open navigation menu" onClick={() => setMobileOpen(!mobileOpen)}>
            <Menu size={20} />
          </button>
          <div className="crumbs">
            <span className="crumbs-prefix">Workspace <ArrowRight size={14} /></span>
            <strong title={current?.label ?? 'Overview'}>{current?.label ?? 'Overview'}</strong>
            <span
              className={`mobile-realtime-status ${view === 'assistant' ? 'demo' : realtimeTone}`}
              role="status"
              aria-label={realtimeAriaLabel}
              title={realtimeTitle}
            >
              <span className="mobile-realtime-dot" aria-hidden="true" />
              {compactRealtimeLabel}
            </span>
            <span
              className={`data-pill ${view === 'assistant' ? 'demo' : realtimeTone}`}
              role="status"
              title={realtime.lastSyncAt ? `Last realtime sync: ${new Date(realtime.lastSyncAt).toLocaleTimeString()}` : 'Realtime connection status'}
            >
              {view === 'assistant' ? 'AI · read-only tools' : realtimeLabel}
            </span>
            {realtime.stale && view !== 'assistant' && (
              <span className="stale-note">{staleExplanation}</span>
            )}
          </div>
          <div className="top-actions">
            <button className="icon-button" type="button" onClick={() => setDarkMode(!darkMode)} aria-label="Toggle theme">
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button
              className="icon-button has-badge"
              type="button"
              aria-label={realtime.unreadCount > 0 ? `Notifications, ${realtime.unreadCount} unread` : 'Notifications'}
              aria-expanded={noticeOpen}
              onClick={() => setNoticeOpen(!noticeOpen)}
            >
              <Bell size={18} />
              {realtime.unreadCount > 0 && <span className="unread-badge">{realtime.unreadCount > 9 ? '9+' : realtime.unreadCount}</span>}
            </button>
            {noticeOpen && (
              <div className="notifications live-notice" role="status">
                <strong>Notifications · {realtime.unreadCount} unread</strong>
                {realtime.notificationsError && <p>Could not load notifications: {realtime.notificationsError}</p>}
                {realtime.notifications.slice(0, 4).map(item => (
                  <div key={item.id} className="notice-preview">
                    <i style={{ background: item.status === 'READ' ? '#a5afb3' : '#0f9b8e' }} />
                    <span>
                      <b>{item.title}</b>
                      <small>{item.status.replaceAll('_', ' ')} · {new Date(item.createdAt).toLocaleTimeString()}</small>
                    </span>
                  </div>
                ))}
                {realtime.notifications.length === 0 && <p>No notifications yet.</p>}
                <p className="notice-small">Push delivery is NOT_CONFIGURED. In-app notifications arrive over the live connection.</p>
                <div className="live-head-actions" style={{ marginTop: 10 }}>
                  <button className="outline" type="button" onClick={() => { setNoticeOpen(false); go('notifications') }}>
                    Open notification centre
                  </button>
                  <button className="outline" type="button" onClick={() => setNoticeOpen(false)}>
                    <X size={13} /> Close
                  </button>
                </div>
              </div>
            )}
            <button className="avatar orange" type="button" onClick={() => go('account')} aria-label="Open account and sessions">
              {initials(user.fullName)}
            </button>
          </div>
        </header>

        <div className="content">
          <Suspense fallback={<LoadingSkeleton label="Loading workspace module" cards={3} />}>
            {view === 'overview' && <OverviewLive user={user} onNavigate={onNavigate} />}
            {view === 'requests' && (
              <SosLive user={user} focusRequestId={focusRequestId} focusCreate={focusCreate} onFocusHandled={onFocusHandled} />
            )}
            {view === 'donor' && <DonorProfileLive user={user} onNavigate={onNavigate} />}
            {view === 'facilities' && <OrgLive user={user} />}
            {view === 'directory' && <HospitalsLive />}
            {view === 'admin' && <AdminConsole user={user} />}
            {view === 'predictive' && <PredictiveIntelligenceLive user={user} />}
            {view === 'digital-twin' && <DigitalTwinLive />}
            {view === 'resource-router' && <ResourceRouterLive />}
            {view === 'campaigns' && <CampaignsLive user={user} />}
            {view === 'command-center' && <CommandCenterLive />}
            {view === 'command-3d' && <CommandCenter3DLive darkMode={darkMode} />}
            {view === 'documents' && <DocumentsLive user={user} />}
            {view === 'notifications' && <NotificationsLive onOpenRequest={requestId => onNavigate('requests', { requestId })} />}
            {view === 'assistant' && <AssistantLive user={user} onNavigate={onNavigate} />}
            {view === 'account' && <AccountLive user={user} />}
          </Suspense>
        </div>
      </main>
    </div>
  )
}

export default function AppShell(props: Parameters<typeof AppShellInner>[0]) {
  return (
    <RealtimeProvider>
      <AppShellInner {...props} />
    </RealtimeProvider>
  )
}
