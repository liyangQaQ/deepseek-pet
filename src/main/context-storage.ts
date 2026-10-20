import { app } from 'electron'
import { readFileSync, statSync, copyFileSync, constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { atomicWrite } from './chat-storage'
import { ChatError } from './deepseek'
import type { ContextStatus } from '../shared/context'
import { validUsage } from '../shared/context'

export interface SummaryExcerpt {
  messageId: string
  sequence: number
  createdAt: string
  role: 'user' | 'assistant'
  content: string
}
export interface ContextRecord {
  throughSequence: number
  excerpts: SummaryExcerpt[]
  updatedAt: string | null
  noticeAt: number
  noticeSequence: number
  last: { signature: string; rawEstimate: number; status: ContextStatus } | null
}
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const integer = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0
const empty = (): ContextRecord => ({
  throughSequence: 0,
  excerpts: [],
  updatedAt: null,
  noticeAt: 0,
  noticeSequence: 0,
  last: null
})
const ratio = (value: unknown): boolean =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
const statusValid = (status: ContextStatus): boolean =>
  Boolean(
    status &&
    Object.keys(status).every((key) =>
      [
        'sessionId',
        'capacity',
        'capacitySource',
        'inputTokens',
        'outputReserve',
        'ratio',
        'peakRatio',
        'source',
        'breakdown',
        'state',
        'summaryThrough',
        'compactedMessages',
        'notice',
        'usage',
        'error'
      ].includes(key)
    ) &&
    uuid(status.sessionId) &&
    (status.capacity === null ||
      (integer(status.capacity) && status.capacity >= 4096 && status.capacity <= 2000000)) &&
    ['official', 'user', 'unknown'].includes(status.capacitySource) &&
    integer(status.inputTokens) &&
    integer(status.outputReserve) &&
    ratio(status.ratio) &&
    ratio(status.peakRatio) &&
    ['estimate', 'api'].includes(status.source) &&
    status.breakdown &&
    Object.keys(status.breakdown).every((key) =>
      ['system', 'memory', 'summary', 'history', 'input', 'search'].includes(key)
    ) &&
    ['system', 'memory', 'summary', 'history', 'input', 'search'].every((key) =>
      integer(status.breakdown[key])
    ) &&
    ['ready', 'compacted', 'will-compact'].includes(status.state) &&
    integer(status.summaryThrough) &&
    integer(status.compactedMessages) &&
    (status.notice === null ||
      (typeof status.notice === 'string' && status.notice.length <= 1000)) &&
    (status.usage === null || validUsage(status.usage)) &&
    (status.error === undefined ||
      (typeof status.error === 'string' && status.error.length <= 1000))
  )

export class ContextStorage {
  private read(): { version: 1; sessions: Record<string, ContextRecord> } {
    try {
      const path = join(app.getPath('userData'), 'context-state.json')
      if (statSync(path).size > 16 * 1024 * 1024) throw new Error('Context file too large')
      const data = JSON.parse(readFileSync(path, 'utf8'))
      if (
        !data ||
        data.version !== 1 ||
        Object.keys(data).some((key) => !['version', 'sessions'].includes(key)) ||
        !data.sessions ||
        Array.isArray(data.sessions) ||
        typeof data.sessions !== 'object'
      )
        throw new Error('Invalid context state')
      for (const [id, record] of Object.entries(data.sessions) as [string, ContextRecord][]) {
        if (
          !uuid(id) ||
          !record ||
          Object.keys(record).some(
            (key) =>
              ![
                'throughSequence',
                'excerpts',
                'updatedAt',
                'noticeAt',
                'noticeSequence',
                'last'
              ].includes(key)
          ) ||
          !integer(record.throughSequence) ||
          !integer(record.noticeAt) ||
          !integer(record.noticeSequence) ||
          (record.updatedAt !== null &&
            (typeof record.updatedAt !== 'string' ||
              !Number.isFinite(Date.parse(record.updatedAt)))) ||
          !Array.isArray(record.excerpts) ||
          record.excerpts.length > 96
        )
          throw new Error('Invalid context record')
        for (const excerpt of record.excerpts)
          if (
            !excerpt ||
            Object.keys(excerpt).some(
              (key) => !['messageId', 'sequence', 'createdAt', 'role', 'content'].includes(key)
            ) ||
            !uuid(excerpt.messageId) ||
            !integer(excerpt.sequence) ||
            excerpt.sequence > record.throughSequence ||
            !['user', 'assistant'].includes(excerpt.role) ||
            typeof excerpt.content !== 'string' ||
            excerpt.content.length > 260 ||
            typeof excerpt.createdAt !== 'string' ||
            !Number.isFinite(Date.parse(excerpt.createdAt))
          )
            throw new Error('Invalid summary')
        if (
          record.last !== null &&
          (!record.last ||
            Object.keys(record.last).some(
              (key) => !['signature', 'rawEstimate', 'status'].includes(key)
            ) ||
            !/^[a-f0-9]{64}$/.test(record.last.signature) ||
            !integer(record.last.rawEstimate) ||
            !statusValid(record.last.status) ||
            record.last.status.sessionId !== id ||
            !integer(record.last.status.inputTokens) ||
            !integer(record.last.status.outputReserve))
        )
          throw new Error('Invalid context statistics')
      }
      return data
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, sessions: {} }
      throw new ChatError(
        'STORAGE',
        '上下文摘要无法读取，原始聊天和摘要文件已保留。请检查磁盘权限或文件格式。'
      )
    }
  }
  get(id: string): ContextRecord {
    return structuredClone(this.read().sessions[id] ?? empty())
  }
  save(id: string, record: ContextRecord): void {
    if (!uuid(id)) throw new ChatError('INVALID_INPUT', '无效的上下文会话。')
    const data = this.read()
    data.sessions[id] = record
    const serialized = JSON.stringify(data)
    if (Buffer.byteLength(serialized) > 16 * 1024 * 1024)
      throw new ChatError('STORAGE', '摘要存储已达本版上限，原始聊天已保留。')
    atomicWrite('context-state.json', serialized)
  }
  remove(id: string): void {
    const data = this.read()
    if (data.sessions[id]) {
      delete data.sessions[id]
      atomicWrite('context-state.json', JSON.stringify(data))
    }
  }
  rebuild(id: string): void {
    if (!uuid(id)) throw new ChatError('INVALID_INPUT', '无效的上下文会话。')
    let data: { version: 1; sessions: Record<string, ContextRecord> }
    try {
      data = this.read()
    } catch {
      const root = app.getPath('userData')
      copyFileSync(
        join(root, 'context-state.json'),
        join(root, `context-state.recovery-${randomUUID()}.json`),
        constants.COPYFILE_EXCL
      )
      data = { version: 1, sessions: {} }
    }
    const previous = data.sessions[id]
    data.sessions[id] = {
      ...empty(),
      noticeAt: previous?.noticeAt ?? 0,
      noticeSequence: previous?.noticeSequence ?? 0
    }
    atomicWrite('context-state.json', JSON.stringify(data))
  }
}
