import { useRef, type ComponentProps } from 'react'
import { ActivityIndicator, Animated, Platform, Pressable, StyleSheet, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from './AppText'

interface HoldToConfirmButtonProps {
  label: string
  holdingLabel?: string
  icon?: ComponentProps<typeof Ionicons>['name']
  onConfirm: () => void
  disabled?: boolean
  loading?: boolean
  holdMs?: number
  testID?: string
}

/**
 * Sensitive actions such as PULSE SOS submission need a deliberate press-and-hold.
 * Releasing early cancels the action, which prevents accidental submissions.
 */
export function HoldToConfirmButton({
  label,
  holdingLabel = 'Keep holding...',
  icon = 'radio-button-on',
  onConfirm,
  disabled = false,
  loading = false,
  holdMs,
  testID,
}: HoldToConfirmButtonProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const progress = useRef(new Animated.Value(0)).current
  const confirmed = useRef(false)
  const running = useRef<Animated.CompositeAnimation | null>(null)
  const duration = holdMs ?? theme.motion.hold
  const blocked = disabled || loading

  const reset = () => {
    running.current?.stop()
    running.current = null
    confirmed.current = false
    Animated.timing(progress, { toValue: 0, duration: theme.motion.fast, useNativeDriver: false }).start()
  }

  const start = () => {
    if (blocked) return
    confirmed.current = false
    running.current?.stop()
    progress.setValue(0)
    running.current = Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: t => t,
      useNativeDriver: false,
    })
    running.current.start(({ finished }) => {
      if (!finished || confirmed.current) return
      confirmed.current = true
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
      }
      onConfirm()
    })
  }

  const fillWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] })

  return (
    <View style={{ gap: 6 }}>
      <Pressable
        testID={testID}
        onPressIn={start}
        onPressOut={reset}
        disabled={blocked}
        accessibilityRole="button"
        accessibilityLabel={`${label}. Press and hold for ${(duration / 1000).toFixed(1)} seconds.`}
        accessibilityHint="Release early to cancel."
        accessibilityState={{ disabled: blocked, busy: loading }}
        style={[
          styles.button,
          {
            backgroundColor: c.critical,
            borderRadius: theme.radius.lg,
            opacity: blocked ? 0.55 : 1,
          },
        ]}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { width: fillWidth, backgroundColor: c.criticalSoft, opacity: 0.35 }]} />
        <View style={styles.content}>
          {loading ? (
            <ActivityIndicator color={c.onCritical} />
          ) : (
            <Ionicons name={icon} size={20} color={c.onCritical} />
          )}
          <AppText variant="bodyStrong" color="white" style={{ fontSize: 15 }}>
            {loading ? 'Sending PULSE SOS...' : label}
          </AppText>
        </View>
      </Pressable>
      <AppText variant="caption" color="muted" align="center">
        Press and hold for {(duration / 1000).toFixed(1)} seconds to confirm. Release early to cancel.
      </AppText>
    </View>
  )
}

const styles = StyleSheet.create({
  button: {
    minHeight: 54,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    paddingHorizontal: 18,
  },
})
