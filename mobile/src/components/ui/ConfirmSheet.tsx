import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { AppText } from './AppText'
import { Button } from './Button'
import { Field } from './Field'
import { Sheet } from './Sheet'

interface ConfirmSheetProps {
  visible: boolean
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'primary' | 'danger'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
  children?: ReactNode
}

export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmSheetProps) {
  return (
    <Sheet
      visible={visible}
      onClose={loading ? () => undefined : onCancel}
      title={title}
      subtitle={message}
      footer={
        <View style={styles.actions}>
          <Button label={cancelLabel} variant="secondary" onPress={onCancel} disabled={loading} style={{ flex: 1 }} />
          <Button
            label={confirmLabel}
            variant={tone === 'danger' ? 'danger' : 'primary'}
            onPress={onConfirm}
            loading={loading}
            style={{ flex: 1 }}
          />
        </View>
      }
    >
      {children}
    </Sheet>
  )
}

interface PromptSheetProps {
  visible: boolean
  title: string
  message?: string
  label: string
  placeholder?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'primary' | 'danger'
  loading?: boolean
  required?: boolean
  initialValue?: string
  suggestions?: string[]
  helper?: string
  onConfirm: (value: string) => void
  onCancel: () => void
}

export function PromptSheet({
  visible,
  title,
  message,
  label,
  placeholder,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  required = true,
  initialValue = '',
  suggestions = [],
  helper,
  onConfirm,
  onCancel,
}: PromptSheetProps) {
  const { theme } = useTheme()
  const c = theme.colors
  const [value, setValue] = useState(initialValue)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (visible) {
      setValue(initialValue)
      setTouched(false)
    }
  }, [visible, initialValue])

  const invalid = required && value.trim().length < 2
  const error = touched && invalid ? 'Enter at least 2 characters.' : undefined

  return (
    <Sheet
      visible={visible}
      onClose={loading ? () => undefined : onCancel}
      title={title}
      subtitle={message}
      footer={
        <View style={styles.actions}>
          <Button label={cancelLabel} variant="secondary" onPress={onCancel} disabled={loading} style={{ flex: 1 }} />
          <Button
            label={confirmLabel}
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            onPress={() => {
              setTouched(true)
              if (invalid) return
              onConfirm(value.trim())
            }}
            style={{ flex: 1 }}
          />
        </View>
      }
    >
      {suggestions.length > 0 ? (
        <View style={{ gap: 8 }}>
          <AppText variant="caption" color="muted">
            Quick reasons
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {suggestions.map(suggestion => (
              <Pressable
                key={suggestion}
                onPress={() => {
                  setValue(suggestion)
                  setTouched(true)
                }}
                accessibilityRole="button"
                style={{
                  borderWidth: 1,
                  borderColor: value === suggestion ? c.primary : c.border,
                  backgroundColor: value === suggestion ? c.primarySoft : c.surfaceMuted,
                  borderRadius: 999,
                  paddingHorizontal: 11,
                  paddingVertical: 7,
                }}
              >
                <AppText variant="small" color={value === suggestion ? 'primary' : 'secondary'}>
                  {suggestion}
                </AppText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      <Field
        label={label}
        value={value}
        onChangeText={setValue}
        onBlur={() => setTouched(true)}
        placeholder={placeholder}
        error={error}
        helper={helper}
        multiline
        maxLength={300}
        autoFocus={false}
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: 10, paddingTop: 4 },
})
