import { useEffect, useRef, useState } from 'react'
import type { MemorySnapshot } from '../../../shared/memory'
import type { ChatResult } from '../../../shared/chat'

export function useMemories(): {
  snapshot: MemorySnapshot | null
  pending: boolean
  error: string
  enable: (enabled: boolean) => Promise<boolean>
  clear: () => Promise<boolean>
} {
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const working = useRef(false)
  const sequence = useRef(0)
  useEffect(() => {
    let active = true
    const refresh = (): void => {
      const ticket = ++sequence.current
      void window.api
        .memoryStatus()
        .then((result) => {
          if (!active || ticket !== sequence.current) return
          if (result.ok) {
            setSnapshot(result.value)
            setError('')
          } else {
            setSnapshot(null)
            setError(result.error.message)
          }
        })
        .catch(() => {
          if (active && ticket === sequence.current)
            setError('长期记忆读取失败，聊天仍可继续；可在隐私与数据中清理本机记忆。')
        })
    }
    const unsubscribe = window.api.onMemoriesChanged(refresh)
    refresh()
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  const change = async (action: () => Promise<ChatResult<MemorySnapshot>>): Promise<boolean> => {
    if (working.current) return false
    working.current = true
    setPending(true)
    setError('')
    try {
      const result = await action()
      if (!result.ok) {
        setError(result.error.message)
        return false
      }
      ++sequence.current
      setSnapshot(result.value)
      return true
    } catch {
      setError('记忆操作失败，未确认保存。请重新加载后核对。')
      return false
    } finally {
      working.current = false
      setPending(false)
    }
  }
  return {
    snapshot,
    pending,
    error,
    enable: (value) => change(() => window.api.enableMemory(value)),
    clear: () => change(() => window.api.clearMemories())
  }
}
