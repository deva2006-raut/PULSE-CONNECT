import { useEffect, useRef } from 'react'
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Redirect, Slot, usePathname, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAuth } from '../../auth/AuthContext'
import { getWorkspaceTabs, isTabActive, WORKSPACE_META, type TabDefinition } from '../../navigation/tabs'
import { useNetworkStatus } from '../../hooks/useApi'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from '../../components/ui/AppText'
import { Banner, LivePill } from '../../components/ui/States'
import { IconButton } from '../../components/ui/Screen'
import { initials } from '../../utils/format'
import { RealtimeProvider, realtimeLabel, useRealtime } from '../../realtime/RealtimeContext'

function AppLayoutInner() {
  const { user, loading, workspace, workspaces, setWorkspace } = useAuth()
  const realtime = useRealtime()
  const { theme, resolvedMode, toggleTheme } = useTheme()
  const router = useRouter()
  const pathname = usePathname()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const connected = useNetworkStatus()
  const isWide = width >= theme.breakpoints.wide
  const c = theme.colors
  const fade = useRef(new Animated.Value(1)).current

  useEffect(() => {
    fade.setValue(0)
    Animated.timing(fade, {
      toValue: 1,
      duration: theme.motion.base,
      useNativeDriver: Platform.OS !== 'web',
    }).start()
  }, [pathname, fade, theme.motion.base])

  useEffect(() => {
    if (user && !workspace && workspaces.length > 0) setWorkspace(workspaces[0])
  }, [user, workspace, workspaces, setWorkspace])

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <ActivityIndicator color={c.primary} />
        <AppText variant="small" color="secondary">
          Checking your session...
        </AppText>
      </View>
    )
  }
  if (!user) return <Redirect href="/login" />

  if (!workspace) {
    return (
      <View style={{ flex: 1, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
        <AppText variant="title">No workspace available</AppText>
        <AppText variant="small" color="secondary" align="center">
          This account has no role that can use the mobile workspace yet. Ask a Super Admin to assign a role.
        </AppText>
      </View>
    )
  }

  const tabs = getWorkspaceTabs(workspace)
  const meta = WORKSPACE_META[workspace]
  const activeTab = tabs.find(tab => isTabActive(pathname, tab.href))
  const screenTitle = activeTab?.label ?? (pathname.includes('/request/') ? 'Request details' : pathname.includes('/notifications') ? 'Notifications' : pathname.includes('/assistant') ? 'PULSE AI' : 'PULSE CONNECT')
  const userInitials = initials(user.fullName)

  const go = (tab: TabDefinition) => {
    if (tab.href === pathname) return
    router.replace(tab.href as never)
  }

  const brand = (
    <Pressable
      onPress={() => router.replace('/app' as never)}
      accessibilityRole="button"
      accessibilityLabel="PULSE CONNECT home"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="pulse" size={18} color={c.onPrimary} />
      </View>
      <AppText variant="section" style={{ fontFamily: 'Manrope_800ExtraBold', fontSize: 17 }}>
        pulse<span style={{ color: c.primary }}>connect</span>
      </AppText>
    </Pressable>
  )

  const avatar = (
    <Pressable
      onPress={() => router.replace('/app/account' as never)}
      accessibilityRole="button"
      accessibilityLabel={`Account: ${user.fullName}`}
      style={{
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: c.primarySoft,
        borderWidth: 1,
        borderColor: c.border,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <AppText variant="caption" color="primary" style={{ fontFamily: 'DMSans_700Bold' }}>
        {userInitials}
      </AppText>
    </Pressable>
  )

  const liveLabel = realtimeLabel(realtime.status, realtime.stale)
  const bell = (
    <Pressable
      onPress={() => router.push('/app/notifications' as never)}
      accessibilityRole="button"
      accessibilityLabel={realtime.unreadCount > 0 ? `Notifications, ${realtime.unreadCount} unread` : 'Notifications'}
      hitSlop={6}
      style={{
        width: 38,
        height: 38,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: c.surfaceMuted,
        borderWidth: 1,
        borderColor: c.border,
      }}
    >
      <Ionicons name="notifications-outline" size={18} color={c.textSecondary} />
      {realtime.unreadCount > 0 ? (
        <View
          style={{
            position: 'absolute',
            top: 3,
            right: 2,
            minWidth: 15,
            height: 15,
            paddingHorizontal: 3,
            borderRadius: 8,
            backgroundColor: c.critical,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AppText variant="caption" style={{ color: '#FFFFFF', fontSize: 9, lineHeight: 12, fontFamily: 'DMSans_700Bold' }}>
            {realtime.unreadCount > 9 ? '9+' : String(realtime.unreadCount)}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  )
  const liveNotice =
    realtime.stale && connected ? (
      <Banner
        tone="warning"
        title={
          realtime.status === 'paused'
            ? 'Live updates paused'
            : realtime.status === 'unavailable'
              ? 'Live updates unavailable'
              : 'Reconnecting live updates'
        }
        onRetry={() => void realtime.refreshNotifications()}
      >
        {realtime.status === 'unavailable'
          ? 'The realtime service is not available. Showing last loaded data, which may be out of date.'
          : 'Showing last loaded data, which may be out of date. The app reconnects automatically when the connection returns.'}
      </Banner>
    ) : null

  if (isWide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: c.background }}>
        <View
          style={{
            width: theme.layout.sidebarWidth,
            backgroundColor: c.surface,
            borderRightWidth: 1,
            borderRightColor: c.border,
            paddingTop: insets.top + 22,
            paddingBottom: insets.bottom + 16,
            paddingHorizontal: 14,
          }}
        >
          <View style={{ paddingHorizontal: 8, marginBottom: 22 }}>{brand}</View>
          <View style={{ paddingHorizontal: 10, marginBottom: 14 }}>
            <AppText variant="eyebrow" color="muted">
              Workspace
            </AppText>
            <AppText variant="smallStrong" style={{ marginTop: 3 }}>
              {meta.label}
            </AppText>
          </View>
          <View style={{ gap: 4 }}>
            {tabs.map(tab => {
              const active = activeTab?.href === tab.href
              return (
                <Pressable
                  key={tab.href}
                  onPress={() => go(tab)}
                  accessibilityRole="link"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 11,
                    paddingVertical: 10,
                    paddingHorizontal: 11,
                    borderRadius: theme.radius.md,
                    backgroundColor: active ? c.primarySoft : pressed ? c.surfaceMuted : 'transparent',
                  })}
                >
                  <Ionicons
                    name={active ? tab.iconActive : tab.icon}
                    size={18}
                    color={active ? c.primary : tab.primary ? c.critical : c.textSecondary}
                  />
                  <AppText variant={active ? 'bodyStrong' : 'body'} color={active ? 'primary' : 'secondary'} style={{ flex: 1 }}>
                    {tab.label === 'Requests' && workspace === 'donor' ? 'Emergency requests' : tab.label}
                  </AppText>
                  {active ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.primary }} /> : null}
                </Pressable>
              )
            })}
          </View>
          <View style={{ flex: 1 }} />
          <View style={{ backgroundColor: c.primarySoft, borderRadius: theme.radius.lg, padding: 12, gap: 5, marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="shield-checkmark-outline" size={15} color={c.primary} />
              <AppText variant="smallStrong" color="primary">
                Coordination only
              </AppText>
            </View>
            <AppText variant="caption" color="secondary" style={{ lineHeight: 16 }}>
              Qualified hospital and blood-bank staff confirm compatibility, eligibility and every transfusion decision.
            </AppText>
          </View>
          <Pressable
            onPress={() => router.replace('/app/account' as never)}
            accessibilityRole="button"
            accessibilityLabel="Open account"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: theme.radius.md }}
          >
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <AppText variant="caption" color="primary" style={{ fontFamily: 'DMSans_700Bold' }}>
                {userInitials}
              </AppText>
            </View>
            <View style={{ flex: 1 }}>
              <AppText variant="smallStrong" numberOfLines={1}>
                {user.fullName}
              </AppText>
              <AppText variant="caption" color="muted" numberOfLines={1}>
                {meta.shortLabel}
              </AppText>
            </View>
            <Ionicons name="ellipsis-horizontal" size={16} color={c.textMuted} />
          </Pressable>
        </View>

        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              height: theme.layout.headerHeight,
              backgroundColor: c.surface,
              borderBottomWidth: 1,
              borderBottomColor: c.border,
              paddingHorizontal: 28,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <AppText variant="smallStrong" color="secondary">
              {screenTitle}
            </AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <LivePill labelText={liveLabel} />
              {bell}
              <IconButton
                icon={resolvedMode === 'dark' ? 'sunny-outline' : 'moon-outline'}
                label={resolvedMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                onPress={toggleTheme}
              />
              {avatar}
            </View>
          </View>
          {!connected ? (
            <View style={{ paddingHorizontal: 28, paddingTop: 12 }}>
              <Banner tone="offline" title="You are offline">
                Connect to the internet to load live records and send actions. Nothing is shown as available while offline.
              </Banner>
            </View>
          ) : null}
          {liveNotice ? <View style={{ paddingHorizontal: 28, paddingTop: 10 }}>{liveNotice}</View> : null}
          <Animated.View style={{ flex: 1, opacity: fade }}>
            <Slot />
          </Animated.View>
        </View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <View style={{ paddingTop: insets.top, backgroundColor: c.surface, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <View style={{ height: 54, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          {brand}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            {width >= 390 ? <LivePill labelText={liveLabel} /> : null}
            {bell}
            <IconButton
              icon={resolvedMode === 'dark' ? 'sunny-outline' : 'moon-outline'}
              label={resolvedMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onPress={toggleTheme}
            />
            {avatar}
          </View>
        </View>
      </View>
      {!connected ? (
        <View style={{ paddingHorizontal: 14, paddingTop: 10 }}>
          <Banner tone="offline" title="You are offline">
            Connect to the internet to load live records and send actions.
          </Banner>
        </View>
      ) : null}
      {liveNotice ? <View style={{ paddingHorizontal: 14, paddingTop: 10 }}>{liveNotice}</View> : null}
      <Animated.View style={{ flex: 1, opacity: fade }}>
        <Slot />
      </Animated.View>
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingBottom: insets.bottom + 6,
          paddingTop: 7,
          paddingHorizontal: 6,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
          flexDirection: 'row',
          alignItems: 'flex-end',
          ...theme.shadows.md.mobile,
        }}
      >
        {tabs.map(tab => {
          const active = activeTab?.href === tab.href
          if (tab.primary) {
            return (
              <Pressable
                key={tab.href}
                onPress={() => go(tab)}
                accessibilityRole="link"
                accessibilityLabel="PULSE SOS emergency request"
                accessibilityState={{ selected: active }}
                style={{ flex: 1, alignItems: 'center', gap: 3 }}
              >
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 24,
                    backgroundColor: c.critical,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginTop: -19,
                    borderWidth: 3,
                    borderColor: c.surface,
                    ...theme.shadows.md.mobile,
                  }}
                >
                  <Ionicons name={tab.iconActive} size={22} color="#FFFFFF" />
                </View>
                <AppText variant="caption" style={{ color: c.critical, fontFamily: 'DMSans_700Bold' }}>
                  {tab.label}
                </AppText>
              </Pressable>
            )
          }
          return (
            <Pressable
              key={tab.href}
              onPress={() => go(tab)}
              accessibilityRole="link"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: active }}
              style={{ flex: 1, alignItems: 'center', gap: 3, paddingVertical: 3 }}
            >
              <Ionicons name={active ? tab.iconActive : tab.icon} size={21} color={active ? c.primary : c.textMuted} />
              <AppText variant="caption" numberOfLines={1} style={{ color: active ? c.primary : c.textMuted, fontFamily: active ? 'DMSans_600SemiBold' : 'DMSans_400Regular' }}>
                {tab.label}
              </AppText>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

export default function AppLayout() {
  return (
    <RealtimeProvider>
      <AppLayoutInner />
    </RealtimeProvider>
  )
}

export const shellStyles = StyleSheet.create({})
