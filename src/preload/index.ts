import { contextBridge, ipcRenderer } from 'electron'
import type { PetAPI } from './index.d'
import type { PttEvent } from '../shared/push-to-talk'
import type { ShortcutStatus } from '../shared/shortcuts'
import { validatePanelState } from '../shared/chat-panel'

// Keep startup events that arrive after Preload but before React subscribes.
let latestHover: boolean | undefined
const hoverListeners = new Set<(hovered: boolean) => void>()
ipcRenderer.on('pet:hover', (_event, value: unknown) => {
  if (typeof value !== 'boolean') return
  latestHover = value
  hoverListeners.forEach((listener) => listener(value))
})

// Custom APIs for renderer
const api: PetAPI = {
  reportPetInteraction: () => ipcRenderer.invoke('pet:interact'),
  onPetActivity: (listener) => {
    const receive = (): void => listener()
    ipcRenderer.on('pet:activity', receive)
    return () => {
      ipcRenderer.removeListener('pet:activity', receive)
    }
  },
  getShortcuts: () => ipcRenderer.invoke('pet:shortcuts-status'),
  configureShortcuts: (config) => ipcRenderer.invoke('pet:shortcuts-configure', config),
  setVoiceMode: (enabled) => ipcRenderer.invoke('speech:voice-mode', enabled),
  onShortcutsChanged: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, status: ShortcutStatus): void =>
      listener(status)
    ipcRenderer.on('pet:shortcuts-changed', receive)
    return () => ipcRenderer.removeListener('pet:shortcuts-changed', receive)
  },
  controlChatWindow: (action) => ipcRenderer.invoke('chat:window-control', action),
  onChatWindowState: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      const state = value as { maximized?: unknown; fullscreen?: unknown } | null
      if (state && typeof state.maximized === 'boolean' && typeof state.fullscreen === 'boolean')
        listener({ maximized: state.maximized, fullscreen: state.fullscreen })
    }
    ipcRenderer.on('chat:window-state', receive)
    return () => {
      ipcRenderer.removeListener('chat:window-state', receive)
    }
  },
  beginPetDrag: () => ipcRenderer.invoke('pet:begin-drag'),
  endPetDrag: () => ipcRenderer.invoke('pet:end-drag'),
  deleteConversation: (id) => ipcRenderer.invoke('chat:delete-conversation', id),
  memoryStatus: () => ipcRenderer.invoke('memory:status'),
  saveMemory: (value) => ipcRenderer.invoke('memory:save', value),
  enableMemory: (enabled) => ipcRenderer.invoke('memory:enable', enabled),
  deleteMemory: (id) => ipcRenderer.invoke('memory:delete', id),
  clearMemories: () => ipcRenderer.invoke('memory:clear'),
  proposeMemories: () => ipcRenderer.invoke('memory:propose'),
  onMemoriesChanged: (listener) => {
    const receive = (): void => listener()
    ipcRenderer.on('memory:changed', receive)
    return () => ipcRenderer.removeListener('memory:changed', receive)
  },
  onPetHover: (listener) => {
    hoverListeners.add(listener)
    if (latestHover !== undefined) listener(latestHover)
    return () => {
      hoverListeners.delete(listener)
    }
  },
  openChatPanel: () => ipcRenderer.invoke('chat:open-panel'),
  closeChatPanel: () => ipcRenderer.invoke('chat:close-panel'),
  beginChatDrag: () => ipcRenderer.invoke('chat:begin-drag'),
  endChatDrag: () => ipcRenderer.invoke('chat:end-drag'),
  chatPanelReady: () => ipcRenderer.invoke('chat:panel-ready'),
  toggleVoiceInput: () => ipcRenderer.invoke('chat:toggle-voice'),
  getChatPanelState: () => ipcRenderer.invoke('chat:panel-status'),
  reportChatPanelState: (state) => ipcRenderer.invoke('chat:panel-state', state),
  onChatPanelState: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      try {
        listener(validatePanelState(value))
      } catch {
        /* Ignore malformed events. */
      }
    }
    ipcRenderer.on('chat:panel-state', receive)
    return () => {
      ipcRenderer.removeListener('chat:panel-state', receive)
    }
  },
  onChatPanelCommand: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, command: unknown): void => {
      if (command === 'toggle-voice' || command === 'cancel-voice') listener(command)
    }
    ipcRenderer.on('chat:panel-command', receive)
    return () => {
      ipcRenderer.removeListener('chat:panel-command', receive)
    }
  },
  onSettingsChanged: (listener) => {
    const receive = (
      _event: Electron.IpcRendererEvent,
      value: Parameters<typeof listener>[0]
    ): void => {
      listener(value)
    }
    ipcRenderer.on('pet:settings-changed', receive)
    return () => {
      ipcRenderer.removeListener('pet:settings-changed', receive)
    }
  },
  getPushToTalk: () => ipcRenderer.invoke('speech:ptt-status'),
  configurePushToTalk: (config) => ipcRenderer.invoke('speech:ptt-configure', config),
  onPushToTalk: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, value: PttEvent): void => {
      if (
        value &&
        ['press', 'release', 'cancel'].includes(value.kind) &&
        Number.isSafeInteger(value.id)
      )
        listener({ kind: value.kind, id: value.id })
    }
    ipcRenderer.on('speech:ptt-event', receive)
    return () => {
      ipcRenderer.removeListener('speech:ptt-event', receive)
    }
  },
  transcribeLocalSpeech: (clip) => ipcRenderer.invoke('speech:local-transcribe', clip),
  cancelLocalSpeech: () => ipcRenderer.invoke('speech:local-cancel'),
  transcribeSpeech: (clip, scenario) => ipcRenderer.invoke('speech:transcribe', clip, scenario),
  synthesizeSpeech: (text, scenario) => ipcRenderer.invoke('speech:synthesize', text, scenario),
  cancelSpeech: () => ipcRenderer.invoke('speech:cancel'),
  sendSpeechDemoChat: (text) => ipcRenderer.invoke('speech:demo-chat', text),
  chatStatus: () => ipcRenderer.invoke('chat:status'),
  configureChat: (config) => ipcRenderer.invoke('chat:configure', config),
  saveChatKey: (key) => ipcRenderer.invoke('chat:save-key', key),
  removeChatKey: () => ipcRenderer.invoke('chat:remove-key'),
  sendChat: (text, searchQuery) => ipcRenderer.invoke('chat:send', text, searchQuery),
  openChatSource: (sessionId, messageId, sourceId) =>
    ipcRenderer.invoke('chat:open-source', sessionId, messageId, sourceId),
  clearChat: () => ipcRenderer.invoke('chat:clear'),
  getConversations: () => ipcRenderer.invoke('chat:conversations'),
  getContextStatus: (text) => ipcRenderer.invoke('chat:context-status', text),
  rebuildContext: () => ipcRenderer.invoke('chat:rebuild-context'),
  getChatHistoryPage: (sessionId, beforeSequence) =>
    ipcRenderer.invoke('chat:history-page', sessionId, beforeSequence),
  createConversation: () => ipcRenderer.invoke('chat:create-conversation'),
  selectConversation: (id) => ipcRenderer.invoke('chat:select-conversation', id),
  onConversationsChanged: (listener) => {
    const receive = (): void => listener()
    ipcRenderer.on('chat:conversations-changed', receive)
    return () => ipcRenderer.removeListener('chat:conversations-changed', receive)
  },
  getSettings: () => ipcRenderer.invoke('pet:get-settings'),
  updateSettings: (patch) => ipcRenderer.invoke('pet:update-settings', patch),
  getAlwaysOnTop: (): Promise<boolean> => ipcRenderer.invoke('pet:get-always-on-top'),
  setAlwaysOnTop: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('pet:set-always-on-top', enabled),
  hide: (): Promise<void> => ipcRenderer.invoke('pet:hide'),
  quit: (): Promise<void> => ipcRenderer.invoke('pet:quit'),
  // Preserve the template diagnostics without exposing generic IPC or Node APIs.
  ping: (): void => ipcRenderer.send('ping'),
  versions: {
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? ''
  }
}

// Only these named operations and read-only diagnostics cross the bridge.
contextBridge.exposeInMainWorld('api', api)
