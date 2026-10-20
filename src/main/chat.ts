import type { ChatResult, ChatReply, ChatStatus } from '../shared/chat'
import type { ConversationSnapshot } from '../shared/conversations'
import { Conversations } from './conversations'
import { searchWeb } from './search'
import { searchQueryFromQuestion } from '../shared/search'
import type { SearchEvidence } from '../shared/search'
import { getPersonality } from '../shared/personalities'
import { Memories } from './memory'
import type { MemorySnapshot, MemoryProposal } from '../shared/memory'
import { memoryContext, memoryText, sensitiveMemory } from '../shared/memory'
import { redactChatCredentials } from './chat-redaction'
import { ContextAssembler } from './context'
import { SemanticMemory } from './semantic-memory'
import type { ContextStatus } from '../shared/context'
import { ChatError, requestDeepSeek, validateChatConfig, validateChatText } from './deepseek'
import {
  getChatStatus,
  loadChatConfig,
  readApiKey,
  removeApiKey,
  saveApiKey,
  saveChatConfig
} from './chat-storage'

// Keep model transport and credentials unchanged; conversations own message history only.
export function createChatService(
  options: { mockOnly?: boolean; semanticMemory?: boolean; onMemoryChanged?: () => void } = {}
): {
  dispose: () => void
  flushSemanticMemory: () => Promise<void>
  status: () => ChatResult<ChatStatus>
  configure: (value: unknown) => ChatResult<ChatStatus>
  credential: (value: unknown) => ChatResult<ChatStatus>
  removeCredential: () => ChatResult<ChatStatus>
  clear: () => ChatResult<void>
  conversations: () => ChatResult<ConversationSnapshot>
  historyPage: (sessionId: unknown, beforeSequence: unknown) => ChatResult<ConversationSnapshot>
  contextStatus: (text?: unknown) => ChatResult<ContextStatus>
  rebuildContext: () => ChatResult<ContextStatus>
  createConversation: () => ChatResult<ConversationSnapshot>
  selectConversation: (id: unknown) => ChatResult<ConversationSnapshot>
  deleteConversation: (id: unknown) => ChatResult<ConversationSnapshot>
  source: (sessionId: unknown, messageId: unknown, sourceId: unknown) => ChatResult<string>
  memoryStatus: () => ChatResult<MemorySnapshot>
  saveMemory: (value: unknown) => ChatResult<MemorySnapshot>
  enableMemory: (value: unknown) => ChatResult<MemorySnapshot>
  deleteMemory: (id: unknown) => ChatResult<MemorySnapshot>
  clearMemories: () => ChatResult<MemorySnapshot>
  proposeMemories: () => Promise<ChatResult<MemoryProposal[]>>
  send: (value: unknown, searchQuery?: unknown) => Promise<ChatResult<ChatReply>>
} {
  let config = loadChatConfig()
  const conversations = new Conversations(!options.mockOnly)
  const memories = new Memories()
  const assembler = new ContextAssembler()
  let contextError: string | undefined
  let busy = false
  let organizerError: string | null = null
  const semantic =
    options.mockOnly || options.semanticMemory === false
      ? null
      : new SemanticMemory({
          memories,
          messages: () => conversations.memoryMessages(),
          config: () => config,
          key: () => readApiKey(config.baseUrl),
          changed: options.onMemoryChanged
        })
  const organize = (): void => {
    if (options.mockOnly || config.mockMode) return
    try {
      memories.organize(conversations.memoryMessages(), readApiKey(config.baseUrl))
      organizerError = null
    } catch {
      organizerError =
        '本地记忆整理未完成，聊天记录已保留；请检查磁盘或记忆文件，恢复后会按进度重试。'
    }
  }
  const memorySnapshot = (snapshot: MemorySnapshot): MemorySnapshot => ({
    ...snapshot,
    ...(semantic ? { semantic: semantic.snapshot() } : {})
  })
  const guard = (): void => {
    if (busy) throw new ChatError('BUSY', '正在等待回复，请稍后再操作。')
  }
  const safe = <T>(operation: () => T): ChatResult<T> => {
    try {
      return { ok: true, value: operation() }
    } catch (error) {
      return failure(error)
    }
  }
  const prepare = (
    text: string,
    search: SearchEvidence | undefined,
    commit: boolean,
    allowReflection = true
  ): ReturnType<ContextAssembler['assemble']> => {
    const snapshot = conversations.snapshot()
    const records = conversations.contextMessages()
    let key: string | null = null
    try {
      key = readApiKey(config.baseUrl)
    } catch (error) {
      if (commit) throw error
    }
    let selected: ReturnType<Memories['retrieve']> = []
    let allowed: (text: string) => boolean = () => false
    let memoryReady = false
    try {
      // Both preview and dispatch only avoid stale facts for this turn; neither writes memory.
      if (commit)
        selected = memories.retrieve(
          text,
          records
            .filter((item) => item.role === 'user')
            .slice(-2)
            .map((item) => item.content)
            .join('\n')
        )
      else
        selected = memories.preview(
          text,
          records
            .filter((item) => item.role === 'user')
            .slice(-2)
            .map((item) => item.content)
            .join('\n')
        )
      allowed = memories.summaryFilter()
      memoryReady = organizerError === null
    } catch {
      organizerError = '长期记忆暂不可用，本次回复未使用记忆；请在设置的隐私与数据中检查。'
    }
    return assembler.assemble(
      {
        sessionId: snapshot.activeSessionId,
        config,
        records,
        text: redactChatCredentials(text, key),
        options: {
          search,
          memory: memoryContext(
            selected.filter((item) => !key || !`${item.topic} ${item.content}`.includes(key))
          )
        },
        apiKey: key,
        memoryReady: memoryReady && allowReflection,
        allowed: (content) => (!key || !content.includes(key)) && allowed(content)
      },
      commit
    )
  }
  return {
    dispose: () => semantic?.cancel(),
    flushSemanticMemory: async () => {
      await semantic?.run()
    },
    rebuildContext: () =>
      safe(() => {
        guard()
        assembler.rebuild(conversations.snapshot().activeSessionId)
        contextError = undefined
        return prepare('', undefined, true, false).status
      }),
    contextStatus: (value = '') =>
      safe(() => {
        if (typeof value !== 'string' || value.length > 2000)
          throw new ChatError('INVALID_INPUT', '上下文预览输入无效。')
        const id = conversations.snapshot().activeSessionId
        const last = !value.trim() ? assembler.last(id, config) : null
        return {
          ...(last ?? prepare(value, undefined, false).status),
          ...(contextError ? { error: contextError } : {})
        }
      }),
    memoryStatus: () =>
      safe(() => {
        organize()
        const snapshot = memories.snapshot()
        return {
          ...snapshot,
          ...(semantic ? { semantic: semantic.snapshot() } : {}),
          organizer: { ...snapshot.organizer, error: organizerError }
        }
      }),
    saveMemory: (value) =>
      safe(() => {
        guard()
        const result = memories.save(value, readApiKey(config.baseUrl))
        semantic?.cancel(true)
        return memorySnapshot(result)
      }),
    enableMemory: (value) =>
      safe(() => {
        guard()
        const result = memories.enable(value, conversations.memoryMessages())
        semantic?.cancel(true)
        return memorySnapshot(result)
      }),
    deleteMemory: (id) =>
      safe(() => {
        guard()
        const result = memories.remove(id)
        semantic?.cancel(true)
        return memorySnapshot(result)
      }),
    clearMemories: () =>
      safe(() => {
        guard()
        const result = memories.clear(conversations.memoryMessages())
        semantic?.cancel(true)
        return memorySnapshot(result)
      }),
    proposeMemories: async () => {
      try {
        guard()
        if (!memories.snapshot().enabled)
          throw new ChatError('INVALID_INPUT', '请先开启长期记忆，再请求 AI 提议。')
        if (options.mockOnly || config.mockMode)
          throw new ChatError(
            'INVALID_INPUT',
            '模拟模式不调用模型提议记忆；可以手动添加，不会切换真实服务。'
          )
        const key = readApiKey(config.baseUrl)
        if (!key) throw new ChatError('MISSING_KEY', '请先配置模型密钥，或手动添加记忆。')
        const sources = conversations
          .snapshot()
          .messages.filter(
            (item) =>
              item.role === 'user' &&
              !item.failed &&
              !item.pending &&
              !sensitiveMemory(item.content) &&
              !item.content.includes(key)
          )
          .slice(-6)
          .map((item) => item.content)
        if (!sources.length)
          throw new ChatError(
            'INVALID_INPUT',
            '当前会话没有适合提议的用户原话；不会从 AI 猜测中提取事实。'
          )
        busy = true
        try {
          const reply = await requestDeepSeek(
            { ...config, replyLength: 'concise' },
            key,
            [{ role: 'user', content: JSON.stringify(sources) }],
            { memoryProposal: true }
          )
          if (reply.truncated)
            throw new ChatError('RESPONSE', '记忆提议未完整返回，请重试或手动添加。')
          let parsed: unknown
          try {
            parsed = JSON.parse(reply.content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''))
          } catch {
            throw new ChatError('RESPONSE', '模型未返回有效记忆候选，未保存任何记忆。')
          }
          if (!Array.isArray(parsed) || parsed.length > 3)
            throw new ChatError('RESPONSE', '模型返回的候选格式无效，未保存任何记忆。')
          const result: MemoryProposal[] = []
          for (const value of parsed) {
            try {
              if (
                !value ||
                typeof value !== 'object' ||
                Object.keys(value).some((name) => !['topic', 'content', 'quote'].includes(name))
              )
                continue
              const topic = memoryText(value.topic, 40),
                content = memoryText(value.content, 500),
                quote = memoryText(value.quote, 2000)
              if (
                !sources.some((source) => source.includes(quote)) ||
                sensitiveMemory(`${topic} ${content} ${quote}`) ||
                `${topic} ${content} ${quote}`.includes(key)
              )
                continue
              result.push({ topic, content, quote })
            } catch {
              /* Reject invalid or sensitive candidates; never persist model output. */
            }
          }
          return { ok: true, value: result }
        } finally {
          busy = false
        }
      } catch (error) {
        return failure(error)
      }
    },
    status: () => safe(() => getChatStatus(config)),
    configure: (value) =>
      safe(() => {
        guard()
        const next = validateChatConfig(value)
        saveChatConfig(next)
        semantic?.cancel()
        config = next
        return getChatStatus(config)
      }),
    credential: (value) =>
      safe(() => {
        guard()
        saveApiKey(value, config.baseUrl)
        semantic?.cancel()
        return getChatStatus(config)
      }),
    removeCredential: () =>
      safe(() => {
        guard()
        removeApiKey()
        semantic?.cancel()
        return getChatStatus(config)
      }),
    clear: () =>
      safe(() => {
        guard()
        conversations.create()
      }),
    conversations: () =>
      safe(() => {
        const snapshot = conversations.snapshot()
        organize()
        return { ...snapshot, sending: busy }
      }),
    historyPage: (sessionId, beforeSequence) =>
      safe(() => ({ ...conversations.page(sessionId, beforeSequence), sending: busy })),
    createConversation: () =>
      safe(() => {
        guard()
        return conversations.create()
      }),
    selectConversation: (id) =>
      safe(() => {
        guard()
        return conversations.select(id)
      }),
    source: (sessionId, messageId, sourceId) =>
      safe(() => conversations.source(sessionId, messageId, sourceId)),
    deleteConversation: (id) =>
      safe(() => {
        guard()
        const result = conversations.remove(id)
        semantic?.cancel(true)
        try {
          assembler.remove(id as string)
        } catch {
          contextError = '会话已删除，旧摘要清理未完成；不会用于其他会话。'
        }
        return result
      }),
    send: async (value, searchQuery) => {
      try {
        guard()
        let text = validateChatText(value)
        if (searchQuery !== undefined) searchQuery = validateChatText(searchQuery)
        if (searchQuery !== undefined && (options.mockOnly || config.mockMode))
          throw new ChatError(
            'SEARCH',
            '模拟模式不会访问搜索服务；请关闭本次联网搜索，或在设置中启用真实在线服务。'
          )
        if (
          searchQuery !== undefined &&
          new URL(config.baseUrl).origin !== 'https://api.deepseek.com'
        )
          throw new ChatError(
            'SEARCH',
            '当前仅支持官方 DeepSeek 搜索，不会把密钥发送到其他搜索服务。'
          )
        busy = true
        let messageId: string | undefined
        try {
          let reply: ChatReply
          let key: string | null = null
          let credentialFailure: unknown
          try {
            key = readApiKey(config.baseUrl)
          } catch (error) {
            if (!(options.mockOnly || config.mockMode)) credentialFailure = error
          }
          text = redactChatCredentials(text, key)
          if (typeof searchQuery === 'string')
            searchQuery = searchQueryFromQuestion(redactChatCredentials(searchQuery, key))
          messageId = conversations.begin(text)
          if (credentialFailure) throw credentialFailure
          if (!(options.mockOnly || config.mockMode) && !key)
            throw new ChatError(
              'MISSING_KEY',
              '尚未配置 API Key，请到设置页面填写，或开启模拟回复测试界面。'
            )
          const evidence =
            searchQuery !== undefined ? await searchWeb(searchQuery as string, key!) : undefined
          if (evidence) conversations.attachSearch(messageId, evidence)
          if (options.mockOnly || config.mockMode) {
            await new Promise((resolve) => setTimeout(resolve, 500))
            reply = {
              content: `【模拟回复，不联网 · ${config.role.name} · ${getPersonality(config.personalityId).label}】${getPersonality(config.personalityId).mockGreeting}\n收到“${text}”。这只是固定的性格示例，不是模型输出；不模拟自定义指令或回答长度效果。`,
              mock: true,
              truncated: false
            }
          } else {
            organize()
            const plan = prepare(text, evidence, true)
            contextError = undefined
            reply = await requestDeepSeek(config, key!, plan.messages, {
              ...plan.options,
              maxTokens: plan.status.outputReserve
            })
            // Statistics are derived metadata; failure must not revoke a valid reply.
            try {
              assembler.complete(plan, reply.usage)
            } catch {
              contextError = '回答已收到，但上下文用量保存失败；原始聊天会继续保存。'
            }
          }
          reply = { ...reply, content: redactChatCredentials(reply.content, key) }
          conversations.finish(messageId, reply)
          organize()
          semantic?.schedule(messageId)
          return { ok: true, value: reply }
        } catch (error) {
          if (messageId) conversations.finish(messageId)
          throw error
        } finally {
          busy = false
        }
      } catch (error) {
        return failure(error)
      }
    }
  }
}

function failure<T>(error: unknown): ChatResult<T> {
  return {
    ok: false,
    error:
      error instanceof ChatError
        ? { code: error.code, message: error.message }
        : { code: 'STORAGE', message: '无法保存或读取聊天数据，请检查磁盘权限后重试。' }
  }
}
