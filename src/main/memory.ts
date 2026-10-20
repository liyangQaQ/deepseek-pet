import { app } from 'electron'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { atomicWrite } from './chat-storage'
import { ChatError } from './deepseek'
import {
  MEMORY_LIMIT,
  MEMORY_CONTEXT_LIMIT,
  memoryText,
  memoryTopic,
  memoryScore,
  memoryDateScore,
  sensitiveMemory
} from '../shared/memory'
import type { MemoryDraft, MemoryItem, MemorySnapshot } from '../shared/memory'
import type { MemorySource } from '../shared/memory'
import type { ConversationMessage } from '../shared/conversations'
import { extractMemories } from './memory-extraction'
import type { AutomaticMemory } from './memory-extraction'

interface MemoryDatabase extends MemorySnapshot {
  cursors: Record<string, number>
  blocked: string[]
}
const fingerprint = (text: string): string =>
  createHash('sha256').update(memoryTopic(text)).digest('hex')
const nowAfter = (before?: string): string =>
  new Date(Math.max(Date.now(), before ? Date.parse(before) + 1 : 0)).toISOString()
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))
const sourceValid = (source: MemorySource): boolean =>
  Boolean(
    source &&
    keys(source, ['sessionId', 'messageId', 'createdAt', 'quote']) &&
    uuid(source.sessionId) &&
    uuid(source.messageId) &&
    timestamp(source.createdAt) &&
    memoryText(source.quote, 500)
  )
const empty = (enabled = true): MemoryDatabase => ({
  version: 2,
  enabled,
  items: [],
  organizer: { mode: 'local', lastRunAt: null, error: null },
  cursors: {},
  blocked: []
})

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
const keys = (value: object, allowed: string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key))

export class Memories {
  private file(): string {
    return join(app.getPath('userData'), 'memories.json')
  }
  // Reload on every operation: deleted/disabled data is never held in a retrieval cache.
  private database(): MemoryDatabase {
    try {
      if (statSync(this.file()).size > 24 * 1024 * 1024) throw new Error('Oversized memory file')
      let data = JSON.parse(readFileSync(this.file(), 'utf8')) as MemoryDatabase
      const legacy = (data as { version: number })?.version === 1
      if (legacy) {
        if (
          !keys(data, ['version', 'enabled', 'items']) ||
          typeof data.enabled !== 'boolean' ||
          !Array.isArray(data.items)
        )
          throw new Error('Invalid legacy memory')
        // Migration must preserve an explicit privacy choice, including a paused v1 store.
        data = {
          ...empty(data.enabled),
          items: data.items.map((item) => ({
            ...item,
            kind: 'fact',
            origin: 'manual',
            certainty: 'explicit',
            eventDate: null,
            sources: [],
            revisions: [],
            relatedIds: []
          }))
        }
      }
      if (
        !data ||
        !keys(data, ['version', 'enabled', 'items', 'organizer', 'cursors', 'blocked']) ||
        data.version !== 2 ||
        typeof data.enabled !== 'boolean' ||
        !Array.isArray(data.items) ||
        data.items.length > MEMORY_LIMIT
      )
        throw new Error('Invalid memory file')
      if (
        !data.organizer ||
        !keys(data.organizer, ['mode', 'lastRunAt', 'error']) ||
        data.organizer.mode !== 'local' ||
        (data.organizer.lastRunAt !== null && !timestamp(data.organizer.lastRunAt)) ||
        (data.organizer.error !== null && typeof data.organizer.error !== 'string') ||
        !data.cursors ||
        Array.isArray(data.cursors) ||
        typeof data.cursors !== 'object' ||
        Object.entries(data.cursors).some(
          ([id, cursor]) => !uuid(id) || !Number.isSafeInteger(cursor) || cursor < 0
        ) ||
        !Array.isArray(data.blocked) ||
        data.blocked.some((value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
      )
        throw new Error('Invalid memory organizer')
      const ids = new Set(),
        topics = new Set()
      for (const item of data.items) {
        if (
          !item ||
          !keys(item, [
            'id',
            'topic',
            'content',
            'allowed',
            'needsReview',
            'createdAt',
            'updatedAt',
            'kind',
            'origin',
            'certainty',
            'eventDate',
            'sources',
            'revisions',
            'relatedIds',
            'suggestedUpdate',
            'tags'
          ]) ||
          (item.tags !== undefined &&
            (!Array.isArray(item.tags) ||
              item.tags.length > 12 ||
              item.tags.some((tag) => !memoryText(tag, 24)))) ||
          !uuid(item.id) ||
          ids.has(item.id) ||
          typeof item.allowed !== 'boolean' ||
          typeof item.needsReview !== 'boolean' ||
          typeof item.createdAt !== 'string' ||
          typeof item.updatedAt !== 'string' ||
          !Number.isFinite(Date.parse(item.createdAt)) ||
          !Number.isFinite(Date.parse(item.updatedAt))
        )
          throw new Error('Invalid memory')
        memoryText(item.topic, 40)
        memoryText(item.content, 500)
        if (
          ![
            'fact',
            'preference',
            'communication',
            'goal',
            'project',
            'event',
            'experience'
          ].includes(item.kind) ||
          !['manual', 'automatic'].includes(item.origin) ||
          !['explicit', 'uncertain'].includes(item.certainty) ||
          (item.eventDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(item.eventDate)) ||
          !Array.isArray(item.sources) ||
          !item.sources.every(sourceValid) ||
          !Array.isArray(item.relatedIds) ||
          !item.relatedIds.every(uuid) ||
          !Array.isArray(item.revisions) ||
          !item.revisions.every(
            (revision) =>
              revision &&
              keys(revision, ['content', 'changedAt', 'source']) &&
              memoryText(revision.content, 500) &&
              timestamp(revision.changedAt) &&
              (revision.source === null || sourceValid(revision.source))
          ) ||
          (item.suggestedUpdate !== undefined &&
            (!keys(item.suggestedUpdate, ['content', 'source']) ||
              !memoryText(item.suggestedUpdate.content, 500) ||
              !sourceValid(item.suggestedUpdate.source)))
        )
          throw new Error('Invalid memory metadata')
        const topic = memoryTopic(item.topic)
        if (!topic || topics.has(topic)) throw new Error('Duplicate memory topic')
        ids.add(item.id)
        topics.add(topic)
      }
      if (legacy) this.write(data)
      return data
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty()
      throw new ChatError('STORAGE', '长期记忆无法读取，原文件已保留；请检查磁盘权限或文件格式。')
    }
  }
  snapshot(): MemorySnapshot {
    const data = this.database()
    return { version: 2, enabled: data.enabled, items: data.items, organizer: data.organizer }
  }
  private write(data: MemoryDatabase): MemorySnapshot {
    const serialized = JSON.stringify(data, null, 2)
    if (data.items.length > MEMORY_LIMIT || Buffer.byteLength(serialized) > 24 * 1024 * 1024)
      throw new ChatError(
        'STORAGE',
        '长期记忆空间已达本版上限，原数据已保留；可先备份，再到设置的隐私与数据中清除。'
      )
    atomicWrite('memories.json', serialized)
    return {
      version: data.version,
      enabled: data.enabled,
      items: data.items,
      organizer: data.organizer
    }
  }
  enable(value: unknown, messages: ConversationMessage[] = []): MemorySnapshot {
    if (typeof value !== 'boolean') throw new ChatError('INVALID_INPUT', '记忆开关必须是布尔值。')
    const data = this.database()
    if (!value)
      for (const message of messages)
        data.cursors[message.sessionId] = Math.max(
          data.cursors[message.sessionId] ?? 0,
          message.sequence ?? 0
        )
    return this.write({ ...data, enabled: value })
  }
  save(value: unknown, apiKey: string | null): MemorySnapshot {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !keys(value, ['id', 'topic', 'content', 'allowed', 'expectedUpdatedAt'])
    )
      throw new ChatError('INVALID_INPUT', '记忆格式不正确。')
    const input = value as MemoryDraft
    let topic: string, content: string
    try {
      topic = memoryText(input.topic, 40)
      content = memoryText(input.content, 500)
    } catch {
      throw new ChatError('INVALID_INPUT', '主题需 1–40 字，内容需 1–500 字，不能包含控制字符。')
    }
    if (!memoryTopic(topic) || typeof input.allowed !== 'boolean')
      throw new ChatError('INVALID_INPUT', '请填写有效主题和允许使用开关。')
    if (
      sensitiveMemory(`${topic} ${content}`) ||
      (apiKey && `${topic} ${content}`.includes(apiKey))
    )
      throw new ChatError('INVALID_INPUT', '记忆疑似包含凭证或敏感信息，未保存。请移除相关内容。')
    const data = this.database()
    const existing =
      input.id === undefined ? undefined : data.items.find((item) => item.id === input.id)
    if (input.id !== undefined && (!uuid(input.id) || !existing))
      throw new ChatError('INVALID_INPUT', '记忆不存在，请重新加载。')
    if (existing && input.expectedUpdatedAt !== existing.updatedAt)
      throw new ChatError('CONFLICT', '该记忆已变化，请重新打开后核对。')
    if (
      data.items.some(
        (item) =>
          item.id !== input.id &&
          (memoryTopic(item.topic) === memoryTopic(topic) ||
            memoryTopic(item.content) === memoryTopic(content))
      )
    )
      throw new ChatError(
        'CONFLICT',
        '已有同主题或相同内容的记忆，请编辑原条目并确认替换，不能重复新增。'
      )
    if (!existing && data.items.length >= MEMORY_LIMIT)
      throw new ChatError('INVALID_INPUT', `最多保存 ${MEMORY_LIMIT} 条记忆，请先整理。`)
    const now = new Date(
      Math.max(Date.now(), existing ? Date.parse(existing.updatedAt) + 1 : 0)
    ).toISOString()
    const next: MemoryItem = {
      id: existing?.id ?? randomUUID(),
      topic,
      content,
      allowed: input.allowed,
      needsReview: false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      kind: existing?.kind ?? 'fact',
      origin: 'manual',
      certainty: 'explicit',
      eventDate: existing?.eventDate ?? null,
      sources: existing?.sources ?? [],
      revisions: existing
        ? [...existing.revisions, { content: existing.content, changedAt: now, source: null }]
        : [],
      relatedIds: existing?.relatedIds ?? []
    }
    if (existing) data.items[data.items.indexOf(existing)] = next
    else data.items.push(next)
    return this.write(data)
  }
  remove(id: unknown): MemorySnapshot {
    const data = this.database()
    if (!uuid(id) || !data.items.some((item) => item.id === id))
      throw new ChatError('INVALID_INPUT', '记忆不存在，请重新加载。')
    const removed = data.items.find((item) => item.id === id)!
    data.blocked = [
      ...new Set([
        ...data.blocked,
        fingerprint(removed.content),
        ...removed.sources.map((source) => fingerprint(source.quote)),
        ...removed.revisions.map((revision) => fingerprint(revision.content)),
        ...(removed.suggestedUpdate ? [fingerprint(removed.suggestedUpdate.content)] : [])
      ])
    ]
    data.items = data.items
      .filter((item) => item.id !== id)
      .map((item) => ({ ...item, relatedIds: item.relatedIds.filter((related) => related !== id) }))
    return this.write(data)
  }
  clear(messages: ConversationMessage[] = []): MemorySnapshot {
    // Explicit user action can clear even a corrupt file. Disable as well as removing all items.
    let data: MemoryDatabase
    try {
      data = this.database()
    } catch {
      data = empty()
    }
    for (const message of messages)
      data.cursors[message.sessionId] = Math.max(
        data.cursors[message.sessionId] ?? 0,
        message.sequence ?? 0
      )
    return this.write({
      ...empty(false),
      cursors: data.cursors,
      blocked: [
        ...new Set([
          ...data.blocked,
          ...data.items.flatMap((item) => [
            fingerprint(item.content),
            ...item.sources.map((source) => fingerprint(source.quote)),
            ...item.revisions.map((revision) => fingerprint(revision.content)),
            ...(item.suggestedUpdate ? [fingerprint(item.suggestedUpdate.content)] : [])
          ])
        ])
      ]
    })
  }
  organize(
    messages: ConversationMessage[],
    apiKey: string | null,
    semantic?: AutomaticMemory[]
  ): void {
    const data = this.database()
    const pending = messages
      .filter((message) =>
        semantic
          ? semantic.some((candidate) => candidate.source.messageId === message.id)
          : (message.sequence ?? 0) > (data.cursors[message.sessionId] ?? 0)
      )
      .sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) ||
          a.sessionId.localeCompare(b.sessionId) ||
          a.sequence! - b.sequence!
      )
    if (!pending.length) return
    if (!data.enabled) {
      if (semantic) return
      // Pausing is a privacy choice: remember the position, never backfill paused chats.
      for (const message of pending)
        data.cursors[message.sessionId] = Math.max(
          data.cursors[message.sessionId] ?? 0,
          message.sequence ?? 0
        )
      this.write(data)
      return
    }
    const touched = new Set<string>()
    for (const message of pending) {
      for (const candidate of semantic
        ? semantic.filter((candidate) => candidate.source.messageId === message.id)
        : extractMemories(message, apiKey)) {
        if (semantic && !this.summaryFilter()(candidate.content)) continue
        if (data.blocked.includes(fingerprint(candidate.content))) continue
        const dated = candidate.kind === 'event' || candidate.kind === 'experience'
        const date = candidate.eventDate ?? candidate.source.createdAt.slice(0, 10)
        if (dated)
          candidate.topic =
            `${candidate.kind === 'event' ? '事件' : '经历'}：${date}：${candidate.content.slice(0, 14)}：${fingerprint(candidate.content).slice(0, 5)}`.slice(
              0,
              40
            )
        const requestedTarget = candidate.targetId
          ? data.items.find((item) => item.id === candidate.targetId)
          : undefined
        if (candidate.targetId && !requestedTarget) continue
        // A semantic target cannot collapse separate dated occurrences, even with relation=same.
        const target =
          requestedTarget &&
          (!dated ||
            (requestedTarget.eventDate ?? requestedTarget.sources[0]?.createdAt.slice(0, 10)) ===
              date)
            ? requestedTarget
            : undefined
        const same =
          (candidate.sameFact ? target : undefined) ??
          data.items.find(
            (item) =>
              memoryTopic(item.content) === memoryTopic(candidate.content) &&
              (!dated || (item.eventDate ?? item.sources[0]?.createdAt.slice(0, 10)) === date)
          )
        const existing =
          same ??
          target ??
          data.items.find((item) => memoryTopic(item.topic) === memoryTopic(candidate.topic))
        // Source chronology, not array order or background completion time, governs every branch.
        // Include unresolved suggestions so a late result cannot replace a newer real conflict.
        const latest = existing?.sources.reduce<MemorySource | undefined>(
          (latest, source) =>
            !latest || Date.parse(source.createdAt) > Date.parse(latest.createdAt)
              ? source
              : latest,
          undefined
        )
        const newestAt = Math.max(
          latest ? Date.parse(latest.createdAt) : -Infinity,
          existing?.suggestedUpdate
            ? Date.parse(existing.suggestedUpdate.source.createdAt)
            : -Infinity,
          existing?.origin === 'manual'
            ? Math.max(
                Date.parse(existing.createdAt),
                ...existing.revisions
                  .filter((revision) => revision.source === null)
                  .map((revision) => Date.parse(revision.changedAt))
              )
            : -Infinity
        )
        if (existing && Date.parse(candidate.source.createdAt) < newestAt) continue
        if (same) {
          const newSource = !same.sources.some(
            (source) => source.messageId === message.id && source.quote === candidate.content
          )
          const tags = [...new Set([...(same.tags ?? []), ...(candidate.tags ?? [])])].slice(0, 12)
          const confirmsCurrent =
            candidate.certainty === 'explicit' &&
            memoryTopic(candidate.content) === memoryTopic(same.content) &&
            same.suggestedUpdate &&
            Date.parse(candidate.source.createdAt) >
              Date.parse(same.suggestedUpdate.source.createdAt)
          if (
            same.allowed &&
            (newSource ||
              confirmsCurrent ||
              JSON.stringify(tags) !== JSON.stringify(same.tags ?? []))
          ) {
            if (confirmsCurrent) {
              same.needsReview = false
              delete same.suggestedUpdate
            }
            if (newSource) same.sources.push(candidate.source)
            if (candidate.tags) same.tags = tags
            same.updatedAt = nowAfter(same.updatedAt)
            touched.add(same.id)
          }
          continue
        }
        if (existing) {
          if (!existing.allowed) continue
          touched.add(existing.id)
          if (candidate.certainty === 'uncertain') {
            existing.needsReview = true
            existing.suggestedUpdate = { content: candidate.content, source: candidate.source }
            existing.updatedAt = nowAfter(existing.updatedAt)
            continue
          }
          const now = nowAfter(existing.updatedAt)
          existing.revisions.push({
            content: existing.content,
            changedAt: now,
            source: latest ?? null
          })
          existing.content = candidate.content
          existing.tags = [...new Set([...(existing.tags ?? []), ...(candidate.tags ?? [])])].slice(
            0,
            12
          )
          existing.sources.push(candidate.source)
          existing.certainty = candidate.certainty
          existing.eventDate = candidate.eventDate
          existing.needsReview = false
          delete existing.suggestedUpdate
          existing.updatedAt = now
          continue
        }
        // Different keys are not evidence of a contradiction. Semantic extraction can target
        // a known fact explicitly; lexical overlap alone must not suspend unrelated memories.
        const now = nowAfter()
        const id = randomUUID()
        touched.add(id)
        data.items.push({
          ...(candidate.tags ? { tags: candidate.tags } : {}),
          id,
          topic: candidate.topic,
          content: candidate.content,
          allowed: true,
          needsReview: false,
          createdAt: now,
          updatedAt: now,
          kind: candidate.kind,
          origin: 'automatic',
          certainty: candidate.certainty,
          eventDate: candidate.eventDate,
          sources: [candidate.source],
          revisions: [],
          relatedIds: []
        })
      }
      data.cursors[message.sessionId] = Math.max(
        data.cursors[message.sessionId] ?? 0,
        message.sequence ?? 0
      )
    }
    for (const item of data.items.filter((item) => touched.has(item.id))) {
      item.relatedIds = data.items
        .filter((other) => other.id !== item.id)
        .map((other) => ({
          id: other.id,
          score: memoryScore(other, `${item.topic} ${item.content}`)
        }))
        .filter((other) => other.score >= 3)
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
        .slice(0, 5)
        .map((other) => other.id)
      for (const id of item.relatedIds) {
        const related = data.items.find((other) => other.id === id)!
        if (!related.relatedIds.includes(item.id))
          related.relatedIds = [...related.relatedIds, item.id].slice(-5)
      }
    }
    data.organizer = {
      mode: 'local',
      lastRunAt: nowAfter(data.organizer.lastRunAt ?? undefined),
      error: null
    }
    this.write(data)
  }
  preview(text: string, recentUserText: string): MemoryItem[] {
    return this.retrieve(text, recentUserText)
  }
  retrieve(text: string, recentUserText: string, manualOnly = false): MemoryItem[] {
    const data = this.database()
    if (!data.enabled) return []
    // Current input can supersede old facts in this request without becoming a durable source.
    // Use the same conservative fact keys as collection, never lexical overlap of whole messages.
    const current = extractMemories(
      {
        id: randomUUID(),
        sessionId: randomUUID(),
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
        sequence: 1
      },
      null
    ).filter((candidate) => candidate.certainty === 'explicit')
    const ranked = data.items
      .filter(
        (item) =>
          item.allowed &&
          !item.needsReview &&
          item.certainty === 'explicit' &&
          !current.some(
            (candidate) =>
              memoryTopic(candidate.topic) === memoryTopic(item.topic) &&
              memoryTopic(candidate.content) !== memoryTopic(item.content)
          ) &&
          (!manualOnly || item.origin === 'manual') &&
          !sensitiveMemory(`${item.topic} ${item.content}`)
      )
      .map((item) => ({
        item,
        score:
          memoryScore(item, text) * 3 +
          memoryScore(item, recentUserText) +
          memoryDateScore(item.eventDate ?? item.sources[0]?.createdAt.slice(0, 10) ?? null, text) *
            3
      }))
      .filter(({ score }) => score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.item.updatedAt.localeCompare(a.item.updatedAt) ||
          a.item.id.localeCompare(b.item.id)
      )
    const selected: MemoryItem[] = []
    let used = 0
    for (const { item } of ranked) {
      const size =
        JSON.stringify({
          id: item.id,
          topic: item.topic,
          content: item.content,
          origin: item.origin,
          eventDate: item.eventDate,
          updatedAt: item.updatedAt
        }).length + 1
      if (used + size > MEMORY_CONTEXT_LIMIT) continue
      selected.push(item)
      used += size
      if (selected.length === 5) break
    }
    return selected
  }

  summaryFilter(): (text: string) => boolean {
    const data = this.database()
    const blocked = new Set(data.blocked)
    return (text) =>
      ![text, ...(text.match(/[^。！？!?\n]+[。！？!?]?/g) ?? [])].some((part) =>
        blocked.has(fingerprint(part.trim()))
      )
  }
}
