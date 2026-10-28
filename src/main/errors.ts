import type { ChatErrorCode } from '../shared/chat'

// Transport-neutral domain error: every main-process service may throw it.
export class ChatError extends Error {
  constructor(
    public readonly code: ChatErrorCode,
    message: string
  ) {
    super(message)
  }
}
