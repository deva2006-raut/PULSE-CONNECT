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
  const { workspace, user } = useAuth()
  const router = useRouter()
  const { theme } = useTheme()
  const { width } = useWindowDimensions()
  const c = theme.colors
  const horizontalPadding = width >= theme.breakpoints.wide ? 32 : width < 520 ? 14 : 20
  const canAnalytics = Boolean(user?.permissions?.includes('analytics.read'))
  const canRoute = Boolean(user?.permissions?.includes('transfers.manage'))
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

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
            <Card
              onPress={() => router.push('/app/campaigns' as never)}
              padding={12}
              shadow="none"
              accessibilityLabel="Open Donation Campaigns"
              style={{ minWidth: 148, flexGrow: 1, minHeight: 68 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="heart-outline" size={16} color={c.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText variant="caption" color="primary">Community</AppText>
                  <AppText variant="bodyStrong">Campaigns</AppText>
                </View>
              </View>
            </Card>
            {canAnalytics && (
              <Card
                onPress={() => router.push('/app/digital-twin' as never)}
                padding={12}
                shadow="none"
                accessibilityLabel="Open Digital Twin"
                style={{ minWidth: 148, flexGrow: 1, minHeight: 68 }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: c.warningSoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="pulse-outline" size={16} color={c.warning} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="caption" color="secondary">Simulated</AppText>
                    <AppText variant="bodyStrong">Digital Twin</AppText>
                  </View>
                </View>
              </Card>
            )}
            {canRoute && (
              <Card
                onPress={() => router.push('/app/resource-router' as never)}
                padding={12}
                shadow="none"
                accessibilityLabel="Open Resource Router"
                style={{ minWidth: 148, flexGrow: 1, minHeight: 68 }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: c.infoSoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="compass-outline" size={16} color={c.info} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="caption" color="secondary">Advisory</AppText>
                    <AppText variant="bodyStrong">Resource Router</AppText>
                  </View>
                </View>
              </Card>
            )}
            {canAnalytics && (
              <Card
                onPress={() => router.push('/app/command-center' as never)}
                padding={12}
                shadow="none"
                accessibilityLabel="Open Command Center"
                style={{ minWidth: 148, flexGrow: 1, minHeight: 68 }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: c.navySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="analytics-outline" size={16} color={c.navy} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="caption" color="secondary">Aggregate</AppText>
                    <AppText variant="bodyStrong">Command Center</AppText>
                  </View>
                </View>
              </Card>
            )}
          </View>
        </View>
      </View>
      {home}
    </View>
  )
}
