import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { darkTheme, lightTheme, type AppTheme } from './tokens'

export type ThemeMode = 'light' | 'dark' | 'system'

interface ThemeContextValue {
  theme: AppTheme
  mode: ThemeMode
  resolvedMode: 'light' | 'dark'
  setMode: (mode: ThemeMode) => void
  toggleTheme: () => void
}

const THEME_STORAGE_KEY = 'pulse_connect_theme_mode'
const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme()
  const [mode, setModeState] = useState<ThemeMode>('system')

  useEffect(() => {
    let active = true
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then(value => {
        if (active && (value === 'light' || value === 'dark' || value === 'system')) setModeState(value)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next)
    AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch(() => undefined)
  }, [])

  const resolvedMode: 'light' | 'dark' = mode === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : mode
  const theme = resolvedMode === 'dark' ? darkTheme : lightTheme

  const toggleTheme = useCallback(() => {
    setMode(resolvedMode === 'dark' ? 'light' : 'dark')
  }, [resolvedMode, setMode])

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, mode, resolvedMode, setMode, toggleTheme }),
    [theme, mode, resolvedMode, setMode, toggleTheme],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used inside ThemeProvider.')
  return value
}
