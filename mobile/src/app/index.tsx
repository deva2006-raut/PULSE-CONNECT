import { ActivityIndicator, View } from 'react-native'
import { Redirect } from 'expo-router'
import { useAuth } from '../auth/AuthContext'
import { useTheme } from '../theme/ThemeProvider'
import { AppText } from '../components/ui/AppText'

export default function Index() {
  const { user, loading } = useAuth()
  const { theme } = useTheme()

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.background, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 }}>
        <View
          style={{
            width: 58,
            height: 58,
            borderRadius: 18,
            backgroundColor: theme.colors.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ActivityIndicator color={theme.colors.onPrimary} />
        </View>
        <AppText variant="section">PULSE CONNECT</AppText>
        <AppText variant="small" color="secondary">
          Checking your session...
        </AppText>
      </View>
    )
  }

  if (!user) return <Redirect href="/login" />
  return <Redirect href="/app" />
}
