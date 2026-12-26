import { useState } from 'react'
import {
  ArrowRight, Bell, Bot, Building2, Droplets, FileText, LayoutDashboard, Menu, Moon, ShieldCheck, Sun, TrendingUp, UsersRound, X,
} from 'lucide-react'
import type { UserPublic } from '../api/client.ts'
import { label } from '../api/format.ts'
import SosLive from '../features/sos/SosLive.tsx'
import OrgLive from '../features/org/OrgLive.tsx'
import OverviewLive from '../features/overview/OverviewLive.tsx'
import DonorProfileLive from '../features/donor/DonorProfileLive.tsx'
import HospitalsLive from '../features/directory/HospitalsLive.tsx'
import AdminConsole from '../features/admin/AdminConsole.tsx'
import AssistantLive from '../features/assistant/AssistantLive.tsx'
import PredictiveIntelligenceLive from '../features/analytics/PredictiveIntelligenceLive.tsx'
import DocumentsLive from '../features/documents/DocumentsLive.tsx'
import AccountLive from '../features/account/AccountLive.tsx'
import { canViewAdmin, canViewDocuments, canViewDonor, canViewPredictive, type AppView, type Navigate } from './navigation.ts'
import './live.css'

function initials(name: string): string {
  const cleaned = name.replace(/\[DEMO\]/gi, '').replace(/[^\p{L}\p{N}\s]/gu, ' ')
  const parts = cleaned.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'PC'
  return `${parts[0][0] ?? ''}${parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : ''}`.toUpperCase()
}

export default function AppShell({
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

  const nav = [
    { id: 'overview' as AppView, label: 'Overview', icon: LayoutDashboard },
    { id: 'requests' as AppView, label: 'SOS & blood requests', icon: Droplets },
    ...(canViewDonor(user) ? [{ id: 'donor' as AppView, label: 'Donor profile', icon: ShieldCheck }] : []),
    { id: 'facilities' as AppView, label: 'Hospitals & blood banks', icon: Building2 },
    { id: 'directory' as AppView, label: 'Verified hospitals', icon: Building2 },
    ...(canViewAdmin(user) ? [{ id: 'admin' as AppView, label: 'Admin console', icon: ShieldCheck }] : []),
    ...(canViewPredictive(user) ? [{ id: 'predictive' as AppView, label: 'Predictive intelligence', icon: TrendingUp }] : []),
    ...(canViewDocuments(user) ? [{ id: 'documents' as AppView, label: 'Documents', icon: FileText }] : []),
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
            Workspace <ArrowRight size={14} /> <strong>{current?.label ?? 'Overview'}</strong>
            <span className={`data-pill ${view === 'assistant' ? 'demo' : 'live'}`}>
              {view === 'assistant' ? 'AI · read-only tools' : 'Live API data'}
            </span>
          </div>
          <div className="top-actions">
            <button className="icon-button" type="button" onClick={() => setDarkMode(!darkMode)} aria-label="Toggle theme">
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button
              className="icon-button"
              type="button"
              aria-label="Notifications"
              aria-expanded={noticeOpen}
              onClick={() => setNoticeOpen(!noticeOpen)}
            >
              <Bell size={18} />
            </button>
            {noticeOpen && (
              <div className="notifications live-notice" role="status">
                <strong>Notifications</strong>
                <p>
                  Notification delivery is not enabled yet. The API stores queued notification records in the database,
                  but it does not send live messages. Real-time notifications are planned for Milestone F.
                </p>
                <button className="outline" type="button" style={{ marginTop: 10 }} onClick={() => setNoticeOpen(false)}>
                  <X size={13} /> Close
                </button>
              </div>
            )}
            <button className="avatar orange" type="button" onClick={() => go('account')} aria-label="Open account and sessions">
              {initials(user.fullName)}
            </button>
          </div>
        </header>

        <div className="content">
          {view === 'overview' && <OverviewLive user={user} onNavigate={onNavigate} />}
          {view === 'requests' && (
            <SosLive user={user} focusRequestId={focusRequestId} focusCreate={focusCreate} onFocusHandled={onFocusHandled} />
          )}
          {view === 'donor' && <DonorProfileLive user={user} onNavigate={onNavigate} />}
          {view === 'facilities' && <OrgLive user={user} />}
          {view === 'directory' && <HospitalsLive />}
          {view === 'admin' && <AdminConsole user={user} />}
          {view === 'predictive' && <PredictiveIntelligenceLive user={user} />}
          {view === 'documents' && <DocumentsLive user={user} />}
          {view === 'assistant' && <AssistantLive user={user} onNavigate={onNavigate} />}
          {view === 'account' && <AccountLive user={user} />}
        </div>
      </main>
    </div>
  )
}
