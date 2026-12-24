import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'
import NetInfo from '@react-native-community/netinfo'

export interface ApiState<T> {
  data: T | null
  loading: boolean
  refreshing: boolean
  error: unknown
  refresh: () => Promise<void>
  reload: () => void
  setData: (value: T | null) => void
}

/** Small data-loading hook with loading, error and pull-to-refresh state. */
export function useApi<T>(loader: () => Promise<T>, deps: DependencyList, enabled = true): ApiState<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [tick, setTick] = useState(0)
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  const hasData = useRef(false)

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }
    let stale = false
    if (!hasData.current) setLoading(true)
    setError(null)
    loaderRef.current()
      .then(result => {
        if (stale) return
        hasData.current = true
        setData(result)
        setError(null)
      })
      .catch(err => {
        if (!stale) setError(err)
      })
      .finally(() => {
        if (!stale) setLoading(false)
      })
    return () => {
      stale = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, tick])

  const refresh = useCallback(async () => {
    if (!enabled) return
    setRefreshing(true)
    try {
      const result = await loaderRef.current()
      hasData.current = true
      setData(result)
      setError(null)
    } catch (err) {
      setError(err)
    } finally {
      setRefreshing(false)
    }
  }, [enabled])

  const reload = useCallback(() => {
    if (!enabled) return
    setLoading(true)
    setTick(value => value + 1)
  }, [enabled])

  return { data, loading, refreshing, error, refresh, reload, setData }
}

export function useNetworkStatus(): boolean {
  const [connected, setConnected] = useState(true)
  useEffect(() => {
    let active = true
    NetInfo.fetch()
      .then(state => {
        if (active) setConnected(state.isConnected !== false)
      })
      .catch(() => undefined)
    const unsubscribe = NetInfo.addEventListener(state => {
      setConnected(state.isConnected !== false)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  return connected
}

export class OfflineError extends Error {
  constructor() {
    super('You appear to be offline. Reconnect and try again. No action was sent to the server.')
    this.name = 'OfflineError'
  }
}

export async function onlineOnly<T>(action: () => Promise<T>): Promise<T> {
  const state = await NetInfo.fetch().catch(() => null)
  if (state && state.isConnected === false) {
    throw new OfflineError()
  }
  return action()
}
