import { app } from 'electron'
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync
} from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { atomicWrite } from './chat-storage'
import type { Conversation, ConversationMessage } from '../shared/conversations'

export interface ConversationDatabase {
  version: 2
  companionId: string
  primarySessionId: string
  activeSessionId: string
  sessions: (Conversation & { messages: ConversationMessage[] })[]
}
type State = Omit<ConversationDatabase, 'sessions'> & { sessions: Conversation[] }
interface Manifest {
  version: 1
  state: State
  segments: { id: string; bytes: number }[]
}
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
const SEGMENT_BYTES = 4 * 1024 * 1024
const BATCH_BYTES = 1024 * 1024

// Append-only message revisions; the atomically replaced manifest commits byte ranges.
// Uncommitted suffixes are never read or overwritten. A failed write rotates next time.
export class ConversationStorage {
  private manifest: Manifest | null = null
  private root(): string {
    return app.getPath('userData')
  }
  private segment(id: string): string {
    return join(this.root(), 'conversation-history', `${id}.jsonl`)
  }

  load(): ConversationDatabase | null {
    const filename = join(this.root(), 'conversation-manifest.json')
    if (!existsSync(filename)) return null
    const manifest = JSON.parse(readFileSync(filename, 'utf8')) as Manifest
    if (
      !manifest ||
      manifest.version !== 1 ||
      !manifest.state ||
      manifest.state.version !== 2 ||
      !Array.isArray(manifest.state.sessions) ||
      !Array.isArray(manifest.segments)
    )
      throw new Error('Invalid archive manifest')
    const messages = new Map<string, Map<string, ConversationMessage>>()
    const segments = new Set<string>()
    for (const segment of manifest.segments) {
      if (
        !segment ||
        !uuid(segment.id) ||
        segments.has(segment.id) ||
        !Number.isSafeInteger(segment.bytes) ||
        segment.bytes <= 0 ||
        segment.bytes > SEGMENT_BYTES + BATCH_BYTES
      )
        throw new Error('Invalid archive segment')
      segments.add(segment.id)
      const raw = readFileSync(this.segment(segment.id))
      if (raw.length < segment.bytes) throw new Error('Truncated committed archive')
      const committed = raw.subarray(0, segment.bytes).toString('utf8')
      if (!committed.endsWith('\n')) throw new Error('Incomplete committed archive')
      for (const line of committed.trimEnd().split('\n')) {
        const envelope = JSON.parse(line) as { payload: string; checksum: string }
        if (typeof envelope.payload !== 'string' || digest(envelope.payload) !== envelope.checksum)
          throw new Error('Invalid archive checksum')
        const changes = JSON.parse(envelope.payload) as ConversationMessage[]
        if (!Array.isArray(changes)) throw new Error('Invalid archive batch')
        for (const message of changes) {
          if (!message || !uuid(message.id) || !uuid(message.sessionId))
            throw new Error('Invalid archive message')
          const session = messages.get(message.sessionId) ?? new Map<string, ConversationMessage>()
          session.set(message.id, message)
          messages.set(message.sessionId, session)
        }
      }
    }
    this.manifest = manifest
    return {
      ...manifest.state,
      sessions: manifest.state.sessions.map((session) => ({
        ...session,
        messages: [...(messages.get(session.id)?.values() ?? [])].sort(
          (a, b) => a.sequence! - b.sequence!
        )
      }))
    }
  }

  save(previous: ConversationDatabase | null, next: ConversationDatabase): void {
    const manifest: Manifest = {
      version: 1,
      state: {
        ...next,
        sessions: next.sessions.map(({ id, title, createdAt, updatedAt }) => ({
          id,
          title,
          createdAt,
          updatedAt
        }))
      },
      segments: structuredClone(this.manifest?.segments ?? [])
    }
    const old = new Map(
      previous?.sessions.flatMap((session) =>
        session.messages.map((message) => [message.id, JSON.stringify(message)] as const)
      ) ?? []
    )
    const changes = next.sessions.flatMap((session) =>
      session.messages.filter((message) => old.get(message.id) !== JSON.stringify(message))
    )
    let batch: ConversationMessage[] = [],
      size = 0
    const flush = (): void => {
      if (!batch.length) return
      const payload = JSON.stringify(batch)
      const record = JSON.stringify({ payload, checksum: digest(payload) }) + '\n'
      const bytes = Buffer.byteLength(record)
      let segment = manifest.segments.at(-1)
      if (
        !segment ||
        segment.bytes + bytes > SEGMENT_BYTES ||
        statSync(this.segment(segment.id)).size !== segment.bytes
      ) {
        segment = { id: randomUUID(), bytes: 0 }
        manifest.segments.push(segment)
      }
      mkdirSync(join(this.root(), 'conversation-history'), { recursive: true })
      const fd = openSync(this.segment(segment.id), 'a', 0o600)
      try {
        appendFileSync(fd, record, 'utf8')
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      segment.bytes += bytes
      batch = []
      size = 0
    }
    for (const message of changes) {
      const bytes = Buffer.byteLength(JSON.stringify(message))
      if (size + bytes > BATCH_BYTES) flush()
      batch.push(message)
      size += bytes
    }
    flush()
    atomicWrite('conversation-manifest.json', JSON.stringify(manifest))
    this.manifest = manifest
  }
}
