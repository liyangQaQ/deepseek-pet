import { useEffect, useState } from 'react'
import type { ShortcutConfig, ShortcutStatus } from '../../../shared/shortcuts'

export function useShortcuts(): {
  status: ShortcutStatus | null
  pending: boolean
  error: string
  save: (config: ShortcutConfig) => Promise<void>
} {
  const [status, setStatus] = useState<ShortcutStatus | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let received = false
    const unsubscribe = window.api.onShortcutsChanged((value) => {
      received = true
      if (active) setStatus(value)
    })
    void window.api
      .getShortcuts()
      .then((value) => {
        if (active && !received) setStatus(value)
      })
      .catch(() => {
        if (active) setError('快捷键状态读取失败，请重新打开设置。')
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  const run = async (action: () => Promise<ShortcutStatus>): Promise<void> => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      setStatus(await action())
    } catch {
      setError('快捷键操作失败，未确认保存，请重试。')
    } finally {
      setPending(false)
    }
  }
  return {
    status,
    pending,
    error,
    save: (config) => run(() => window.api.configureShortcuts(config))
  }
}
