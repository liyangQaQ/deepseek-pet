export interface ChatPanelState {
  sending: boolean
  voice: 'idle' | 'starting' | 'busy' | 'recording' | 'error'
  replyId: number
}

export const DEFAULT_PANEL_STATE: ChatPanelState = { sending: false, voice: 'idle', replyId: 0 }
export type ChatPanelCommand = 'toggle-voice' | 'cancel-voice'

export function validatePanelState(value: unknown): ChatPanelState {
  const state = value as Partial<ChatPanelState> | null
  if (
    !state ||
    typeof state !== 'object' ||
    Array.isArray(state) ||
    Object.keys(state).length !== 3 ||
    Object.keys(state).some((key) => !['sending', 'voice', 'replyId'].includes(key)) ||
    typeof state.sending !== 'boolean' ||
    !['idle', 'starting', 'busy', 'recording', 'error'].includes(state.voice ?? '') ||
    !Number.isSafeInteger(state.replyId) ||
    (state.replyId ?? -1) < 0
  )
    throw new Error('Invalid chat panel state')
  return { sending: state.sending, voice: state.voice!, replyId: state.replyId! }
}
