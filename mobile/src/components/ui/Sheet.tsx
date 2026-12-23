import type { ReactNode } from 'react'
import { Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from './AppText'

interface SheetProps {
  visible: boolean
  onClose: () => void
  title?: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
  dismissLabel?: string
}

export function Sheet({ visible, onClose, title, subtitle, children, footer, dismissLabel = 'Close' }: SheetProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const isWide = width >= theme.breakpoints.wide

  return (
    <Modal visible={visible} transparent animationType={isWide ? 'fade' : 'slide'} onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.root, { justifyContent: isWide ? 'center' : 'flex-end', alignItems: 'center' }]}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }]}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={dismissLabel}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: c.surface,
              borderColor: c.border,
              width: isWide ? '100%' : '100%',
              maxWidth: isWide ? 520 : undefined,
              borderRadius: isWide ? theme.radius.xl : theme.radius.xl,
              borderBottomLeftRadius: isWide ? theme.radius.xl : 0,
              borderBottomRightRadius: isWide ? theme.radius.xl : 0,
              paddingBottom: Math.max(insets.bottom, 16),
              maxHeight: isWide ? '86%' : '90%',
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: title ? 6 : 8 }}>
            <View style={{ flex: 1, gap: 4 }}>
              {title ? (
                <AppText variant="title" accessibilityRole="header">
                  {title}
                </AppText>
              ) : null}
              {subtitle ? (
                <AppText variant="small" color="secondary">
                  {subtitle}
                </AppText>
              ) : null}
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={dismissLabel}
              hitSlop={10}
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: c.surfaceMuted,
              }}
            >
              <Ionicons name="close" size={19} color={c.textSecondary} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: 12, paddingBottom: 6 }}
            style={Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : undefined}
          >
            {children}
          </ScrollView>
          {footer ? <View style={{ marginTop: 12 }}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 12 },
  sheet: {
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 18,
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
})
