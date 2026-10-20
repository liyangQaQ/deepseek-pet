import { useState } from 'react'
import type { ChatConfig } from '../../../shared/chat'
import type { useChat } from '../hooks/useChat'

export function ChatSettings({ chat }: { chat: ReturnType<typeof useChat> }): React.JSX.Element {
  const [draft, setDraft] = useState<ChatConfig | null>(null)
  const [key, setKey] = useState('')
  const [notice, setNotice] = useState('')
  const config = draft ?? chat.status?.config
  const disabled = chat.pending || chat.sending
  if (!config) return <p className="settings-note">{chat.error || '正在读取聊天配置…'}</p>
  return (
    <div className="chat-settings">
      <h2>模型连接</h2>
      <fieldset disabled={disabled}>
        <label>
          API 基础地址
          <input
            aria-label="API 基础地址"
            type="url"
            value={config.baseUrl}
            onChange={(event) => {
              setDraft({ ...config, baseUrl: event.target.value, contextTokens: undefined })
              setNotice('')
            }}
          />
        </label>
        <label>
          模型名称
          <input
            aria-label="模型名称"
            value={config.model}
            maxLength={100}
            onChange={(event) => {
              setDraft({ ...config, model: event.target.value, contextTokens: undefined })
              setNotice('')
            }}
          />
        </label>
        <button
          type="button"
          className="chat-action"
          onClick={async () => {
            if (
              await chat.configure({
                ...chat.status!.config,
                baseUrl: config.baseUrl,
                model: config.model,
                mockMode: false,
                contextTokens: config.contextTokens
              })
            ) {
              setDraft(null)
              setNotice('已保存。')
            }
          }}
        >
          保存聊天配置
        </button>
        <section className="settings-credentials" aria-labelledby="credentials-heading">
          <h2 id="credentials-heading">凭证</h2>
          <label>
            API Key（不回显）
            <input
              aria-label="API Key"
              type="password"
              value={key}
              autoComplete="off"
              spellCheck={false}
              placeholder={chat.status?.hasKey ? '已配置；填写可替换' : '粘贴你的 API Key'}
              onChange={(event) => {
                setKey(event.target.value)
                setNotice('')
              }}
              maxLength={256}
            />
          </label>
          {draft !== null && (
            <p className="settings-note">请先保存聊天配置，再保存该地址对应的密钥。</p>
          )}
          <div className="credential-actions">
            <button
              type="button"
              className="chat-action"
              disabled={!key.trim() || draft !== null}
              onClick={async () => {
                const submitted = key
                setKey('')
                if (await chat.saveKey(submitted)) setNotice('密钥已保存，可返回聊天测试连接。')
              }}
            >
              加密保存密钥
            </button>
            <button
              type="button"
              className="chat-action"
              onClick={async () => {
                setKey('')
                if (await chat.removeKey()) setNotice('已移除保存的密钥。')
              }}
            >
              移除密钥
            </button>
          </div>
        </section>
      </fieldset>
      <p
        className={`settings-status${chat.error || chat.status?.credentialError ? ' is-error' : ''}`}
        role="status"
      >
        {(chat.pending ? '正在保存…' : '') ||
          chat.error ||
          notice ||
          chat.status?.credentialError ||
          (chat.status?.hasKey ? '密钥已保存。' : '尚未配置密钥。')}
      </p>
    </div>
  )
}
