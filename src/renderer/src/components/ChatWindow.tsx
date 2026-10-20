import { useCallback, useEffect, useRef, useState } from 'react'
import { ChatPanel } from './ChatPanel'
import { SettingsPanel } from './SettingsPanel'
import { useChat } from '../hooks/useChat'
import { useSpeech } from '../hooks/useSpeech'
import { usePetState } from '../hooks/usePetState'
import { usePetSettings } from '../hooks/usePetSettings'
import { useMemories } from '../hooks/useMemories'

export function ChatWindow(): React.JSX.Element {
  const lastActivity = useRef(-Infinity)
  const interact = (): void => {
    if (performance.now() - lastActivity.current < 300) return
    lastActivity.current = performance.now()
    void window.api.reportPetInteraction().catch(() => {})
  }
  const { setState } = usePetState()
  const chat = useChat(setState)
  const memories = useMemories()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const deleteSession = async (id: string): Promise<boolean> => {
    if (!(await chat.deleteSession(id))) return false
    setDrafts((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => key !== id))
    )
    return true
  }
  const input = drafts[chat.activeSessionId] ?? ''
  const setInput = (value: string): void => {
    setDrafts((current) => ({ ...current, [chat.activeSessionId]: value }))
  }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [searchEnabled, setSearchEnabled] = useState(false)
  useEffect(
    () =>
      window.api.onChatPanelCommand((command) => {
        if (command === 'toggle-voice') setSettingsOpen(false)
      }),
    []
  )
  const [windowError, setWindowError] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    void window.api
      .controlChatWindow('status')
      .then((state) => setFullscreen(state.fullscreen))
      .catch(() => {})
    return window.api.onChatWindowState((state) => setFullscreen(state.fullscreen))
  }, [])
  const appendTranscript = useCallback(
    (text: string) => {
      setDrafts((current) => {
        const input = current[chat.activeSessionId] ?? ''
        return { ...current, [chat.activeSessionId]: input ? `${input}\n${text}` : text }
      })
    },
    [chat.activeSessionId]
  )
  const speech = useSpeech(
    chat.sendVoiceDemo,
    setState,
    chat.sending || chat.pending,
    appendTranscript
  )
  const preferences = usePetSettings()
  const replyId = chat.replyId
  const voice =
    speech.snapshot.phase === 'starting'
      ? 'starting'
      : speech.snapshot.phase === 'recording'
        ? 'recording'
        : speech.busy
          ? 'busy'
          : speech.snapshot.error
            ? 'error'
            : 'idle'
  useEffect(() => {
    void window.api.reportChatPanelState({ sending: chat.sending, voice, replyId }).catch(() => {
      setWindowError('桌宠状态同步失败，聊天仍可使用。')
    })
  }, [chat.sending, voice, replyId])
  useEffect(() => {
    void window.api.chatPanelReady().catch(() => {
      setWindowError('窗口连接失败，请关闭后重新打开。')
    })
  }, [])
  const close = (): void => {
    speech.cancel()
    void window.api.closeChatPanel().catch(() => {
      setWindowError('关闭面板失败，请重试。')
    })
  }
  return (
    <main
      className={`chat-window${fullscreen ? ' is-fullscreen' : ''}`}
      onPointerDownCapture={interact}
      onKeyDownCapture={interact}
    >
      {fullscreen && (
        <button
          className="exit-fullscreen"
          type="button"
          aria-label="退出沉浸全屏"
          onClick={() =>
            void window.api
              .controlChatWindow('exit-fullscreen')
              .catch(() => setWindowError('退出全屏失败，请按 F11 重试。'))
          }
        >
          退出全屏 · Esc
        </button>
      )}
      {settingsOpen ? (
        <SettingsPanel
          memories={memories}
          chat={chat}
          settings={preferences.settings}
          loading={preferences.loading}
          pending={preferences.pending}
          error={preferences.error}
          onUpdate={preferences.update}
          onClose={() => {
            void preferences.flush().then((saved) => {
              if (saved) setSettingsOpen(false)
            })
          }}
        />
      ) : (
        <ChatPanel
          searchEnabled={searchEnabled}
          onSearchChange={setSearchEnabled}
          memoryError={memories.error || memories.snapshot?.organizer.error || ''}
          key={chat.activeSessionId}
          chat={{ ...chat, deleteSession }}
          speech={speech}
          input={input}
          onInputChange={setInput}
          onClose={close}
          onSettings={() => {
            speech.cancel()
            setSettingsOpen(true)
          }}
        />
      )}
      {windowError && (
        <p className="window-error" role="alert">
          {windowError}
        </p>
      )}
    </main>
  )
}
