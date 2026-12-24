import { View, useWindowDimensions } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useAuth } from '../../auth/AuthContext'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Card } from '../../components/ui/Card'
import AdminHome from './AdminHome'
import BloodBankHome from './BloodBankHome'
import DonorHome from './DonorHome'
import HospitalHome from './HospitalHome'
import PatientHome from './PatientHome'

export default function HomeScreen() {
  const { workspace } = useAuth()
  const router = useRouter()
  const { theme } = useTheme()
  const { width } = useWindowDimensions()
  const c = theme.colors
  const horizontalPadding = width >= theme.breakpoints.wide ? 32 : width < 520 ? 14 : 20
  const home =
    workspace === 'donor' ? (
      <DonorHome />
    ) : workspace === 'hospital' ? (
      <HospitalHome />
    ) : workspace === 'blood_bank' ? (
      <BloodBankHome />
    ) : workspace === 'admin' ? (
      <AdminHome />
    ) : (
      <PatientHome />
    )

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: horizontalPadding, paddingTop: width >= theme.breakpoints.wide ? 26 : 16, alignItems: 'center' }}>
        <View style={{ width: '100%', maxWidth: theme.layout.maxWidth }}>
          <Card
            onPress={() => router.push('/app/assistant' as never)}
            padding={14}
            variant="primarySoft"
            shadow="none"
            accessibilityLabel="Open PULSE AI text assistant"
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  backgroundColor: c.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="sparkles-outline" size={18} color={c.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">PULSE AI</AppText>
                <AppText variant="caption" color="secondary" style={{ marginTop: 2, lineHeight: 16 }}>
                  Your Intelligent Healthcare Coordination Assistant · grounded text answers from your authorized data
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={17} color={c.primary} />
            </View>
          </Card>
        </View>
      </View>
      {home}
    </View>
  )
}
