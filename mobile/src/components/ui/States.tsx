import type { ComponentProps, ReactNode } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from './AppText'
import { Button } from './Button'
import { Card } from './Card'

type IoniconName = ComponentProps<typeof Ionicons>['name']

export function StatusBadge({ status, labelText }: { status: string; labelText?: string }) {
  const { theme } = useTheme()
  const c = theme.colors
  const value = status.toUpperCase()

  const tone: 'success' | 'info' | 'warning' | 'critical' | 'neutral' = (() => {
    if (['AVAILABLE', 'VERIFIED', 'COMPLETED', 'RECEIVED', 'APPROVED', 'FULFILLED', 'ACTIVE', 'MATCHED', 'ACCEPTED', 'PASSED', 'NOT_REQUIRED', 'TRANSFERRED', 'DONATED'].includes(value)) return 'success'
    if (['RESERVED', 'REQUESTED', 'DISPATCHED', 'IN_TRANSIT', 'SCHEDULED', 'ISSUED', 'IN_PROGRESS'].includes(value)) return 'info'
    if (['PENDING', 'PENDING_VERIFICATION', 'QUARANTINED', 'URGENT', 'DEFERRED', 'DO_NOT_DISTURB', 'NEGOTIATING', 'WARNING'].includes(value)) return 'warning'
    if (['CRITICAL', 'EXPIRED', 'REJECTED', 'CANCELLED', 'FAILED', 'DECLINED', 'DISCARDED', 'SUSPENDED', 'DEACTIVATED'].includes(value)) return 'critical'
    return 'neutral'
  })()

  const palette = {
    success: { bg: c.successSoft, fg: c.success, dot: c.success },
    info: { bg: c.infoSoft, fg: c.info, dot: c.info },
    warning: { bg: c.warningSoft, fg: c.warning, dot: c.warning },
    critical: { bg: c.criticalSoft, fg: c.critical, dot: c.critical },
    neutral: { bg: c.surfaceStrong, fg: c.textSecondary, dot: c.textMuted },
  }[tone]

  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <View style={[styles.dot, { backgroundColor: palette.dot }]} />
      <AppText variant="caption" style={{ color: palette.fg, fontFamily: 'DMSans_600SemiBold' }} numberOfLines={1}>
        {labelText ?? status.replaceAll('_', ' ')}
      </AppText>
    </View>
  )
}

export function SyntheticBadge({ labelText = 'Synthetic demo' }: { labelText?: string }) {
  const { theme } = useTheme()
  const c = theme.colors
  return (
    <View style={[styles.badge, { backgroundColor: c.warningSoft, borderWidth: 1, borderColor: c.warningBorder }]}>
      <Ionicons name="flask-outline" size={11} color={c.warning} />
      <AppText variant="caption" style={{ color: c.warning, fontFamily: 'DMSans_600SemiBold' }}>
        {labelText}
      </AppText>
    </View>
  )
}

export function LivePill({ labelText = 'Live API' }: { labelText?: string }) {
  const { theme } = useTheme()
  const c = theme.colors
  return (
    <View style={[styles.badge, { backgroundColor: c.successSoft, borderWidth: 1, borderColor: c.successBorder }]}>
      <View style={[styles.dot, { backgroundColor: c.success }]} />
      <AppText variant="caption" style={{ color: c.success, fontFamily: 'DMSans_600SemiBold' }}>
        {labelText}
      </AppText>
    </View>
  )
}

type BannerTone = 'error' | 'success' | 'info' | 'warning' | 'offline'

export function Banner({
  tone,
  title,
  children,
  onRetry,
  retryLabel = 'Try again',
}: {
  tone: BannerTone
  title?: string
  children?: ReactNode
  onRetry?: () => void
  retryLabel?: string
}) {
  const { theme } = useTheme()
  const c = theme.colors
  const palette = {
    error: { bg: c.criticalSoft, border: c.criticalBorder, fg: c.critical, icon: 'alert-circle' as IoniconName },
    success: { bg: c.successSoft, border: c.successBorder, fg: c.success, icon: 'checkmark-circle' as IoniconName },
    info: { bg: c.infoSoft, border: c.infoBorder, fg: c.info, icon: 'information-circle' as IoniconName },
    warning: { bg: c.warningSoft, border: c.warningBorder, fg: c.warning, icon: 'warning' as IoniconName },
    offline: { bg: c.warningSoft, border: c.warningBorder, fg: c.warning, icon: 'cloud-offline' as IoniconName },
  }[tone]

  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: palette.bg, borderColor: palette.border }]}
    >
      <Ionicons name={palette.icon} size={18} color={palette.fg} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 3 }}>
        {title ? (
          <AppText variant="smallStrong" style={{ color: palette.fg }}>
            {title}
          </AppText>
        ) : null}
        {typeof children === 'string' ? (
          <AppText variant="small" style={{ color: palette.fg }}>
            {children}
          </AppText>
        ) : (
          children
        )}
        {onRetry ? (
          <View style={{ alignSelf: 'flex-start', marginTop: 6 }}>
            <Button label={retryLabel} size="sm" variant="secondary" onPress={onRetry} icon="refresh" />
          </View>
        ) : null}
      </View>
    </View>
  )
}

export function LoadingState({ labelText = 'Loading live data...' }: { labelText?: string }) {
  const { theme } = useTheme()
  return (
    <Card variant="muted" shadow="none">
      <View style={{ alignItems: 'center', gap: 10, paddingVertical: 18 }}>
        <ActivityIndicator color={theme.colors.primary} />
        <AppText variant="small" color="secondary">
          {labelText}
        </AppText>
      </View>
    </Card>
  )
}

export function EmptyState({
  icon = 'file-tray-outline',
  title,
  message,
  actionLabel,
  onAction,
}: {
  icon?: IoniconName
  title: string
  message: string
  actionLabel?: string
  onAction?: () => void
}) {
  const { theme } = useTheme()
  const c = theme.colors
  return (
    <Card variant="muted" shadow="none">
      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 16 }}>
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            backgroundColor: c.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={23} color={c.primary} />
        </View>
        <AppText variant="section" align="center">
          {title}
        </AppText>
        <AppText variant="small" color="secondary" align="center" style={{ maxWidth: 420 }}>
          {message}
        </AppText>
        {actionLabel && onAction ? (
          <View style={{ marginTop: 6 }}>
            <Button label={actionLabel} size="sm" onPress={onAction} />
          </View>
        ) : null}
      </View>
    </Card>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Banner tone="error" title="Could not load data" onRetry={onRetry}>
      {message}
    </Banner>
  )
}

export function SafetyNote({ children }: { children: ReactNode }) {
  const { theme } = useTheme()
  const c = theme.colors
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: c.primarySoft, borderRadius: theme.radius.md, padding: 12 }}>
      <Ionicons name="shield-checkmark-outline" size={16} color={c.primary} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <AppText variant="small" color="secondary">
          {children}
        </AppText>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
})
