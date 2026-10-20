import type { ChatConfig } from './chat'

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
}
export interface ContextStatus {
  sessionId: string
  capacity: number | null
  capacitySource: 'official' | 'user' | 'unknown'
  inputTokens: number
  outputReserve: number
  ratio: number | null
  peakRatio: number | null
  source: 'estimate' | 'api'
  breakdown: {
    system: number
    memory: number
    summary: number
    history: number
    input: number
    search: number
  }
  state: 'ready' | 'compacted' | 'will-compact'
  summaryThrough: number
  compactedMessages: number
  notice: string | null
  usage: TokenUsage | null
  error?: string
}

// Verified 2026-10-19: https://api-docs.deepseek.com/quick_start/pricing/
// Official docs say 1M; use a conservative decimal million, not an assumed binary limit.
export function modelCapacity(config: ChatConfig): {
  capacity: number | null
  source: ContextStatus['capacitySource']
} {
  const url = new URL(config.baseUrl)
  if (
    url.origin === 'https://api.deepseek.com' &&
    ['', '/', '/v1'].includes(url.pathname) &&
    ['deepseek-flash', 'deepseek-v4-pro'].includes(config.model)
  )
    return { capacity: 1_000_000, source: 'official' }
  if (config.contextTokens !== undefined) return { capacity: config.contextTokens, source: 'user' }
  return { capacity: null, source: 'unknown' }
}

// Conservative text estimate, not a tokenizer: ASCII ~0.3, Han ~0.6 per official
// guidance. Round upward with room for framing, code, emoji and unusual text.
export function estimateTokens(text: string): number {
  let count = 0
  for (const character of text)
    count += character.codePointAt(0)! < 128 ? 0.36 : /\p{Script=Han}/u.test(character) ? 1 : 2
  return Math.ceil(count)
}

export function validUsage(value: unknown): value is TokenUsage {
  const usage = value as TokenUsage
  return Boolean(
    usage &&
    Object.keys(usage).every((key) => ['promptTokens', 'completionTokens'].includes(key)) &&
    Number.isSafeInteger(usage.promptTokens) &&
    usage.promptTokens >= 0 &&
    Number.isSafeInteger(usage.completionTokens) &&
    usage.completionTokens >= 0
  )
}
