import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ChatWindowAction, ChatWindowState } from '../../../shared/window'

export function WindowTitlebar({ children }: { children: ReactNode }): React.JSX.Element {
  const dragging = useRef(false)
  const [state, setState] = useState<ChatWindowState>({ maximized: false, fullscreen: false })
  const [error, setError] = useState('')
  const stop = useCallback((): void => {
    if (!dragging.current) return
    dragging.current = false
    void window.api.endChatDrag().catch(() => {})
  }, [])
  const control = useCallback(
    async (action: ChatWindowAction): Promise<void> => {
      stop()
      try {
        setState(await window.api.controlChatWindow(action))
        setError('')
      } catch {
        setError('窗口操作失败，请重试。')
      }
    },
    [stop]
  )
  useEffect(() => {
    const refresh = (): void => {
      void window.api
        .controlChatWindow('status')
        .then(setState)
        .catch(() => {})
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'F11') {
        event.preventDefault()
        event.stopImmediatePropagation()
        void control('fullscreen')
      }
      if (event.key === 'Escape' && state.fullscreen) {
        event.preventDefault()
        event.stopImmediatePropagation()
        void control('exit-fullscreen')
      }
    }
    refresh()
    const unsubscribe = window.api.onChatWindowState(setState)
    window.addEventListener('resize', refresh)
    window.addEventListener('keydown', key, true)
    const release = (): void => {
      if (!dragging.current) return
      dragging.current = false
      void window.api.endChatDrag().catch(() => {})
    }
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('blur', release)
      window.removeEventListener('resize', refresh)
      unsubscribe()
      window.removeEventListener('keydown', key, true)
      release()
    }
  }, [state.fullscreen, control])
  return (
    <header
      className="chat-titlebar"
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest('button')) void control('maximize')
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as HTMLElement).closest('button, input, a, select'))
          return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        dragging.current = true
        void window.api.beginChatDrag().catch(stop)
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
    >
      {children}
      <div className="window-controls">
        <button
          type="button"
          aria-label={state.fullscreen ? '退出全屏' : '全屏'}
          title="全屏（F11）"
          onClick={() => void control('fullscreen')}
        >
          ⛶
        </button>
        <button
          type="button"
          aria-label="最小化"
          title="最小化"
          onClick={() => void control('minimize')}
        >
          −
        </button>
        <button
          type="button"
          aria-label={state.maximized ? '还原窗口' : '最大化'}
          title={state.maximized ? '还原窗口' : '最大化'}
          onClick={() => void control('maximize')}
        >
          {state.maximized ? '❐' : '□'}
        </button>
      </div>
      {error && (
        <small className="window-control-error" role="alert">
          {error}
        </small>
      )}
    </header>
  )
}
