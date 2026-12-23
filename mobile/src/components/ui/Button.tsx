import type { ComponentProps } from 'react'
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText, type TextColor } from './AppText'

type IoniconName = ComponentProps<typeof Ionicons>['name']

export type ButtonVariant = 'primary' | 'navy' | 'secondary' | 'soft' | 'ghost' | 'danger' | 'dangerOutline'

interface ButtonProps {
  label: string
  onPress: () => void
  variant?: ButtonVariant
  size?: 'sm' | 'md' | 'lg'
  icon?: IoniconName
  iconRight?: IoniconName
  loading?: boolean
  disabled?: boolean
  fullWidth?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
  accessibilityLabel?: string
  accessibilityHint?: string
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  iconRight,
  loading = false,
  disabled = false,
  fullWidth = false,
  style,
  testID,
  accessibilityLabel,
  accessibilityHint,
}: ButtonProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const isDisabled = disabled || loading

  const bg: Record<ButtonVariant, string> = {
    primary: c.primary,
    navy: c.navy,
    secondary: c.surface,
    soft: c.primarySoft,
    ghost: 'transparent',
    danger: c.critical,
    dangerOutline: c.surface,
  }
  const fg: Record<ButtonVariant, string> = {
    primary: c.onPrimary,
    navy: c.onNavy,
    secondary: c.text,
    soft: c.primary,
    ghost: c.primary,
    danger: c.onCritical,
    dangerOutline: c.critical,
  }
  const border: Record<ButtonVariant, string> = {
    primary: 'transparent',
    navy: 'transparent',
    secondary: c.borderStrong,
    soft: 'transparent',
    ghost: 'transparent',
    danger: 'transparent',
    dangerOutline: c.criticalBorder,
  }
  const textColor: Record<ButtonVariant, TextColor> = {
    primary: 'primaryOn',
    navy: 'onNavy',
    secondary: 'text',
    soft: 'primary',
    ghost: 'primary',
    danger: 'white',
    dangerOutline: 'critical',
  }

  const metrics = {
    sm: { height: 36, paddingHorizontal: 12, gap: 6, fontSize: 12, radius: theme.radius.sm + 2 },
    md: { height: 46, paddingHorizontal: 16, gap: 8, fontSize: 14, radius: theme.radius.md },
    lg: { height: 54, paddingHorizontal: 20, gap: 10, fontSize: 15, radius: theme.radius.md + 2 },
  }[size]

  const iconSize = size === 'sm' ? 15 : size === 'md' ? 18 : 20

  return (
    <Pressable
      testID={testID}
      onPress={() => {
        if (isDisabled) return
        if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
        onPress()
      }}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          height: metrics.height,
          paddingHorizontal: metrics.paddingHorizontal,
          gap: metrics.gap,
          borderRadius: metrics.radius,
          backgroundColor: bg[variant],
          borderColor: border[variant],
          opacity: isDisabled ? 0.55 : pressed ? 0.86 : 1,
          transform: [{ scale: pressed && !isDisabled ? 0.985 : 1 }],
        },
        fullWidth && styles.fullWidth,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg[variant]} />
      ) : icon ? (
        <Ionicons name={icon} size={iconSize} color={fg[variant]} />
      ) : null}
      <AppText variant={size === 'sm' ? 'smallStrong' : 'bodyStrong'} color={textColor[variant]} numberOfLines={1} style={{ fontSize: metrics.fontSize }}>
        {label}
      </AppText>
      {!loading && iconRight ? <Ionicons name={iconRight} size={iconSize} color={fg[variant]} /> : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  fullWidth: { alignSelf: 'stretch' },
})
