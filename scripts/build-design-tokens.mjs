// Generates web CSS variables and the mobile theme from design/tokens.json.
// Run: npm run design:tokens  (from the repository root)
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tokens = JSON.parse(await readFile(resolve(root, 'design/tokens.json'), 'utf8'))

const kebab = value => value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()

const lines = [
  `/* Generated from design/tokens.json by scripts/build-design-tokens.mjs. Do not edit by hand. */`,
  `/* ${tokens.meta.name} v${tokens.meta.version} */`,
  ':root {',
]
for (const [family, shades] of Object.entries(tokens.color)) {
  for (const [shade, value] of Object.entries(shades)) {
    lines.push(`  --pc-${family}-${shade}: ${value};`)
  }
}
for (const [key, value] of Object.entries(tokens.semantic.light)) {
  lines.push(`  --pc-${kebab(key)}: ${value};`)
}
for (const [family, familyValue] of Object.entries(tokens.typography.families)) {
  lines.push(`  --pc-font-${family}: ${familyValue};`)
}
for (const [key, value] of Object.entries(tokens.typography.sizes)) {
  lines.push(`  --pc-text-${key}: ${value}px;`)
  lines.push(`  --pc-leading-${key}: ${tokens.typography.lineHeights[key]}px;`)
}
for (const [key, value] of Object.entries(tokens.typography.weights)) {
  lines.push(`  --pc-weight-${key}: ${value};`)
}
for (const [key, value] of Object.entries(tokens.typography.letterSpacing)) {
  lines.push(`  --pc-tracking-${key}: ${value}px;`)
}
for (const [key, value] of Object.entries(tokens.spacing)) {
  lines.push(`  --pc-space-${key}: ${value}px;`)
}
for (const [key, value] of Object.entries(tokens.radius)) {
  lines.push(`  --pc-radius-${key}: ${value}px;`)
}
for (const [key, value] of Object.entries(tokens.shadows)) {
  lines.push(`  --pc-shadow-${key}: ${value.web};`)
}
for (const [key, value] of Object.entries(tokens.motion)) {
  lines.push(`  --pc-motion-${key}: ${typeof value === 'number' ? `${value}ms` : value};`)
}
for (const [key, value] of Object.entries(tokens.breakpoints)) {
  lines.push(`  --pc-bp-${key}: ${value}px;`)
}
for (const [key, value] of Object.entries(tokens.layout)) {
  lines.push(`  --pc-layout-${kebab(key)}: ${value}px;`)
}
lines.push('}', '', '.dark-mode, .landing-dark, [data-theme="dark"] {')
for (const [key, value] of Object.entries(tokens.semantic.dark)) {
  lines.push(`  --pc-${kebab(key)}: ${value};`)
}
lines.push('}', '')

const cssPath = resolve(root, 'src/design/tokens.css')
await mkdir(dirname(cssPath), { recursive: true })
await writeFile(cssPath, lines.join('\n'), 'utf8')

const ts = `// Generated from design/tokens.json by scripts/build-design-tokens.mjs. Do not edit by hand.
// ${tokens.meta.name} v${tokens.meta.version}

export const tokens = ${JSON.stringify(tokens, null, 2)} as const

export type ThemeColors = typeof tokens.semantic.light
export type Palette = typeof tokens.color
export type AppTheme = {
  mode: 'light' | 'dark'
  colors: { [K in keyof ThemeColors]: string }
  palette: Palette
  typography: typeof tokens.typography
  spacing: typeof tokens.spacing
  radius: typeof tokens.radius
  shadows: typeof tokens.shadows
  motion: typeof tokens.motion
  breakpoints: typeof tokens.breakpoints
  layout: typeof tokens.layout
}

export const lightTheme: AppTheme = {
  mode: 'light',
  colors: tokens.semantic.light,
  palette: tokens.color,
  typography: tokens.typography,
  spacing: tokens.spacing,
  radius: tokens.radius,
  shadows: tokens.shadows,
  motion: tokens.motion,
  breakpoints: tokens.breakpoints,
  layout: tokens.layout,
}

export const darkTheme: AppTheme = {
  mode: 'dark',
  colors: tokens.semantic.dark,
  palette: tokens.color,
  typography: tokens.typography,
  spacing: tokens.spacing,
  radius: tokens.radius,
  shadows: tokens.shadows,
  motion: tokens.motion,
  breakpoints: tokens.breakpoints,
  layout: tokens.layout,
}
`
const tsPath = resolve(root, 'mobile/src/theme/tokens.ts')
await mkdir(dirname(tsPath), { recursive: true })
await writeFile(tsPath, ts, 'utf8')

console.log(`Design tokens generated: ${cssPath} and ${tsPath}`)
