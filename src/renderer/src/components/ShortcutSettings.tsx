import { useState } from 'react'
import type { ShortcutConfig } from '../../../shared/shortcuts'
import { useShortcuts } from '../hooks/useShortcuts'
import { DEFAULT_SHORTCUTS } from '../../../shared/shortcuts'

export function ShortcutSettings(): React.JSX.Element {
  const shortcuts = useShortcuts()
  const [edited, setDraft] = useState<ShortcutConfig | null>(null)
  const draft = edited ?? shortcuts.status?.config ?? DEFAULT_SHORTCUTS
  return (
    <section className="settings-group" aria-label="全局快捷键设置">
      <h2>全局快捷键</h2>
      <p className="settings-note">
        点击输入框后按组合键，或输入 Ctrl+Shift+Space。保存后全局生效，重启保留。
      </p>
      <fieldset disabled={shortcuts.pending || !shortcuts.status}>
        {(['petToggle', 'voiceToggle'] as const).map((action) => (
          <label className="settings-row shortcut-row" key={action}>
            {action === 'petToggle' ? '显示 / 隐藏桌宠' : '开始 / 停止语音输入'}
            <input
              aria-label={action === 'petToggle' ? '桌宠显隐快捷键' : '语音输入快捷键'}
              value={draft[action]}
              maxLength={64}
              spellCheck={false}
              onChange={(event) => setDraft({ ...draft, [action]: event.target.value })}
              onKeyDown={(event) => {
                if (event.repeat || (!event.ctrlKey && !event.altKey) || event.metaKey) return
                const key = event.code === 'Space' ? 'Space' : event.key.toUpperCase()
                if (!/^(Space|[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(key)) return
                event.preventDefault()
                setDraft({
                  ...draft,
                  [action]: [
                    event.ctrlKey && 'Control',
                    event.altKey && 'Alt',
                    event.shiftKey && 'Shift',
                    key
                  ]
                    .filter(Boolean)
                    .join('+')
                })
              }}
            />
          </label>
        ))}
        <button type="button" className="chat-action" onClick={() => void shortcuts.save(draft)}>
          保存快捷键 / 重试注册
        </button>
      </fieldset>
      <p
        className={`settings-status${shortcuts.error || shortcuts.status?.error ? ' is-error' : ''}`}
        role="status"
      >
        {shortcuts.pending
          ? '正在保存…'
          : shortcuts.error ||
            shortcuts.status?.error ||
            (shortcuts.status &&
              `显隐：${shortcuts.status.registered.petToggle ? '已注册' : '未注册'}；语音输入：${shortcuts.status.registered.voiceToggle ? '已注册' : '未注册'}`)}
      </p>
      <p className="settings-note" role="status">
        语音快捷键：按一次打开聊天并开始录音，再按一次停止并识别；识别中再按取消。
        也可使用原麦克风按钮。识别结果只追加草稿，仍需手动发送。
      </p>
    </section>
  )
}
