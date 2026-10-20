import type { PetSettings } from '../shared/pet'
import type { ChatConfig, ChatReply, ChatResult, ChatStatus } from '../shared/chat'
import type { AudioClip, SpeechRecording, SpeechResult, SpeechScenario } from '../shared/speech'
import type { PttConfig, PttEvent, PttStatus } from '../shared/push-to-talk'
import type { ChatPanelState, ChatPanelCommand } from '../shared/chat-panel'
import type { ConversationSnapshot } from '../shared/conversations'
import type { ContextStatus } from '../shared/context'
import type { MemoryDraft, MemorySnapshot, MemoryProposal } from '../shared/memory'

import type { ChatWindowAction, ChatWindowState } from '../shared/window'
import type { ShortcutConfig, ShortcutStatus } from '../shared/shortcuts'

export interface PetAPI {
  reportPetInteraction: () => Promise<void>
  onPetActivity: (listener: () => void) => () => void
  getShortcuts: () => Promise<ShortcutStatus>
  configureShortcuts: (config: ShortcutConfig) => Promise<ShortcutStatus>
  setVoiceMode: (enabled: boolean) => Promise<ShortcutStatus>
  onShortcutsChanged: (listener: (status: ShortcutStatus) => void) => () => void
  controlChatWindow: (action: ChatWindowAction) => Promise<ChatWindowState>
  onChatWindowState: (listener: (state: ChatWindowState) => void) => () => void
  beginPetDrag: () => Promise<void>
  endPetDrag: () => Promise<void>
  deleteConversation: (id: string) => Promise<ChatResult<ConversationSnapshot>>
  memoryStatus: () => Promise<ChatResult<MemorySnapshot>>
  saveMemory: (value: MemoryDraft) => Promise<ChatResult<MemorySnapshot>>
  enableMemory: (enabled: boolean) => Promise<ChatResult<MemorySnapshot>>
  deleteMemory: (id: string) => Promise<ChatResult<MemorySnapshot>>
  clearMemories: () => Promise<ChatResult<MemorySnapshot>>
  proposeMemories: () => Promise<ChatResult<MemoryProposal[]>>
  onMemoriesChanged: (listener: () => void) => () => void
  onPetHover: (listener: (hovered: boolean) => void) => () => void
  openChatPanel: () => Promise<void>
  closeChatPanel: () => Promise<void>
  beginChatDrag: () => Promise<void>
  endChatDrag: () => Promise<void>
  chatPanelReady: () => Promise<void>
  toggleVoiceInput: () => Promise<void>
  getChatPanelState: () => Promise<ChatPanelState>
  reportChatPanelState: (state: ChatPanelState) => Promise<void>
  onChatPanelState: (listener: (state: ChatPanelState) => void) => () => void
  onChatPanelCommand: (listener: (command: ChatPanelCommand) => void) => () => void
  onSettingsChanged: (listener: (settings: PetSettings) => void) => () => void
  getPushToTalk: () => Promise<PttStatus>
  configurePushToTalk: (config: PttConfig) => Promise<PttStatus>
  onPushToTalk: (listener: (event: PttEvent) => void) => () => void
  transcribeLocalSpeech: (clip: SpeechRecording) => Promise<SpeechResult<string>>
  cancelLocalSpeech: () => Promise<void>
  transcribeSpeech: (
    clip: SpeechRecording,
    scenario: SpeechScenario
  ) => Promise<SpeechResult<string>>
  synthesizeSpeech: (text: string, scenario: SpeechScenario) => Promise<SpeechResult<AudioClip>>
  cancelSpeech: () => Promise<void>
  sendSpeechDemoChat: (text: string) => Promise<ChatResult<ChatReply>>
  chatStatus: () => Promise<ChatResult<ChatStatus>>
  configureChat: (config: ChatConfig) => Promise<ChatResult<ChatStatus>>
  saveChatKey: (key: string) => Promise<ChatResult<ChatStatus>>
  removeChatKey: () => Promise<ChatResult<ChatStatus>>
  sendChat: (text: string, searchQuery?: string) => Promise<ChatResult<ChatReply>>
  openChatSource: (
    sessionId: string,
    messageId: string,
    sourceId: number
  ) => Promise<ChatResult<void>>
  clearChat: () => Promise<ChatResult<void>>
  getConversations: () => Promise<ChatResult<ConversationSnapshot>>
  getContextStatus: (text?: string) => Promise<ChatResult<ContextStatus>>
  rebuildContext: () => Promise<ChatResult<ContextStatus>>
  getChatHistoryPage: (
    sessionId: string,
    beforeSequence: number
  ) => Promise<ChatResult<ConversationSnapshot>>
  createConversation: () => Promise<ChatResult<ConversationSnapshot>>
  selectConversation: (id: string) => Promise<ChatResult<ConversationSnapshot>>
  onConversationsChanged: (listener: () => void) => () => void
  getSettings: () => Promise<PetSettings>
  updateSettings: (patch: Partial<PetSettings>) => Promise<PetSettings>
  getAlwaysOnTop: () => Promise<boolean>
  setAlwaysOnTop: (enabled: boolean) => Promise<boolean>
  hide: () => Promise<void>
  quit: () => Promise<void>
  ping: () => void
  versions: { electron: string; chrome: string; node: string }
}

declare global {
  interface Window {
    api: PetAPI
  }
}
