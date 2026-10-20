import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatConfig, ChatReply, ChatResult, ChatStatus } from '../../../shared/chat'
import type { PetState } from '../../../shared/pet'
import type {
  Conversation,
  ConversationMessage,
  ConversationSnapshot
} from '../../../shared/conversations'

export type DisplayMessage = ConversationMessage

export function useChat(setPetState: (state: PetState) => void): {
  status: ChatStatus | null
  messages: DisplayMessage[]
  sessions: Conversation[]
  activeSessionId: string
  primarySessionId: string
  hasMore: boolean
  historyReady: boolean
  loadingEarlier: boolean
  historyError: string
  loadEarlier: () => Promise<void>
  replyId: number
  selectSession: (id: string) => Promise<boolean>
  deleteSession: (id: string) => Promise<boolean>
  sending: boolean
  pending: boolean
  error: string
  send: (text: string, searchQuery?: string) => Promise<boolean>
  sendVoiceDemo: (text: string, signal: AbortSignal) => Promise<string | null>
  configure: (config: ChatConfig) => Promise<boolean>
  saveKey: (key: string) => Promise<boolean>
  removeKey: () => Promise<boolean>
  clear: () => Promise<boolean>
} {
  const [status, setStatus] = useState<ChatStatus | null>(null)
  const [messages, setMessages] = useState<DisplayMessage[]>([])
  const [sessions, setSessions] = useState<Conversation[]>([])
  const [activeSessionId, setActiveSessionId] = useState('')
  const [primarySessionId, setPrimarySessionId] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [oldestSequence, setOldestSequence] = useState<number | null>(null)
  const [historyReady, setHistoryReady] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const history = useRef<ConversationSnapshot | null>(null)
  const [replyId, setReplyId] = useState(0)
  const [sending, setSending] = useState(false)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  const working = useRef(false)
  const sequence = useRef(0)
  const readSequence = useRef(0)
  const apply = useCallback((value: ConversationSnapshot, reset = false): void => {
    const previous = history.current
    let next = value
    if (
      !reset &&
      previous?.activeSessionId === value.activeSessionId &&
      previous.oldestSequence !== null &&
      value.oldestSequence !== null &&
      previous.oldestSequence < value.oldestSequence
    ) {
      const ids = new Set(value.messages.map((message) => message.id))
      next = {
        ...value,
        messages: [
          ...previous.messages.filter(
            (message) =>
              message.sequence !== undefined &&
              message.sequence < value.oldestSequence! &&
              !ids.has(message.id)
          ),
          ...value.messages
        ],
        hasMore: previous.hasMore,
        oldestSequence: previous.oldestSequence
      }
    }
    history.current = next
    setMessages(next.messages)
    setSessions(next.sessions)
    setActiveSessionId(next.activeSessionId)
    setPrimarySessionId(next.primarySessionId)
    setHasMore(next.hasMore)
    setOldestSequence(next.oldestSequence)
    setSending(next.sending)
    setHistoryReady(true)
    setHistoryError('')
  }, [])
  const refresh = useCallback(async (): Promise<void> => {
    const ticket = ++readSequence.current
    try {
      const result = await window.api.getConversations()
      if (ticket !== readSequence.current) return
      if (result.ok) apply(result.value)
      else setHistoryError(result.error.message)
    } catch {
      if (ticket === readSequence.current) setHistoryError('聊天历史读取失败，请重试。')
    }
  }, [apply])

  useEffect(() => {
    let active = true
    const reload = (): void => {
      const ticket = ++readSequence.current
      void window.api
        .getConversations()
        .then((result) => {
          if (!active || ticket !== readSequence.current) return
          if (result.ok) apply(result.value)
          else setHistoryError(result.error.message)
        })
        .catch(() => {
          if (active && ticket === readSequence.current)
            setHistoryError('聊天历史读取失败，请重试。')
        })
    }
    const unsubscribe = window.api.onConversationsChanged(reload)
    const initialTicket = ++readSequence.current
    Promise.allSettled([window.api.chatStatus(), window.api.getConversations()])
      .then(([result, historyResult]) => {
        if (!active) return
        if (result.status === 'fulfilled') {
          if (result.value.ok) setStatus(result.value.value)
          else setError(result.value.error.message)
        } else setError('聊天状态读取失败，请重新打开聊天。')
        if (initialTicket === readSequence.current) {
          if (historyResult.status === 'fulfilled') {
            if (historyResult.value.ok) apply(historyResult.value.value)
            else setHistoryError(historyResult.value.error.message)
          } else setHistoryError('聊天历史读取失败，请重试。')
        }
      })
      .finally(() => {
        if (active) setPending(false)
      })
    const reads = readSequence
    return () => {
      active = false
      ++reads.current
      unsubscribe()
    }
  }, [apply])

  const change = async (action: () => Promise<ChatResult<ChatStatus | void>>): Promise<boolean> => {
    if (working.current || pending || sending) return false
    working.current = true
    setPending(true)
    setError('')
    try {
      const result = await action()
      if (!result.ok) {
        setError(result.error.message)
        return false
      }
      if (result.value) setStatus(result.value)
      setPetState('idle')
      return true
    } catch {
      setError('聊天操作失败，请重试。')
      return false
    } finally {
      working.current = false
      setPending(false)
    }
  }

  const performSend = async (
    text: string,
    demo: boolean,
    signal?: AbortSignal,
    searchQuery?: string
  ): Promise<ChatReply | null> => {
    if (working.current || pending || sending || !historyReady || !text.trim() || signal?.aborted)
      return null
    working.current = true
    const id = `pending-${++sequence.current}`
    setMessages((current) => [
      ...current,
      {
        id,
        sessionId: activeSessionId,
        createdAt: new Date().toISOString(),
        role: 'user' as const,
        content: text.trim()
      }
    ])
    setSending(true)
    setError('')
    if (!demo) setPetState('thinking')
    try {
      const result = await (demo
        ? window.api.sendSpeechDemoChat(text)
        : window.api.sendChat(text, searchQuery))
      if (!demo) await refresh()
      if (signal?.aborted) {
        setMessages((current) => current.filter((item) => item.id !== id))
        return null
      }
      if (!result.ok) {
        setError(result.error.message)
        setMessages((current) =>
          current.map((item) => (item.id === id ? { ...item, failed: true } : item))
        )
        if (!demo) setPetState('confused')
        return null
      }
      const reply = result.value
      if (demo)
        setMessages((current) => [
          ...current,
          {
            id: `demo-${++sequence.current}`,
            sessionId: activeSessionId,
            createdAt: new Date().toISOString(),
            role: 'assistant' as const,
            ...reply
          }
        ])
      if (!demo) setReplyId(Date.now())
      if (!demo) setPetState('speaking')
      return reply
    } catch {
      if (signal?.aborted) {
        setMessages((current) => current.filter((item) => item.id !== id))
        return null
      }
      setError('聊天连接失败，请重试。')
      setMessages((current) =>
        current.map((item) => (item.id === id ? { ...item, failed: true } : item))
      )
      if (!demo) setPetState('confused')
      return null
    } finally {
      working.current = false
      setSending(false)
    }
  }

  return {
    status,
    messages,
    sessions,
    activeSessionId,
    primarySessionId,
    hasMore,
    historyReady,
    loadingEarlier,
    historyError,
    loadEarlier: async () => {
      if (working.current || pending || sending) return
      if (historyReady && !historyError && (!hasMore || oldestSequence === null)) return
      working.current = true
      setLoadingEarlier(true)
      setHistoryError('')
      const ticket = ++readSequence.current
      try {
        if (!historyReady || !hasMore || oldestSequence === null) {
          const result = await window.api.getConversations()
          if (ticket !== readSequence.current) return
          if (result.ok) apply(result.value)
          else setHistoryError(result.error.message)
          return
        }
        const result = await window.api.getChatHistoryPage(activeSessionId, oldestSequence!)
        if (ticket !== readSequence.current) return
        if (!result.ok) {
          setHistoryError(result.error.message)
          return
        }
        const current = history.current
        if (!current || current.activeSessionId !== result.value.activeSessionId) return
        const ids = new Set(current.messages.map((message) => message.id))
        const next = {
          ...current,
          messages: [
            ...result.value.messages.filter((message) => !ids.has(message.id)),
            ...current.messages
          ],
          hasMore: result.value.hasMore,
          oldestSequence: result.value.oldestSequence ?? current.oldestSequence
        }
        apply(next, true)
      } catch {
        if (ticket === readSequence.current) setHistoryError('聊天历史读取失败，请重试。')
      } finally {
        working.current = false
        setLoadingEarlier(false)
      }
    },
    replyId,
    sending,
    pending: pending || !historyReady,
    error,
    send: async (text, searchQuery) =>
      Boolean(await performSend(text, false, undefined, searchQuery)),
    sendVoiceDemo: async (text, signal) => (await performSend(text, true, signal))?.content ?? null,
    configure: (config) => change(() => window.api.configureChat(config)),
    saveKey: (key) => change(() => window.api.saveChatKey(key)),
    removeKey: () => change(() => window.api.removeChatKey()),
    clear: () => sessionChange(() => window.api.createConversation()),
    selectSession: (id) => sessionChange(() => window.api.selectConversation(id)),
    deleteSession: (id) => sessionChange(() => window.api.deleteConversation(id))
  }

  async function sessionChange(
    action: () => Promise<ChatResult<ConversationSnapshot>>
  ): Promise<boolean> {
    if (working.current || pending || sending || !historyReady) return false
    working.current = true
    setPending(true)
    setError('')
    try {
      const result = await action()
      if (!result.ok) {
        setError(result.error.message)
        return false
      }
      ++readSequence.current
      apply(result.value, true)
      setPetState('idle')
      return true
    } catch {
      setError('会话切换失败，请重试。')
      return false
    } finally {
      working.current = false
      setPending(false)
    }
  }
}
