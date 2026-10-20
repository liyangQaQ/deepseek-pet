import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_SETTINGS } from '../../../shared/pet'
import type { PetSettings } from '../../../shared/pet'

export function usePetSettings(): {
  settings: PetSettings
  loading: boolean
  pending: boolean
  error: string
  update: (patch: Partial<PetSettings>) => Promise<void>
  flush: () => Promise<boolean>
  retry: () => Promise<boolean>
} {
  const [settings, setSettings] = useState<PetSettings>({ ...DEFAULT_SETTINGS })
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const confirmed = useRef<PetSettings>({ ...DEFAULT_SETTINGS })
  const queued = useRef<Partial<PetSettings>>({})
  const sending = useRef<Partial<PetSettings>>({})
  const inFlight = useRef<Promise<boolean> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const publish = useCallback((): void => {
    if (mounted.current) {
      setSettings({ ...confirmed.current, ...sending.current, ...queued.current })
    }
  }, [])

  const flush = useCallback((): Promise<boolean> => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (inFlight.current) return inFlight.current
    if (!Object.keys(queued.current).length) return Promise.resolve(true)
    if (mounted.current) {
      setPending(true)
      setError('')
    }
    // The same promise drains all newer intents. A final failure is retained for
    // explicit retry, not silently discarded or retried forever.
    const run = async (): Promise<boolean> => {
      while (Object.keys(queued.current).length) {
        const patch = queued.current
        queued.current = {}
        sending.current = patch
        try {
          confirmed.current = await window.api.updateSettings(patch)
          sending.current = {}
          publish()
        } catch {
          const hasNewerIntent = Object.keys(queued.current).length > 0
          queued.current = { ...patch, ...queued.current }
          sending.current = {}
          publish()
          if (hasNewerIntent) continue
          if (mounted.current) setError('设置未保存，请检查磁盘权限后重试。')
          return false
        }
      }
      return true
    }
    inFlight.current = run().finally(() => {
      inFlight.current = null
      if (mounted.current) setPending(false)
    })
    return inFlight.current
  }, [publish])

  const update = useCallback(
    async (patch: Partial<PetSettings>): Promise<void> => {
      if (!Object.keys(patch).length) return
      queued.current = { ...queued.current, ...patch }
      publish()
      if (mounted.current) {
        setPending(true)
        setError('')
      }
      // At most one timer and one IPC request. Do not reset the timer on every
      // input event: sustained dragging still saves about every 120ms, with a tail.
      if (!inFlight.current && timer.current === null) {
        timer.current = setTimeout(() => {
          timer.current = null
          void flush()
        }, 120)
      }
    },
    [flush, publish]
  )

  useEffect(() => {
    mounted.current = true
    let active = true
    let broadcastReceived = false
    const unsubscribe = window.api.onSettingsChanged((saved) => {
      broadcastReceived = true
      confirmed.current = saved
      publish()
    })
    void window.api
      .getSettings()
      .then((saved) => {
        // A delayed initial snapshot must not overwrite a later broadcast.
        if (active && !broadcastReceived) {
          confirmed.current = saved
          publish()
        }
      })
      .catch(() => {
        if (active) setError('无法读取设置，请重启后重试。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    const flushWhenHidden = (): void => {
      if (document.visibilityState === 'hidden') void flush()
    }
    const flushOnLeave = (): void => {
      void flush()
    }
    document.addEventListener('visibilitychange', flushWhenHidden)
    window.addEventListener('pagehide', flushOnLeave)
    window.addEventListener('beforeunload', flushOnLeave)
    return () => {
      active = false
      mounted.current = false
      unsubscribe()
      document.removeEventListener('visibilitychange', flushWhenHidden)
      window.removeEventListener('pagehide', flushOnLeave)
      window.removeEventListener('beforeunload', flushOnLeave)
      // Do not cancel the last intent when the settings UI unmounts. Actual
      // renderer destruction is best-effort; callers should await flush on close.
      void flush()
    }
  }, [flush, publish])

  return { settings, loading, pending, error, update, flush, retry: flush }
}
