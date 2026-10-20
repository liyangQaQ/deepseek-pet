import { DEFAULT_PERSONALITY, DEFAULT_REPLY_LENGTH } from './personalities'
import type { PersonalityId, ReplyLength } from './personalities'
import { DEFAULT_ROLE } from './role'
import type { RoleConfig } from './role'
import type { TokenUsage } from './context'

export interface ChatConfig {
  baseUrl: string
  model: string
  mockMode: boolean
  personalityId: PersonalityId
  replyLength: ReplyLength
  role: RoleConfig
  contextTokens?: number
}

export interface ChatStatus {
  config: ChatConfig
  hasKey: boolean
  credentialError?: string
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export type ChatErrorCode =
  | 'INVALID_INPUT'
  | 'MISSING_KEY'
  | 'CREDENTIAL'
  | 'BUSY'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'AUTH'
  | 'BALANCE'
  | 'RATE_LIMIT'
  | 'API'
  | 'RESPONSE'
  | 'STORAGE'
  | 'SEARCH'
  | 'CONFLICT'

export type ChatResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: ChatErrorCode; message: string } }

export interface ChatReply {
  content: string
  mock: boolean
  truncated: boolean
  finishReason?: ChatFinishReason
  usage?: TokenUsage
}

export const REPLY_NOTICES = {
  stop: '',
  length: '模型达到输出长度或上下文上限，回复未完整结束；已保留收到的全部内容。可要求分段继续。',
  content_filter: '服务返回内容过滤标记，回复可能不完整；已保留收到的文字。',
  insufficient_system_resource: '服务资源不足导致生成中断；已保留收到的文字，可稍后重试。',
  aborted: '服务中断了生成；已保留收到的文字，回复可能不完整。'
} as const
export type ChatFinishReason = keyof typeof REPLY_NOTICES
export const MAX_REPLY_CHARACTERS = 200000

export const DEFAULT_CHAT_CONFIG: Readonly<ChatConfig> = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  mockMode: false,
  personalityId: DEFAULT_PERSONALITY,
  replyLength: DEFAULT_REPLY_LENGTH,
  role: { ...DEFAULT_ROLE }
}

export const MAX_INPUT_LENGTH = 2000
