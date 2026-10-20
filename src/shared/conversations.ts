import type { ChatFinishReason, ChatMessage } from './chat'
import type { SearchEvidence } from './search'

export interface Conversation {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

export interface ConversationMessage extends ChatMessage {
  sequence?: number
  id: string
  sessionId: string
  createdAt: string
  mock?: boolean
  truncated?: boolean
  failed?: boolean
  pending?: boolean
  finishReason?: ChatFinishReason
  search?: SearchEvidence
}

export interface ConversationSnapshot {
  companionId: string
  primarySessionId: string
  hasMore: boolean
  oldestSequence: number | null
  sessions: Conversation[]
  activeSessionId: string
  messages: ConversationMessage[]
  sending: boolean
}

export const HISTORY_PAGE_SIZE = 50
