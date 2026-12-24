import { useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { Ionicons } from '@expo/vector-icons'
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Haptics from 'expo-haptics'
import { useAuth } from '../auth/AuthContext'
import { ApiError, apiRegister, API_BASE_URL } from '../api/client'
import { useTheme } from '../theme/ThemeProvider'
import { AppText } from '../components/ui/AppText'
import { Banner } from '../components/ui/States'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Field } from '../components/ui/Field'
import { SelectChips } from '../components/ui/SelectChips'
import { IconButton } from '../components/ui/Screen'
import { errorText } from '../utils/format'

type AuthMode = 'signin' | 'register'
type RegisterRole = 'PATIENT' | 'DONOR'
type ContactMode = 'email' | 'phone'

const TRUST_POINTS = [
  { icon: 'shield-checkmark-outline' as const, title: 'Verified network', text: 'Hospitals and blood banks are reviewed before they appear in the network.' },
  { icon: 'lock-closed-outline' as const, title: 'Privacy by design', text: 'Donor addresses stay private. Requesters see only coarse distance bands.' },
  { icon: 'people-outline' as const, title: 'Human decisions', text: 'Qualified staff confirm compatibility, eligibility and every transfusion.' },
]

export default function LoginScreen() {
  const { user, loading, sessionExpired, clearSessionExpired, signIn } = useAuth()
  const { theme, resolvedMode, toggleTheme } = useTheme()
  const router = useRouter()
  const params = useLocalSearchParams<{ identifier?: string }>()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const isWide = width >= theme.breakpoints.wide
  const c = theme.colors

  const [mode, setMode] = useState<AuthMode>('signin')
  const [identifier, setIdentifier] = useState(typeof params.identifier === 'string' ? params.identifier : '')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<RegisterRole>('PATIENT')
  const [contactMode, setContactMode] = useState<ContactMode>('email')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  if (!loading && user && !busy) return <Redirect href="/app" />

  async function handleSignIn() {
    setError('')
    setSuccess('')
    if (!identifier.trim() || !password) {
      setError('Enter your email or phone and your password.')
      return
    }
    setBusy(true)
    try {
      await signIn(identifier, password)
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      router.replace('/app')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ACCOUNT_UNVERIFIED') {
        router.push({ pathname: '/pending', params: { identifier: identifier.trim() } })
        return
      }
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRegister() {
    setError('')
    setSuccess('')
    if (fullName.trim().length < 2) {
      setError('Enter your full name.')
      return
    }
    const contact = contactMode === 'email' ? email.trim() : phone.trim()
    if (!contact) {
      setError(contactMode === 'email' ? 'Enter your email address.' : 'Enter your phone number in international format.')
      return
    }
    if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError('Password must have at least 10 characters and include a letter and a number.')
      return
    }
    setBusy(true)
    try {
      await apiRegister({
        fullName: fullName.trim(),
        password,
        role,
        ...(contactMode === 'email' ? { email: contact } : { phone: contact }),
      })
      setSuccess('Account created. It stays PENDING_VERIFICATION until a Super Admin activates it. You can sign in after activation.')
      setIdentifier(contact)
      setPassword('')
      setMode('signin')
      setFullName('')
      setEmail('')
      setPhone('')
      router.push({ pathname: '/pending', params: { identifier: contact, role } })
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.background }} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, alignItems: 'center', paddingBottom: Math.max(insets.bottom, 20) + 16 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={{ width: '100%', maxWidth: 1180, paddingHorizontal: isWide ? 32 : 18, paddingTop: isWide ? 28 : 14, gap: 18 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="pulse" size={20} color={c.onPrimary} />
                </View>
                <View>
                  <AppText variant="section" style={{ fontFamily: 'Manrope_800ExtraBold', fontSize: 18 }}>
                    pulse<span style={{ color: c.primary }}>connect</span>
                  </AppText>
                  <AppText variant="caption" color="muted" style={{ marginTop: -2 }}>
                    Blood coordination network
                  </AppText>
                </View>
              </View>
              <IconButton
                icon={resolvedMode === 'dark' ? 'sunny-outline' : 'moon-outline'}
                label={resolvedMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                onPress={toggleTheme}
              />
            </View>

            <View style={{ flexDirection: isWide ? 'row' : 'column', gap: isWide ? 28 : 16, alignItems: 'stretch', marginTop: isWide ? 14 : 0 }}>
              {isWide ? (
                <LinearGradient
                  colors={[theme.palette.navy[950], theme.palette.navy[800], theme.palette.teal[800]]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{ flex: 1.05, borderRadius: theme.radius['2xl'], padding: 36, justifyContent: 'space-between', minHeight: 590, gap: 28 }}
                >
                  <View style={{ gap: 14 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 }}>
                      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.palette.teal[300] }} />
                      <AppText variant="eyebrow" color="white" style={{ letterSpacing: 0.9 }}>
                        One network · every lifesaving connection
                      </AppText>
                    </View>
                    <AppText variant="hero" color="white" style={{ fontSize: 42, lineHeight: 48, letterSpacing: -1.4, marginTop: 6 }}>
                      Coordinated blood response, when every minute counts.
                    </AppText>
                    <AppText variant="body" color="white" style={{ opacity: 0.82, maxWidth: 470, fontSize: 15, lineHeight: 23 }}>
                      PULSE CONNECT links patients, verified donors, hospitals and blood banks through one secure coordination layer.
                    </AppText>
                  </View>
                  <View style={{ gap: 12 }}>
                    {TRUST_POINTS.map(point => (
                      <View key={point.title} style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
                        <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' }}>
                          <Ionicons name={point.icon} size={17} color={theme.palette.teal[300]} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <AppText variant="smallStrong" color="white">
                            {point.title}
                          </AppText>
                          <AppText variant="caption" color="white" style={{ opacity: 0.75, marginTop: 2, lineHeight: 16 }}>
                            {point.text}
                          </AppText>
                        </View>
                      </View>
                    ))}
                    <View style={{ flexDirection: 'row', gap: 7, alignItems: 'flex-start', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.16)', paddingTop: 14, marginTop: 4 }}>
                      <Ionicons name="information-circle-outline" size={15} color="rgba(255,255,255,0.72)" style={{ marginTop: 1 }} />
                      <AppText variant="caption" color="white" style={{ opacity: 0.7, flex: 1 }}>
                        Coordination support only. Not a replacement for hospitals, blood banks, emergency services or medical advice.
                      </AppText>
                    </View>
                  </View>
                </LinearGradient>
              ) : (
                <LinearGradient
                  colors={[theme.palette.navy[900], theme.palette.teal[800]]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{ borderRadius: theme.radius.xl, padding: 20, gap: 8 }}
                >
                  <AppText variant="eyebrow" color="white" style={{ opacity: 0.8 }}>
                    One network · every lifesaving connection
                  </AppText>
                  <AppText variant="title" color="white" style={{ fontSize: 24, lineHeight: 30 }}>
                    Blood coordination when every minute counts.
                  </AppText>
                  <AppText variant="small" color="white" style={{ opacity: 0.8 }}>
                    For patients, donors, hospitals and blood banks. Every record is live from the API.
                  </AppText>
                </LinearGradient>
              )}

              <Card shadow="md" padding={isWide ? 26 : 18} style={{ flex: isWide ? 0.95 : undefined, justifyContent: 'center' }}>
                <View style={{ flexDirection: 'row', backgroundColor: c.surfaceMuted, borderRadius: theme.radius.md, padding: 4, marginBottom: 18 }}>
                  {(['signin', 'register'] as AuthMode[]).map(item => {
                    const selected = mode === item
                    return (
                      <Pressable
                        key={item}
                        onPress={() => {
                          setMode(item)
                          setError('')
                          setSuccess('')
                        }}
                        accessibilityRole="tab"
                        accessibilityState={{ selected }}
                        style={{
                          flex: 1,
                          paddingVertical: 10,
                          borderRadius: theme.radius.sm + 2,
                          alignItems: 'center',
                          backgroundColor: selected ? c.surface : 'transparent',
                          ...(selected ? theme.shadows.sm.mobile : null),
                        }}
                      >
                        <AppText variant="smallStrong" color={selected ? 'primary' : 'secondary'}>
                          {item === 'signin' ? 'Sign in' : 'Create account'}
                        </AppText>
                      </Pressable>
                    )
                  })}
                </View>

                <AppText variant="title" style={{ marginBottom: 4 }}>
                  {mode === 'signin' ? 'Welcome back' : 'Join PULSE CONNECT'}
                </AppText>
                <AppText variant="small" color="secondary" style={{ marginBottom: 16 }}>
                  {mode === 'signin'
                    ? 'Sign in with your email or phone number. The session uses a short-lived access token and a rotating refresh session.'
                    : 'Create a patient or donor account. New accounts need activation by a Super Admin before first sign-in.'}
                </AppText>

                {sessionExpired && !error && !success ? (
                  <View style={{ marginBottom: 12 }}>
                    <Banner tone="warning" title="Session ended">
                      Your session expired or was revoked. Sign in again to continue. You can dismiss this notice once you are ready.
                      <View style={{ flexDirection: 'row', marginTop: 8 }}>
                        <Button label="Dismiss" size="sm" variant="secondary" onPress={clearSessionExpired} />
                      </View>
                    </Banner>
                  </View>
                ) : null}
                {error ? (
                  <View style={{ marginBottom: 12 }}>
                    <Banner tone="error">{error}</Banner>
                  </View>
                ) : null}
                {success ? (
                  <View style={{ marginBottom: 12 }}>
                    <Banner tone="success" title="Account created">
                      {success}
                    </Banner>
                  </View>
                ) : null}

                {mode === 'signin' ? (
                  <View style={{ gap: 13 }}>
                    <Field
                      label="Email or phone"
                      icon="mail-outline"
                      value={identifier}
                      onChangeText={setIdentifier}
                      placeholder="you@example.com or +919876543210"
                      autoCapitalize="none"
                      autoComplete="username"
                      textContentType="username"
                      keyboardType="email-address"
                      returnKeyType="next"
                    />
                    <Field
                      label="Password"
                      icon="lock-closed-outline"
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Enter your password"
                      secureTextEntry
                      autoComplete="current-password"
                      textContentType="password"
                      returnKeyType="go"
                      onSubmitEditing={() => void handleSignIn()}
                    />
                    <Button label={busy ? 'Signing in...' : 'Sign in securely'} icon="log-in-outline" onPress={() => void handleSignIn()} loading={busy} fullWidth size="lg" />
                  </View>
                ) : (
                  <View style={{ gap: 13 }}>
                    <Field
                      label="Full name"
                      icon="person-outline"
                      value={fullName}
                      onChangeText={setFullName}
                      placeholder="Your full name"
                      autoComplete="name"
                    />
                    <SelectChips
                      label="I am creating an account as"
                      value={role}
                      onChange={value => setRole(value as RegisterRole)}
                      options={[
                        { label: 'Patient / attendant', value: 'PATIENT' },
                        { label: 'Volunteer donor', value: 'DONOR' },
                      ]}
                    />
                    <SelectChips
                      label="Contact method"
                      value={contactMode}
                      onChange={value => setContactMode(value as ContactMode)}
                      options={[
                        { label: 'Email', value: 'email' },
                        { label: 'Phone', value: 'phone' },
                      ]}
                    />
                    {contactMode === 'email' ? (
                      <Field
                        label="Email address"
                        icon="mail-outline"
                        value={email}
                        onChangeText={setEmail}
                        placeholder="you@example.com"
                        autoCapitalize="none"
                        keyboardType="email-address"
                        autoComplete="email"
                      />
                    ) : (
                      <Field
                        label="Phone number"
                        icon="call-outline"
                        value={phone}
                        onChangeText={setPhone}
                        placeholder="+919876543210"
                        keyboardType="phone-pad"
                        helper="Use international format with country code. Demo numbers only."
                      />
                    )}
                    <Field
                      label="Password"
                      icon="lock-closed-outline"
                      value={password}
                      onChangeText={setPassword}
                      placeholder="At least 10 characters"
                      secureTextEntry
                      autoComplete="new-password"
                      helper="At least 10 characters. Include at least one letter and one number."
                    />
                    <Button label={busy ? 'Creating account...' : 'Create account'} icon="person-add-outline" onPress={() => void handleRegister()} loading={busy} fullWidth size="lg" />
                  </View>
                )}

                <View style={{ marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: c.border, gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.success }} />
                    <AppText variant="caption" color="muted">
                      Live API · {API_BASE_URL}
                    </AppText>
                  </View>
                  <AppText variant="caption" color="muted" style={{ lineHeight: 16 }}>
                    Seed demo accounts have no password. Use your own activated account or the Super Admin created with{' '}
                    <AppText variant="caption" color="secondary" style={{ fontFamily: 'DMSans_600SemiBold' }}>
                      npm run auth:create-admin
                    </AppText>
                    . Never use real patient data in demo mode.
                  </AppText>
                </View>
              </Card>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {loading ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center' }]}>
          <ActivityIndicator color={c.primary} />
        </View>
      ) : null}
    </SafeAreaView>
  )
}
