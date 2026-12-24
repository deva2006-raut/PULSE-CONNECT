import { View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '../theme/ThemeProvider'
import { AppText } from '../components/ui/AppText'
import { Banner, SafetyNote, StatusBadge } from '../components/ui/States'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Divider, InfoRow, PageHeader, SectionHeader } from '../components/ui/Screen'

export default function PendingVerificationScreen() {
  const params = useLocalSearchParams<{ identifier?: string; role?: string }>()
  const router = useRouter()
  const { theme } = useTheme()
  const c = theme.colors
  const identifier = typeof params.identifier === 'string' ? params.identifier : ''
  const role = typeof params.role === 'string' ? params.role : ''

  const steps = [
    { icon: 'person-add-outline' as const, title: 'Registration received', text: 'Your account exists with status PENDING_VERIFICATION.' },
    { icon: 'shield-checkmark-outline' as const, title: 'Administrator review', text: 'A Super Admin checks and activates the account. Staff accounts also need a facility staff link.' },
    { icon: 'log-in-outline' as const, title: 'First sign-in', text: 'After activation you can sign in with the same email or phone and password.' },
  ]

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.background }} edges={['top', 'left', 'right']}>
      <View style={{ flex: 1, paddingHorizontal: 18, paddingVertical: 18 }}>
        <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center', flexGrow: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="pulse" size={19} color={c.onPrimary} />
            </View>
            <AppText variant="section" style={{ fontFamily: 'Manrope_800ExtraBold', fontSize: 17 }}>
              pulse<span style={{ color: c.primary }}>connect</span>
            </AppText>
          </View>

          <PageHeader
            eyebrow="Account activation"
            title="Pending verification"
            subtitle="Your account is registered but not active yet. Sign-in stays blocked until a Super Admin activates it."
            right={<StatusBadge status="PENDING" labelText="Pending verification" />}
          />

          <View style={{ height: 14 }} />

          <Banner tone="info" title="What this means">
            This is an account review state, not an error. Do not create another account for the same email or phone number.
          </Banner>

          <View style={{ height: 14 }} />

          <Card padding={16}>
            <SectionHeader title="Account details" subtitle="Check that your contact details are correct." />
            <View style={{ marginTop: 8 }}>
              <InfoRow label="Sign-in contact" value={identifier || 'Not provided'} />
              {role ? <InfoRow label="Requested account type" value={role === 'DONOR' ? 'Volunteer donor' : 'Patient / attendant'} /> : null}
              <InfoRow label="Account status" value="PENDING_VERIFICATION" />
            </View>
            <Divider />
            <View style={{ gap: 12, marginTop: 12 }}>
              {steps.map((step, index) => (
                <View key={step.title} style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
                  <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={step.icon} size={16} color={c.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="smallStrong">
                      {index + 1}. {step.title}
                    </AppText>
                    <AppText variant="caption" color="secondary" style={{ marginTop: 2, lineHeight: 16 }}>
                      {step.text}
                    </AppText>
                  </View>
                </View>
              ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
              <Button
                label="Back to sign in"
                icon="arrow-back"
                onPress={() =>
                  router.replace({
                    pathname: '/login',
                    params: identifier ? { identifier } : {},
                  } as never)
                }
                style={{ flexGrow: 1 }}
              />
            </View>
          </Card>

          <View style={{ height: 14 }} />

          <SafetyNote>
            PULSE CONNECT does not show fake verification controls. Only a platform administrator can activate the account through the admin API. If activation takes too long, contact the PULSE CONNECT administrator for your organisation.
          </SafetyNote>
        </View>
      </View>
    </SafeAreaView>
  )
}
