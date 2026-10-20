import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { DEFAULT_PANEL_STATE } from '../../shared/chat-panel'
import type { ChatPanelState } from '../../shared/chat-panel'
import { PetCharacter } from './components/PetCharacter'
import { ChatWindow } from './components/ChatWindow'
import { usePetSettings } from './hooks/usePetSettings'
import { usePetAppearance } from './hooks/usePetAppearance'

function PetWindow(): React.JSX.Element {
  const { settings } = usePetSettings()
  const [panel, setPanel] = useState<ChatPanelState>(DEFAULT_PANEL_STATE)
  const [actionError, setActionError] = useState(false)
  const [hovered, setHovered] = useState(false)
  useEffect(() => window.api.onPetHover(setHovered), [])
  const { appearance, interact, celebrate, clickBody } = usePetAppearance(
    panel.sending || ['starting', 'recording', 'busy'].includes(panel.voice)
  )
  const lastReply = useRef(0)
  useEffect(() => {
    let active = true
    const unsubscribe = window.api.onChatPanelState((state) => {
      if (active) setPanel(state)
    })
    void window.api
      .getChatPanelState()
      .then((state) => {
        if (active) setPanel(state)
      })
      .catch(() => {})
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  useEffect(() => {
    if (panel.replyId > lastReply.current) {
      lastReply.current = panel.replyId
      celebrate()
    }
  }, [panel.replyId, celebrate])
  const invoke = (action: () => Promise<void>): void => {
    setActionError(false)
    void action().catch(() => setActionError(true))
  }
  return (
    <main
      className="pet-stage"
      data-action-error={actionError}
      data-animated={settings.animationsEnabled}
      style={{ '--pet-scale': settings.size / 100 } as CSSProperties}
      onPointerDownCapture={interact}
      onKeyDownCapture={interact}
    >
      <div className="pet-view">
        <PetCharacter
          appearance={appearance}
          hovered={hovered}
          voiceBusy={panel.voice === 'recording' || panel.voice === 'starting'}
          onBodyClick={clickBody}
          onInteract={interact}
          disabled={panel.sending || panel.voice === 'busy'}
          onChat={() => {
            interact()
            invoke(window.api.openChatPanel)
          }}
          onVoice={() => {
            interact()
            invoke(window.api.toggleVoiceInput)
          }}
        />
      </div>
    </main>
  )
}

function App(): React.JSX.Element {
  return window.location.hash === '#chat' ? <ChatWindow /> : <PetWindow />
}

export default App
