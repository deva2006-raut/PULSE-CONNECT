import { useState } from 'react'
import { AuthProvider, useAuth } from './auth/AuthContext.tsx'
import AuthScreen from './features/auth/AuthScreen.tsx'
import Landing from './features/landing/Landing.tsx'
import AppShell from './layout/AppShell.tsx'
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
  type NavigateOptions,
} from './layout/navigation.ts'
import './App.css'

type Screen = 'landing' | 'auth' | AppView
type AuthMode = 'login' | 'register'

function canOpenView(user: Parameters<typeof canViewAdmin>[0] | null, view: AppView): boolean {
  if (!user) return false
  if (view === 'admin') return canViewAdmin(user)
  if (view === 'donor') return canViewDonor(user)
  if (view === 'predictive') return canViewPredictive(user)
  if (view === 'digital-twin') return canViewDigitalTwin(user)
  if (view === 'resource-router') return canViewResourceRouter(user)
  if (view === 'command-center') return canViewCommandCenter(user)
  if (view === 'command-3d') return canViewCommand3D(user)
  if (view === 'documents') return canViewDocuments(user)
  return true
}

function AppContent() {
  const { user, status } = useAuth()
  const [darkMode, setDarkMode] = useState(false)
  const [screen, setScreen] = useState<Screen>('landing')
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [focusRequestId, setFocusRequestId] = useState<string | null>(null)
  const [focusCreate, setFocusCreate] = useState(false)

  const openAuth = (mode: AuthMode) => {
    setAuthMode(mode)
    setScreen('auth')
  }

  const navigate: Navigate = (next: AppView, options?: NavigateOptions) => {
    if (!user || !canOpenView(user, next)) {
      setScreen('overview')
      return
    }
    setFocusRequestId(options?.requestId ?? null)
    setFocusCreate(Boolean(options?.create))
    setScreen(next)
  }

  const handleFocusHandled = () => {
    setFocusRequestId(null)
    setFocusCreate(false)
  }

  if (screen === 'auth') {
    return (
      <AuthScreen
        initialMode={authMode}
        onBack={() => setScreen('landing')}
        onSuccess={() => setScreen('overview')}
      />
    )
  }

  if (screen === 'landing') {
    return (
      <Landing
        signedIn={status === 'authenticated'}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        onLogin={() => openAuth('login')}
        onEnter={() => {
          if (status === 'authenticated') setScreen('overview')
          else openAuth('login')
        }}
        onFindBlood={() => {
          if (status === 'authenticated') navigate('requests')
          else openAuth('login')
        }}
        onDonor={() => {
          if (status === 'authenticated') {
            if (canViewDonor(user!)) navigate('donor')
            else navigate('overview')
          } else {
            openAuth('register')
          }
        }}
      />
    )
  }

  if (status === 'checking') {
    return (
      <div className="app-shell">
        <main className="main">
          <div className="content">
            <div className="state-box" role="status"><strong>Checking your session</strong>Looking for an active PULSE CONNECT session...</div>
          </div>
        </main>
      </div>
    )
  }

  if (status !== 'authenticated' || !user) {
    return <AuthScreen initialMode={authMode} onBack={() => setScreen('landing')} onSuccess={() => setScreen('overview')} />
  }

  const safeView: AppView = canOpenView(user, screen as AppView) ? (screen as AppView) : 'overview'

  return (
    <AppShell
      user={user}
      view={safeView}
      darkMode={darkMode}
      setDarkMode={setDarkMode}
      onNavigate={navigate}
      focusRequestId={focusRequestId}
      focusCreate={focusCreate}
      onFocusHandled={handleFocusHandled}
    />
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  )
}
