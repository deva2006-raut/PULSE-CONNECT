import { Platform, Text, type TextProps, type TextStyle } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { fonts } from '../../theme/fonts'

export type TextVariant =
  | 'hero'
  | 'display'
  | 'title'
  | 'section'
  | 'body'
  | 'bodyStrong'
  | 'small'
  | 'smallStrong'
  | 'caption'
  | 'eyebrow'
  | 'label'
  | 'mono'

export type TextColor =
  | 'text'
  | 'secondary'
  | 'muted'
  | 'inverse'
  | 'primary'
  | 'primaryOn'
  | 'navy'
  | 'onNavy'
  | 'critical'
  | 'warning'
  | 'success'
  | 'info'
  | 'white'

interface AppTextProps extends TextProps {
  variant?: TextVariant
  color?: TextColor
  align?: TextStyle['textAlign']
}

export function AppText({ variant = 'body', color = 'text', align, style, children, ...rest }: AppTextProps) {
  const { theme } = useTheme()
  const c = theme.colors

  const colorMap: Record<TextColor, string> = {
    text: c.text,
    secondary: c.textSecondary,
    muted: c.textMuted,
    inverse: c.textInverse,
    primary: c.primary,
    primaryOn: c.onPrimary,
    navy: c.navy,
    onNavy: c.onNavy,
    critical: c.critical,
    warning: c.warning,
    success: c.success,
    info: c.info,
    white: '#FFFFFF',
  }

  const variants: Record<TextVariant, TextStyle> = {
    hero: { fontFamily: fonts.displayExtra, fontSize: 32, lineHeight: 38, letterSpacing: -0.9 },
    display: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, letterSpacing: -0.5 },
    title: { fontFamily: fonts.display, fontSize: 21, lineHeight: 27, letterSpacing: -0.3 },
    section: { fontFamily: fonts.displaySemi, fontSize: 16, lineHeight: 24, letterSpacing: -0.2 },
    body: { fontFamily: fonts.body, fontSize: 14, lineHeight: 21 },
    bodyStrong: { fontFamily: fonts.bodySemi, fontSize: 14, lineHeight: 21 },
    small: { fontFamily: fonts.body, fontSize: 12, lineHeight: 18 },
    smallStrong: { fontFamily: fonts.bodySemi, fontSize: 12, lineHeight: 18 },
    caption: { fontFamily: fonts.body, fontSize: 11, lineHeight: 16 },
    eyebrow: { fontFamily: fonts.bodyBold, fontSize: 10, lineHeight: 15, letterSpacing: 1.1, textTransform: 'uppercase' },
    label: { fontFamily: fonts.bodySemi, fontSize: 12, lineHeight: 16 },
    mono: {
      fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
      fontSize: 12,
      lineHeight: 18,
    },
  }

  return (
    <Text
      {...rest}
      style={[variants[variant], { color: colorMap[color] }, align ? { textAlign: align } : null, style]}
    >
      {children}
    </Text>
  )
}
