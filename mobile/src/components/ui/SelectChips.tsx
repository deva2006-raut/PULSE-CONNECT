import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from './AppText'

export interface ChipOption {
  label: string
  value: string
  hint?: string
  tone?: 'default' | 'critical' | 'warning' | 'success'
}

interface SelectChipsProps {
  label?: string
  options: ChipOption[]
  value: string
  onChange: (value: string) => void
  helper?: string
  error?: string
  containerStyle?: StyleProp<ViewStyle>
  scroll?: boolean
}

export function SelectChips({ label, options, value, onChange, helper, error, containerStyle, scroll = false }: SelectChipsProps) {
  const { theme } = useTheme()
  const c = theme.colors

  return (
    <View style={[{ gap: 8 }, containerStyle]}>
      {label ? (
        <AppText variant="label" color="secondary">
          {label}
        </AppText>
      ) : null}
      <View style={[styles.row, scroll ? { flexWrap: 'nowrap' } : null]}>
        {options.map(option => {
          const selected = option.value === value
          const tone = option.tone ?? 'default'
          const accent = tone === 'critical' ? c.critical : tone === 'warning' ? c.warning : tone === 'success' ? c.success : c.primary
          const soft = tone === 'critical' ? c.criticalSoft : tone === 'warning' ? c.warningSoft : tone === 'success' ? c.successSoft : c.primarySoft
          const border = tone === 'critical' ? c.criticalBorder : tone === 'warning' ? c.warningBorder : tone === 'success' ? c.successBorder : c.primary
          return (
            <Pressable
              key={option.value}
              onPress={() => onChange(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.label}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: selected ? soft : c.surface,
                  borderColor: selected ? border : c.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              {selected ? <Ionicons name="checkmark-circle" size={14} color={accent} /> : null}
              <AppText variant="smallStrong" style={{ color: selected ? accent : c.textSecondary }}>
                {option.label}
              </AppText>
              {option.hint ? (
                <AppText variant="caption" color="muted">
                  · {option.hint}
                </AppText>
              ) : null}
            </Pressable>
          )
        })}
      </View>
      {error ? (
        <AppText variant="caption" color="critical">
          {error}
        </AppText>
      ) : helper ? (
        <AppText variant="caption" color="muted">
          {helper}
        </AppText>
      ) : null}
    </View>
  )
}

interface StepperProps {
  label?: string
  value: number
  min?: number
  max?: number
  suffix?: string
  onChange: (value: number) => void
}

export function Stepper({ label, value, min = 1, max = 10, suffix, onChange }: StepperProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const buttonStyle = (disabled: boolean) => ({
    width: 42,
    height: 42,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: disabled ? c.surfaceMuted : c.surface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    opacity: disabled ? 0.5 : 1,
  })
  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <AppText variant="label" color="secondary">
          {label}
        </AppText>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable
          onPress={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          accessibilityRole="button"
          accessibilityLabel="Decrease units"
          style={buttonStyle(value <= min)}
        >
          <Ionicons name="remove" size={20} color={c.text} />
        </Pressable>
        <View style={{ minWidth: 64, alignItems: 'center' }}>
          <AppText variant="title">{value}</AppText>
          {suffix ? (
            <AppText variant="caption" color="muted">
              {suffix}
            </AppText>
          ) : null}
        </View>
        <Pressable
          onPress={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          accessibilityRole="button"
          accessibilityLabel="Increase units"
          style={buttonStyle(value >= max)}
        >
          <Ionicons name="add" size={20} color={c.text} />
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
})
