import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'

export type CardVariant = 'surface' | 'muted' | 'strong' | 'primarySoft' | 'critical' | 'warning' | 'navy'
export type CardShadow = 'none' | 'sm' | 'md'

interface CardProps {
  children: ReactNode
  variant?: CardVariant
  shadow?: CardShadow
  padding?: number
  radius?: number
  onPress?: () => void
  style?: StyleProp<ViewStyle>
  accessibilityLabel?: string
  testID?: string
}

export function Card({
  children,
  variant = 'surface',
  shadow = 'sm',
  padding = 16,
  radius,
  onPress,
  style,
  accessibilityLabel,
  testID,
}: CardProps) {
  const { theme } = useTheme()
  const c = theme.colors

  const bg: Record<CardVariant, string> = {
    surface: c.surface,
    muted: c.surfaceMuted,
    strong: c.surfaceStrong,
    primarySoft: c.primarySoft,
    critical: c.criticalSoft,
    warning: c.warningSoft,
    navy: c.navy,
  }
  const borderColor: Record<CardVariant, string> = {
    surface: c.border,
    muted: c.border,
    strong: c.border,
    primarySoft: c.border,
    critical: c.criticalBorder,
    warning: c.warningBorder,
    navy: c.navy,
  }

  const base: StyleProp<ViewStyle> = [
    styles.card,
    {
      backgroundColor: bg[variant],
      borderColor: borderColor[variant],
      borderRadius: radius ?? theme.radius.lg,
      padding,
    },
    shadow === 'sm' ? theme.shadows.sm.mobile : shadow === 'md' ? theme.shadows.md.mobile : null,
    style,
  ]

  if (onPress) {
    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [base, { opacity: pressed ? 0.9 : 1, transform: [{ scale: pressed ? 0.992 : 1 }] }]}
      >
        {children}
      </Pressable>
    )
  }

  return (
    <View testID={testID} style={base}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    overflow: 'hidden',
  },
})
