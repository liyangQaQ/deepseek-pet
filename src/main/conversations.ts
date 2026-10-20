import { app } from 'electron'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ChatReply } from '../shared/chat'
import { MAX_INPUT_LENGTH, MAX_REPLY_CHARACTERS, REPLY_NOTICES } from '../shared/chat'
import type {
  Conversation,
  ConversationMessage,
  ConversationSnapshot
} from '../shared/conversations'
import { ConversationStorage } from './conversation-storage'
import type { ConversationDatabase } from './conversation-storage'
import { HISTORY_PAGE_SIZE } from '../shared/conversations'
import { ChatError } from './deepseek'
import type { SearchEvidence } from '../shared/search'
import { isSearchEvidence, sourceUrl } from '../shared/search'

interface Record extends Conversation {
  messages: ConversationMessage[]
}
interface LegacyDatabase {
  version: 1
  activeSessionId: string
  sessions: Record[]
}
type Database = ConversationDatabase
const MAX_BYTES = 32 * 1024 * 1024
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))

function validate(value: unknown): Database {
  let db = value as Database
  const check = (condition: unknown): void => {
    if (!condition) throw new Error('Invalid conversation data')
  }
  const keys = (object: object, allowed: string[]): boolean =>
    Object.keys(object).every((key) => allowed.includes(key))
  if ((value as LegacyDatabase)?.version === 1) {
    const legacy = value as LegacyDatabase
    check(
      keys(legacy, ['version', 'activeSessionId', 'sessions']) && Array.isArray(legacy.sessions)
    )
    db = {
      version: 2,
      companionId: randomUUID(),
      primarySessionId: legacy.activeSessionId,
      activeSessionId: legacy.activeSessionId,
      sessions: legacy.sessions.map((session) => ({
        ...session,
        messages: session.messages.map((message, index) => ({ ...message, sequence: index + 1 }))
      }))
    }
  }
  check(
    db &&
      keys(db, ['version', 'companionId', 'primarySessionId', 'activeSessionId', 'sessions']) &&
      db.version === 2 &&
      uuid(db.companionId) &&
      uuid(db.primarySessionId)
  )
  check(uuid(db.activeSessionId) && Array.isArray(db.sessions) && db.sessions.length > 0)
  const ids = new Set<string>()
  for (const session of db.sessions) {
    check(session && keys(session, ['id', 'title', 'createdAt', 'updatedAt', 'messages']))
    check(uuid(session.id) && !ids.has(session.id))
    ids.add(session.id)
    check(
      typeof session.title === 'string' && session.title.length > 0 && session.title.length <= 80
    )
    check(
      timestamp(session.createdAt) &&
        timestamp(session.updatedAt) &&
        Array.isArray(session.messages)
    )
    let lastSequence = 0
    for (const message of session.messages) {
      check(
        message &&
          keys(message, [
            'id',
            'sessionId',
            'role',
            'content',
            'createdAt',
            'mock',
            'truncated',
            'failed',
            'pending',
            'finishReason',
            'search',
            'sequence'
          ])
      )
      check(uuid(message.id) && !ids.has(message.id) && message.sessionId === session.id)
      check(Number.isSafeInteger(message.sequence) && message.sequence! > lastSequence)
      lastSequence = message.sequence!
      ids.add(message.id)
      check(
        ['user', 'assistant'].includes(message.role) &&
          typeof message.content === 'string' &&
          message.content.length > 0 &&
          message.content.length <=
            (message.role === 'user' ? MAX_INPUT_LENGTH : MAX_REPLY_CHARACTERS)
      )
      check(timestamp(message.createdAt))
      check(message.search === undefined || isSearchEvidence(message.search))
      check(
        message.finishReason === undefined || Object.hasOwn(REPLY_NOTICES, message.finishReason)
      )
      for (const flag of ['mock', 'truncated', 'failed', 'pending'] as const)
        check(message[flag] === undefined || typeof message[flag] === 'boolean')
    }
  }
  check(db.sessions.some((session) => session.id === db.activeSessionId))
  check(db.sessions.some((session) => session.id === db.primarySessionId))
  return db
}

// Only the main process owns this file. Failed reads never replace existing history.
export class Conversations {
  private data: Database | null = null
  private storage = new ConversationStorage()
  constructor(private readonly persistent = true) {}

  private load(): Database {
    if (this.data) return this.data
    let data: Database
    let migrated = false
    try {
      if (!this.persistent) throw Object.assign(new Error(), { code: 'ENOENT' })
      let archived: ConversationDatabase | null
      try {
        archived = this.storage.load()
      } catch {
        throw new Error('Archive cannot be read')
      }
      if (archived) data = validate(archived)
      else {
        const filename = join(app.getPath('userData'), 'conversations.json')
        if (statSync(filename).size > MAX_BYTES) throw new Error('Legacy history too large')
        data = validate(JSON.parse(readFileSync(filename, 'utf8')))
        migrated = true
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new ChatError(
          'STORAGE',
          '聊天历史无法读取，原文件已保留。请检查文件和磁盘权限后重启。'
        )
      const session = this.empty()
      data = {
        version: 2,
        companionId: randomUUID(),
        primarySessionId: session.id,
        activeSessionId: session.id,
        sessions: [session]
      }
      migrated = true
    }
    const before = structuredClone(data)
    // A request interrupted by application exit must never be replayed automatically.
    for (const session of data.sessions) {
      for (const message of session.messages) {
        if (message.pending) {
          delete message.pending
          message.failed = true
        }
      }
    }
    // A new process resumes the relationship's primary timeline. Opening the same
    // window again does not construct another service or create an empty session.
    data.activeSessionId = data.primarySessionId
    if (this.persistent && (migrated || JSON.stringify(data) !== JSON.stringify(before)))
      this.storage.save(migrated ? null : before, data)
    this.data = data
    return this.data!
  }

  private empty(): Record {
    const now = new Date().toISOString()
    return { id: randomUUID(), title: '新会话', createdAt: now, updatedAt: now, messages: [] }
  }

  private commit(data: Database): void {
    if (this.persistent) this.storage.save(this.data, data)
    this.data = data
  }

  private update(action: (db: Database, current: Record) => void): ConversationSnapshot {
    const next = structuredClone(this.load())
    action(
      next,
      next.sessions.find((session) => session.id === next.activeSessionId)!
    )
    this.commit(next)
    return this.snapshot()
  }

  snapshot(beforeSequence?: unknown): ConversationSnapshot {
    const db = this.load()
    if (
      beforeSequence !== undefined &&
      (!Number.isSafeInteger(beforeSequence) || (beforeSequence as number) <= 0)
    )
      throw new ChatError('INVALID_INPUT', '历史分页位置无效。')
    const all = db.sessions.find((session) => session.id === db.activeSessionId)!.messages
    const end =
      beforeSequence === undefined
        ? all.length
        : all.findIndex((message) => message.sequence! >= (beforeSequence as number))
    const stop = end < 0 ? all.length : end
    const start = Math.max(0, stop - HISTORY_PAGE_SIZE)
    const messages = all.slice(start, stop)
    return structuredClone({
      companionId: db.companionId,
      primarySessionId: db.primarySessionId,
      hasMore: start > 0,
      oldestSequence: messages[0]?.sequence ?? null,
      sessions: db.sessions.map(({ id, title, createdAt, updatedAt }) => ({
        id,
        title,
        createdAt,
        updatedAt
      })),
      activeSessionId: db.activeSessionId,
      messages,
      sending: false
    })
  }

  page(sessionId: unknown, beforeSequence: unknown): ConversationSnapshot {
    if (
      !uuid(sessionId) ||
      sessionId !== this.load().activeSessionId ||
      beforeSequence === undefined
    )
      throw new ChatError('INVALID_INPUT', '请读取当前会话的有效历史位置。')
    return this.snapshot(beforeSequence)
  }

  create(): ConversationSnapshot {
    return this.update((db) => {
      const session = this.empty()
      db.sessions.push(session)
      db.activeSessionId = session.id
    })
  }

  select(id: unknown): ConversationSnapshot {
    if (!uuid(id)) throw new ChatError('INVALID_INPUT', '请选择有效的会话。')
    return this.update((db) => {
      if (!db.sessions.some((session) => session.id === id))
        throw new ChatError('INVALID_INPUT', '会话不存在，请重新加载。')
      db.activeSessionId = id
    })
  }

  remove(id: unknown): ConversationSnapshot {
    if (!uuid(id)) throw new ChatError('INVALID_INPUT', '请选择有效的会话。')
    return this.update((db) => {
      const index = db.sessions.findIndex((session) => session.id === id)
      if (index < 0) throw new ChatError('INVALID_INPUT', '会话不存在，请重新加载。')
      db.sessions.splice(index, 1)
      if (!db.sessions.length) db.sessions.push(this.empty())
      if (db.activeSessionId === id)
        db.activeSessionId = db.sessions[Math.min(index, db.sessions.length - 1)].id
      if (db.primarySessionId === id) db.primarySessionId = db.activeSessionId
    })
  }

  memoryMessages(): ConversationMessage[] {
    return this.load()
      .sessions.flatMap((session) =>
        session.messages.filter(
          (message, index, messages) =>
            message.role === 'user' &&
            !message.failed &&
            !message.pending &&
            messages[index + 1]?.role === 'assistant' &&
            !messages[index + 1].failed &&
            !messages[index + 1].pending &&
            !messages[index + 1].mock
        )
      )
      .map((message) => structuredClone(message))
  }

  contextMessages(includeMock = false): ConversationMessage[] {
    const db = this.load()
    const all = db.sessions.find((session) => session.id === db.activeSessionId)!.messages
    const result: ConversationMessage[] = []
    for (let i = 0; i < all.length - 1; i++) {
      if (
        all[i].role === 'user' &&
        !all[i].failed &&
        !all[i].pending &&
        all[i + 1].role === 'assistant' &&
        !all[i + 1].failed &&
        !all[i + 1].pending &&
        (includeMock || !all[i + 1].mock)
      ) {
        result.push(all[i], all[++i])
      }
    }
    return structuredClone(result)
  }

  begin(text: string): string {
    const id = randomUUID()
    this.update((_db, session) => {
      const now = new Date().toISOString()
      if (!session.messages.length) session.title = text.replace(/\s+/g, ' ').slice(0, 40)
      session.updatedAt = now
      session.messages.push({
        id,
        sessionId: session.id,
        role: 'user',
        content: text,
        createdAt: now,
        pending: true,
        sequence: (session.messages.at(-1)?.sequence ?? 0) + 1
      })
    })
    return id
  }

  attachSearch(id: string, evidence: SearchEvidence): void {
    if (!isSearchEvidence(evidence))
      throw new ChatError('SEARCH', '网页来源格式不正确，未作为搜索成功保存。')
    this.update((_db, session) => {
      const message = session.messages.find(
        (item) => item.id === id && item.role === 'user' && item.pending
      )
      if (!message) throw new Error('Missing pending message')
      message.search = evidence
    })
  }

  source(sessionId: unknown, messageId: unknown, id: unknown): string {
    if (
      !uuid(sessionId) ||
      !uuid(messageId) ||
      !Number.isInteger(id) ||
      (id as number) < 1 ||
      (id as number) > 5
    )
      throw new ChatError('INVALID_INPUT', '请选择当前消息中的有效来源。')
    const db = this.load()
    if (db.activeSessionId !== sessionId)
      throw new ChatError('INVALID_INPUT', '请在当前会话中打开来源。')
    const url = db.sessions
      .find((session) => session.id === db.activeSessionId)!
      .messages.find((message) => message.id === messageId)
      ?.search?.sources.find((source) => source.id === id)?.url
    if (!url || !sourceUrl(url))
      throw new ChatError('INVALID_INPUT', '来源不存在或不是可打开的网页链接。')
    return url
  }

  finish(id: string, reply?: ChatReply): void {
    this.update((_db, session) => {
      const user = session.messages.find((message) => message.id === id)
      if (!user?.pending) throw new Error('Missing pending message')
      delete user.pending
      user.failed = !reply
      session.updatedAt = new Date().toISOString()
      if (reply)
        session.messages.push({
          id: randomUUID(),
          sessionId: session.id,
          role: 'assistant',
          createdAt: session.updatedAt,
          sequence: (session.messages.at(-1)?.sequence ?? 0) + 1,
          content: reply.content,
          mock: reply.mock,
          truncated: reply.truncated,
          ...(reply.finishReason ? { finishReason: reply.finishReason } : {})
        })
    })
  }
}
