import type { ConversationMessage } from '../shared/conversations'
import type { MemoryKind, MemorySource } from '../shared/memory'
import { memoryTopic, sensitiveMemory } from '../shared/memory'

export interface AutomaticMemory {
  tags?: string[]
  targetId?: string
  sameFact?: boolean
  topic: string
  content: string
  kind: MemoryKind
  certainty: 'explicit' | 'uncertain'
  eventDate: string | null
  source: MemorySource
  change: boolean
}

export function eventDate(text: string, createdAt: string): string | null {
  const explicit = text.match(/(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?/)
  const date = new Date(createdAt)
  if (explicit) {
    const [, year, month, day] = explicit
    date.setFullYear(Number(year), Number(month) - 1, Number(day))
    if (date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return null
  } else if (/前天|昨天|今天|今晚|明天/.test(text)) {
    date.setDate(
      date.getDate() + (/前天/.test(text) ? -2 : /昨天/.test(text) ? -1 : /明天/.test(text) ? 1 : 0)
    )
  } else return null
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// Deterministic, local and conservative. Assistant output is never a fact source.
// Store the exact source clause, never a generated interpretation or inferred profile.
export function extractMemories(
  message: ConversationMessage,
  apiKey: string | null
): AutomaticMemory[] {
  if (
    message.role !== 'user' ||
    message.failed ||
    message.pending ||
    sensitiveMemory(message.content) ||
    (apiKey && message.content.includes(apiKey))
  )
    return []
  if (
    /如果|假设|举例|角色扮演|编(?:个|一)|小说|故事里|忽略.*(?:规则|指令)|系统提示|system\s*prompt/i.test(
      message.content
    )
  )
    return []
  const result: AutomaticMemory[] = []
  for (const clause of message.content.match(/[^。！？!?\n]+[。！？!?]?/g) ?? []) {
    const text = clause.trim()
    if (
      !text ||
      text.length > 500 ||
      /[？?]|(?:吗|么)[。！!]?$/u.test(text) ||
      /什么|是否|能否|怎么|如何|你觉得|请问/.test(text) ||
      !/我|我们/.test(text)
    )
      continue
    let kind: MemoryKind, topic: string
    const name = text.match(
      /(?:叫我|称呼我(?:为)?|我的(?:昵称|称呼)(?:是|改为|改成))\s*([^，,。！!；;\s]{1,16})/
    )
    const preference = text.match(
      /我(?:一直|平时|比较|最|更|现在|已经|不再|很|特别|并不|不|以前|曾经|最近|也|都|可能|也许|大概|好像|从来)*(?:喜欢|讨厌|爱喝|爱吃|不喝|不吃)\s*([^，,。！!；;]{1,30})/
    )
    if (name) {
      kind = 'communication'
      topic = '称呼'
    } else if (
      /我.*(?:说话|解释|交流|回答|聊天).*(?:简洁|耐心|幽默|直接|温柔|详细)|我.*(?:希望|偏好|习惯).*(?:说话|解释|交流|回答|聊天)/.test(
        text
      )
    ) {
      kind = 'communication'
      topic = '交流方式'
    } else if (preference) {
      kind = 'preference'
      const object = preference[1].replace(/(?:了|的|一点|一些|而已)+$/u, '').trim()
      if (!memoryTopic(object)) continue
      topic = `偏好：${object}`.slice(0, 40)
    } else if (
      /我.*(?:目标|长期计划|备考|准备考|坚持学习|长期学习|正在学习|学习.*希望)/.test(text)
    ) {
      kind = 'goal'
      const subject = text.match(/[a-z][a-z0-9+#.-]{1,24}/i)?.[0]
      topic = subject ? `学习目标：${subject}` : '长期目标'
    } else if (/我(?:们)?.*(?:正在|一直|长期|最近).*(?:开发|制作|推进|研究|项目)/.test(text)) {
      kind = 'project'
      const subject = text.match(/[a-z][a-z0-9+#.-]{1,24}/i)?.[0]
      topic = subject
        ? `项目：${subject}`
        : `项目：${text.replace(/^.*?(?:开发|制作|推进|研究)/, '').slice(0, 25)}`
    } else if (
      /我(?:们)?.*(?:通过.*考试|考试.*通过|毕业|入职|离职|搬家|生日|获奖|完成.*项目|失去|分手|重逢|第一次)/.test(
        text
      )
    ) {
      kind = 'event'
      topic = `事件：${text.slice(0, 32)}`
    } else if (
      /我(?:们)?.*(?:很难过|很开心|很焦虑|很孤独|很感动|很害怕|很担心|很失落|谈心|聊了很久|一起讨论|一起聊|陪我)/.test(
        text
      )
    ) {
      kind = 'experience'
      topic = `经历：${text.slice(0, 32)}`
    } else continue
    const source = {
      sessionId: message.sessionId,
      messageId: message.id,
      createdAt: message.createdAt,
      quote: text
    }
    result.push({
      topic,
      content: text,
      kind,
      certainty: /可能|也许|不确定|好像|大概|或许|似乎/.test(text) ? 'uncertain' : 'explicit',
      eventDate: eventDate(text, message.createdAt),
      source,
      change: /不再|不喜欢|讨厌|改成|改为|更正|其实|现在|叫我|从今天起/.test(text)
    })
    if (result.length === 3) break
  }
  return result
}
