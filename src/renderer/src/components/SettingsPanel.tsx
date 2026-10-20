import { useState } from 'react'
import type { PetSettings } from '../../../shared/pet'
import { PET_SIZE_MAX, PET_SIZE_MIN, PET_SIZE_STEP } from '../../../shared/pet'
import { MEMORY_PRIVACY } from '../../../shared/memory'
import { ChatSettings } from './ChatSettings'
import type { useChat } from '../hooks/useChat'
import { ShortcutSettings } from './ShortcutSettings'
import { RoleSettings } from './RoleSettings'
import { WindowTitlebar } from './WindowTitlebar'
import type { useMemories } from '../hooks/useMemories'

interface SettingsPanelProps {
  memories: ReturnType<typeof useMemories>
  chat: ReturnType<typeof useChat>
  settings: PetSettings
  loading: boolean
  pending: boolean
  error: string
  onUpdate: (patch: Partial<PetSettings>) => Promise<void>
  onClose: () => void
}

export function SettingsPanel({
  memories,
  chat,
  settings,
  loading,
  pending,
  error,
  onUpdate,
  onClose
}: SettingsPanelProps): React.JSX.Element {
  const [roleOpen, setRoleOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [privacyNotice, setPrivacyNotice] = useState('')
  const memoryBusy = memories.pending || chat.pending || chat.sending
  if (roleOpen) return <RoleSettings chat={chat} onClose={() => setRoleOpen(false)} />
  return (
    <section
      className="settings-panel"
      aria-label="桌宠设置"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <WindowTitlebar>
        <div>
          <small className="settings-brand">DEEPSEEK PET</small>
          <h1>桌宠设置</h1>
        </div>
        <button type="button" onClick={onClose} autoFocus aria-label="关闭设置">
          完成
        </button>
      </WindowTitlebar>
      <div className="settings-content">
        <section className="settings-group" aria-labelledby="appearance-heading">
          <h2 id="appearance-heading">桌宠外观与行为</h2>
          <p className="settings-note">调整后即时应用并自动保存。</p>
          <fieldset disabled={loading}>
            <div className="settings-size">
              <label htmlFor="pet-size">桌宠大小</label>
              <output htmlFor="pet-size">{settings.size}%</output>
              <input
                id="pet-size"
                type="range"
                min={PET_SIZE_MIN}
                max={PET_SIZE_MAX}
                step={PET_SIZE_STEP}
                value={settings.size}
                aria-valuetext={`${settings.size}%`}
                onChange={(event) => void onUpdate({ size: Number(event.target.value) })}
              />
              <span className="settings-note">更小 · {PET_SIZE_MIN}%</span>
              <span className="settings-note">更大 · {PET_SIZE_MAX}%</span>
            </div>
            <p className="settings-note">连续 2 分钟无有效交互后自动休眠，点击或拖动即可唤醒。</p>
          </fieldset>
          <p className={`settings-status${error ? ' is-error' : ''}`} role="status">
            {error || (loading ? '正在读取设置…' : pending ? '正在保存…' : '设置已同步。')}
          </p>
          {error && !loading && (
            <button type="button" className="chat-action" onClick={() => void onUpdate(settings)}>
              重试保存
            </button>
          )}
        </section>
        <button
          type="button"
          className="settings-navigation"
          aria-label="打开角色设置"
          disabled={!chat.status || chat.pending || chat.sending}
          onClick={() => setRoleOpen(true)}
        >
          <span>角色设置</span>
          <span>
            {chat.status?.config.role.name || '正在读取…'} <span aria-hidden="true">›</span>
          </span>
        </button>
        <ChatSettings chat={chat} />
        <section className="settings-group settings-privacy" aria-labelledby="privacy-heading">
          <h2 id="privacy-heading">隐私与数据</h2>
          <p className="settings-note">长期记忆由应用自动整理，无需手动维护。{MEMORY_PRIVACY}</p>
          {!memories.snapshot && !memories.error && (
            <p className="settings-note">正在读取本机数据状态…</p>
          )}
          {memories.snapshot && !memories.snapshot.enabled && (
            <div className="settings-note">
              <p>自动记忆已暂停，保留此前的隐私选择；不会自动恢复后台整理。</p>
              <button
                type="button"
                className="chat-action secondary"
                disabled={memoryBusy}
                onClick={async () => {
                  setPrivacyNotice('')
                  if (await memories.enable(true)) setPrivacyNotice('已恢复自动记忆。')
                }}
              >
                恢复自动记忆
              </button>
            </div>
          )}
          {memories.snapshot?.enabled && (
            <button
              type="button"
              className="chat-action secondary"
              disabled={memoryBusy}
              onClick={async () => {
                setPrivacyNotice('')
                if (await memories.enable(false))
                  setPrivacyNotice('已暂停自动记忆，已有数据未删除。')
              }}
            >
              暂停自动记忆
            </button>
          )}
          <button
            type="button"
            className="chat-action danger"
            disabled={memoryBusy || (!memories.snapshot && !memories.error)}
            onClick={() => {
              setPrivacyNotice('')
              setConfirmClear(true)
            }}
          >
            清除长期记忆数据
          </button>
          {confirmClear && (
            <div className="settings-confirm" role="group" aria-label="确认清除长期记忆">
              <p>
                清除全部长期记忆并暂停自动记忆，不删除聊天记录。保留删除抑制，避免旧聊天立即重新生成已清除内容。
              </p>
              <div className="credential-actions">
                <button
                  type="button"
                  className="chat-action danger"
                  disabled={memoryBusy}
                  onClick={async () => {
                    if (await memories.clear()) {
                      setConfirmClear(false)
                      setPrivacyNotice('长期记忆已清除并暂停；聊天记录保持不变。')
                    }
                  }}
                >
                  确认清除并暂停
                </button>
                <button
                  type="button"
                  className="chat-action secondary"
                  disabled={memoryBusy}
                  onClick={() => setConfirmClear(false)}
                >
                  取消
                </button>
              </div>
            </div>
          )}
          <p className={`settings-status${memories.error ? ' is-error' : ''}`} role="status">
            {memories.error || (memories.pending ? '正在处理本机数据…' : privacyNotice)}
          </p>
        </section>
        <ShortcutSettings />
      </div>
    </section>
  )
}
