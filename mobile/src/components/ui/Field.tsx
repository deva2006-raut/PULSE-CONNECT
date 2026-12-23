import { useState, type ComponentProps, type ReactNode } from 'react'
import {
  Platform,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../theme/ThemeProvider'
import { fonts } from '../../theme/fonts'
import { AppText } from './AppText'

interface FieldProps extends Omit<TextInputProps, 'style'> {
  label?: string
  error?: string
  helper?: string
  icon?: ComponentProps<typeof Ionicons>['name']
  right?: ReactNode
  containerStyle?: StyleProp<ViewStyle>
  optional?: boolean
}

export function Field({
  label,
  error,
  helper,
  icon,
  right,
  containerStyle,
  optional,
  ...inputProps
}: FieldProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const [focused, setFocused] = useState(false)

  return (
    <View style={[{ gap: 6 }, containerStyle]}>
      {label ? (
        <AppText variant="label" color="secondary">
          {label}
          {optional ? <AppText variant="caption" color="muted"> · optional</AppText> : null}
        </AppText>
      ) : null}
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: c.surface,
            borderColor: error ? c.critical : focused ? c.primary : c.borderStrong,
            borderRadius: theme.radius.md,
            opacity: inputProps.editable === false ? 0.65 : 1,
          },
          focused ? { shadowColor: c.primary, shadowOpacity: 0.16, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } } : null,
        ]}
      >
        {icon ? <Ionicons name={icon} size={17} color={error ? c.critical : focused ? c.primary : c.textMuted} /> : null}
        <TextInput
          {...inputProps}
          accessibilityLabel={inputProps.accessibilityLabel ?? label}
          onFocus={event => {
            setFocused(true)
            inputProps.onFocus?.(event)
          }}
          onBlur={event => {
            setFocused(false)
            inputProps.onBlur?.(event)
          }}
          placeholderTextColor={c.textMuted}
          selectionColor={c.primary}
          style={[
            styles.input,
            {
              color: c.text,
              fontFamily: fonts.body,
              fontSize: 14,
              minHeight: inputProps.multiline ? 96 : 22,
              textAlignVertical: inputProps.multiline ? 'top' : 'center',
            },
            Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null,
          ]}
        />
        {right}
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

const styles = StyleSheet.create({
  inputWrap: {
    minHeight: 46,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  input: {
    flex: 1,
    paddingVertical: 10,
  },
})
