import type { ComponentProps, ReactNode } from 'react'
import {
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from './AppText'
import { Card, type CardShadow } from './Card'

type IoniconName = ComponentProps<typeof Ionicons>['name']

interface ScreenProps {
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  contentStyle?: StyleProp<ViewStyle>
  testID?: string
}

export function Screen({ children, refreshing = false, onRefresh, contentStyle, testID }: ScreenProps) {
  const { theme } = useTheme()
  const { width } = useWindowDimensions()
  const isWide = width >= theme.breakpoints.wide
  const isCompact = width < 520

  return (
    <ScrollView
      testID={testID}
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentContainerStyle={[
        {
          alignItems: 'center',
          paddingHorizontal: isWide ? 32 : isCompact ? 14 : 20,
          paddingTop: isWide ? 26 : 16,
          paddingBottom: isWide ? 44 : 110,
        },
        contentStyle,
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        ) : undefined
      }
    >
      <View style={{ width: '100%', maxWidth: theme.layout.maxWidth, gap: isWide ? 18 : 14 }}>{children}</View>
    </ScrollView>
  )
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  right,
}: {
  eyebrow?: string
  title: string
  subtitle?: string
  right?: ReactNode
}) {
  const { theme } = useTheme()
  const { width } = useWindowDimensions()
  const isCompact = width < 640
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
      <View style={{ flex: 1, minWidth: isCompact ? 220 : 320, gap: 5 }}>
        {eyebrow ? (
          <AppText variant="eyebrow" color="primary">
            {eyebrow}
          </AppText>
        ) : null}
        <AppText variant="hero" style={{ fontSize: isCompact ? 27 : 32, lineHeight: isCompact ? 32 : 38 }} accessibilityRole="header">
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small" color="secondary" style={{ maxWidth: 680, lineHeight: 19 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{right}</View> : null}
      {theme.mode === 'dark' ? null : null}
    </View>
  )
}

export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onAction,
  icon,
}: {
  title: string
  subtitle?: string
  actionLabel?: string
  onAction?: () => void
  icon?: IoniconName
}) {
  const { theme } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="section">{title}</AppText>
        {subtitle ? (
          <AppText variant="caption" color="muted">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={8}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 }}
        >
          <AppText variant="smallStrong" color="primary">
            {actionLabel}
          </AppText>
          <Ionicons name={icon ?? 'chevron-forward'} size={14} color={theme.colors.primary} />
        </Pressable>
      ) : null}
    </View>
  )
}

type StatTone = 'primary' | 'navy' | 'critical' | 'warning' | 'success' | 'info' | 'muted'

export function StatCard({
  label: statLabel,
  value,
  detail,
  icon,
  tone = 'primary',
  onPress,
  shadow = 'sm',
}: {
  label: string
  value: string | number
  detail?: string
  icon?: IoniconName
  tone?: StatTone
  onPress?: () => void
  shadow?: CardShadow
}) {
  const { theme } = useTheme()
  const c = theme.colors
  const palette: Record<StatTone, { fg: string; bg: string }> = {
    primary: { fg: c.primary, bg: c.primarySoft },
    navy: { fg: c.navy, bg: c.navySoft },
    critical: { fg: c.critical, bg: c.criticalSoft },
    warning: { fg: c.warning, bg: c.warningSoft },
    success: { fg: c.success, bg: c.successSoft },
    info: { fg: c.info, bg: c.infoSoft },
    muted: { fg: c.textSecondary, bg: c.surfaceMuted },
  }
  const p = palette[tone]
  return (
    <Card onPress={onPress} padding={14} shadow={shadow} style={{ flex: 1, minWidth: 140 }} accessibilityLabel={`${statLabel}: ${value}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <AppText variant="eyebrow" color="muted" numberOfLines={1} style={{ flex: 1 }}>
          {statLabel}
        </AppText>
        {icon ? (
          <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: p.bg, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={15} color={p.fg} />
          </View>
        ) : null}
      </View>
      <AppText variant="display" style={{ marginTop: 8 }} color={tone === 'critical' ? 'critical' : 'text'}>
        {value}
      </AppText>
      {detail ? (
        <AppText variant="caption" color="muted" style={{ marginTop: 2 }} numberOfLines={2}>
          {detail}
        </AppText>
      ) : null}
    </Card>
  )
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{children}</View>
}

export function InfoRow({ label: rowLabel, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, paddingVertical: 5 }}>
      <AppText variant="small" color="muted" style={{ flex: 1 }}>
        {rowLabel}
      </AppText>
      <AppText variant={mono ? 'mono' : 'smallStrong'} style={{ flex: 1.2, textAlign: 'right' }}>
        {value}
      </AppText>
    </View>
  )
}

export function Divider() {
  const { theme } = useTheme()
  return <View style={{ height: 1, backgroundColor: theme.colors.border }} />
}

export function ProgressSteps({ steps, current }: { steps: string[]; current: number }) {
  const { theme } = useTheme()
  const c = theme.colors
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      {steps.map((step, index) => {
        const done = index < current
        const active = index === current
        return (
          <View key={step} style={{ flex: 1, alignItems: 'center', gap: 5 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%' }}>
              <View style={{ flex: 1, height: 2, backgroundColor: index === 0 ? 'transparent' : done || active ? c.primary : c.border }} />
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: done ? c.primary : active ? c.primarySoft : c.surfaceMuted,
                  borderWidth: 1,
                  borderColor: done || active ? c.primary : c.border,
                }}
              >
                {done ? (
                  <Ionicons name="checkmark" size={14} color={c.onPrimary} />
                ) : (
                  <AppText variant="caption" style={{ color: active ? c.primary : c.textMuted, fontFamily: 'DMSans_700Bold' }}>
                    {index + 1}
                  </AppText>
                )}
              </View>
              <View style={{ flex: 1, height: 2, backgroundColor: index === steps.length - 1 ? 'transparent' : done ? c.primary : c.border }} />
            </View>
            <AppText variant="caption" align="center" style={{ color: active ? c.primary : done ? c.textSecondary : c.textMuted, fontFamily: active ? 'DMSans_600SemiBold' : 'DMSans_400Regular' }}>
              {step}
            </AppText>
          </View>
        )
      })}
    </View>
  )
}

export function IconButton({
  icon,
  onPress,
  label,
  tone = 'default',
}: {
  icon: IoniconName
  onPress: () => void
  label: string
  tone?: 'default' | 'primary'
}) {
  const { theme } = useTheme()
  const c = theme.colors
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: tone === 'primary' ? c.primarySoft : c.surfaceMuted,
        borderWidth: 1,
        borderColor: tone === 'primary' ? c.primary + '40' : c.border,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={tone === 'primary' ? c.primary : c.textSecondary} />
    </Pressable>
  )
}

export const screenStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  gap4: { gap: 4 },
  gap6: { gap: 6 },
  gap8: { gap: 8 },
  gap10: { gap: 10 },
  gap12: { gap: 12 },
  gap14: { gap: 14 },
  flex1: { flex: 1 },
  webNoOutline: Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {},
})
