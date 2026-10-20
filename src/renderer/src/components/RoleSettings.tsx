import { useState } from 'react'
import type { useChat } from '../hooks/useChat'
import { DEFAULT_ROLE, RELATIONSHIPS, ROLE_FIELDS } from '../../../shared/role'
import {
  DEFAULT_PERSONALITY,
  DEFAULT_REPLY_LENGTH,
  PERSONALITIES,
  REPLY_LENGTHS
} from '../../../shared/personalities'
import type { ChatConfig } from '../../../shared/chat'
import { WindowTitlebar } from './WindowTitlebar'

export function RoleSettings({
  chat,
  onClose
}: {
  chat: ReturnType<typeof useChat>
  onClose: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(() => chat.status?.config)
  const [notice, setNotice] = useState('')
  const disabled = chat.pending || chat.sending
  if (!draft || !chat.status)
    return <p className="settings-note">{chat.error || '正在读取角色配置…'}</p>
  const save = async (next: ChatConfig): Promise<void> => {
    setNotice('')
    // Only commit role preferences; never overwrite endpoint/credential drafts.
    if (
      await chat.configure({
        ...chat.status!.config,
        role: next.role,
        personalityId: next.personalityId,
        replyLength: next.replyLength
      })
    ) {
      setDraft(next)
      setNotice('角色设置已保存，所有会话的后续回复使用同一角色；重启后恢复。')
    }
  }
  return (
    <section
      className="settings-panel role-settings"
      aria-label="角色设置"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !disabled) {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <WindowTitlebar>
        <div>
          <small className="settings-brand">DEEPSEEK PET</small>
          <h1>角色设置</h1>
        </div>
        <button type="button" onClick={onClose} disabled={disabled} aria-label="返回设置">
          返回
        </button>
      </WindowTitlebar>
      <p className="settings-description">塑造你的小伙伴。修改后点击保存；返回会放弃未保存内容。</p>
      <form
        className="chat-settings"
        onSubmit={(event) => {
          event.preventDefault()
          void save(draft)
        }}
      >
        <fieldset disabled={disabled}>
          <label>
            性格预设
            <select
              aria-label="性格预设"
              value={draft.personalityId}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  personalityId: event.target.value as ChatConfig['personalityId']
                })
              }
            >
              {Object.entries(PERSONALITIES).map(([id, item]) => (
                <option key={id} value={id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {Object.entries(ROLE_FIELDS).map(([key, field]) => {
            const name = key as keyof typeof ROLE_FIELDS
            const props = {
              'aria-label': field.label,
              value: draft.role[name],
              maxLength: field.maxLength,
              onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                setDraft({ ...draft, role: { ...draft.role, [name]: event.target.value } })
            }
            return (
              <label key={key}>
                {field.label}
                {name === 'name' ? (
                  <input {...props} required />
                ) : (
                  <textarea
                    {...props}
                    rows={name === 'customInstructions' ? 4 : 2}
                    placeholder={
                      name === 'traits'
                        ? '例如：温柔、活泼、傲娇、理性、幽默；留空沿用预设'
                        : name === 'customInstructions'
                          ? '可选，例如：先给结论，再解释；用生活中的例子。'
                          : undefined
                    }
                  />
                )}
                {name === 'customInstructions' && (
                  <small className="settings-note">
                    额外的回复偏好，会与其他角色设置一起发给模型；留空即可。
                  </small>
                )}
              </label>
            )
          })}
          <label>
            相处模式
            <select
              aria-label="相处模式"
              value={draft.role.relationship}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  role: {
                    ...draft.role,
                    relationship: event.target.value as ChatConfig['role']['relationship']
                  }
                })
              }
            >
              {Object.entries(RELATIONSHIPS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <small className="settings-note">
              决定角色以陪伴、学习搭子等方式与你交流，属于提示词设定。
            </small>
          </label>
          <label>
            回答长度
            <select
              aria-label="回答长度"
              value={draft.replyLength}
              onChange={(event) =>
                setDraft({ ...draft, replyLength: event.target.value as ChatConfig['replyLength'] })
              }
            >
              {Object.entries(REPLY_LENGTHS).map(([id, item]) => (
                <option key={id} value={id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <p className="settings-note">
            角色偏好决定称呼、性格和互动方式，事实回答仍遵守诚实、尊重和安全规则。请勿在自定义指令中填写密钥等敏感信息。
          </p>
          <div className="credential-actions">
            <button className="chat-action" type="submit">
              保存角色设置
            </button>
            <button
              className="chat-action"
              type="button"
              onClick={() =>
                void save({
                  ...chat.status!.config,
                  role: { ...DEFAULT_ROLE },
                  personalityId: DEFAULT_PERSONALITY,
                  replyLength: DEFAULT_REPLY_LENGTH
                })
              }
            >
              恢复默认角色
            </button>
          </div>
        </fieldset>
        <p className={`settings-status${chat.error ? ' is-error' : ''}`} role="status">
          {chat.error ||
            (chat.pending ? '正在保存…' : notice || `当前生效：${chat.status.config.role.name}`)}
        </p>
      </form>
    </section>
  )
}
