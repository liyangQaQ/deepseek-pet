import { useLayoutEffect, useRef, useState } from 'react'
import { MAX_INPUT_LENGTH, REPLY_NOTICES } from '../../../shared/chat'
import { getPersonality } from '../../../shared/personalities'
import type { useChat } from '../hooks/useChat'
import type { useSpeech } from '../hooks/useSpeech'
import { ContextMeter } from './ContextMeter'
import { WindowTitlebar } from './WindowTitlebar'
import { MessageContent } from './MessageContent'

export function ChatPanel({
  searchEnabled,
  onSearchChange,
  memoryError,
  chat,
  speech,
  input,
  onInputChange,
  onClose,
  onSettings
}: {
  searchEnabled: boolean
  onSearchChange: (enabled: boolean) => void
  memoryError: string
  chat: ReturnType<typeof useChat>
  speech: ReturnType<typeof useSpeech>
  input: string
  onInputChange: (value: string) => void
  onClose: () => void
  onSettings: () => void
}): React.JSX.Element {
  const log = useRef<HTMLDivElement>(null)
  const viewport = useRef<{
    sessionId: string
    firstId?: string
    anchorId?: string
    anchorTop: number
    nearBottom: boolean
  } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const rememberViewport = (): void => {
    const element = log.current
    if (!element) return
    const top = element.getBoundingClientRect().top
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-message-id]')).find(
      (message) => message.getBoundingClientRect().bottom > top
    )
    viewport.current = {
      sessionId: chat.activeSessionId,
      firstId: chat.messages[0]?.id,
      anchorId: anchor?.dataset.messageId,
      anchorTop: anchor ? anchor.getBoundingClientRect().top - top : 0,
      nearBottom: element.scrollHeight - element.scrollTop - element.clientHeight <= 48
    }
  }
  useLayoutEffect(() => {
    const element = log.current
    if (!element) return
    const previous = viewport.current
    const prepended =
      previous?.firstId &&
      previous.firstId !== chat.messages[0]?.id &&
      chat.messages.some((message) => message.id === previous.firstId)
    if (!previous || previous.sessionId !== chat.activeSessionId) {
      element.scrollTop = element.scrollHeight
    } else if (prepended || !previous.nearBottom) {
      const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-message-id]')).find(
        (message) => message.dataset.messageId === previous.anchorId
      )
      if (anchor)
        element.scrollTop +=
          anchor.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          previous.anchorTop
    } else element.scrollTop = element.scrollHeight
    rememberViewport()
  })
  const submit = async (): Promise<void> => {
    if (
      !input.trim() ||
      input.length > MAX_INPUT_LENGTH ||
      chat.sending ||
      chat.pending ||
      speech.busy
    )
      return
    const text = input
    const query = searchEnabled ? text.trim() : undefined
    onInputChange('')
    if (!(await chat.send(text, query))) onInputChange(text)
  }
  return (
    <section
      className="settings-panel chat-panel"
      aria-label="文字聊天"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <WindowTitlebar>
        <h1>聊天</h1>
        <button type="button" onClick={onClose} aria-label="关闭聊天">
          关闭
        </button>
      </WindowTitlebar>
      <div className="chat-toolbar">
        <span>
          {chat.status?.config.mockMode ? '模拟' : '在线'} ·{' '}
          {getPersonality(chat.status?.config.personalityId).label}
          {chat.status && ` · ${chat.status.config.role.name}`}
        </span>
        <button type="button" onClick={onSettings} disabled={chat.sending || speech.busy}>
          设置
        </button>
        <button
          type="button"
          onClick={() => void chat.clear()}
          aria-label="新建会话"
          disabled={chat.sending || chat.pending || speech.busy}
        >
          新对话
        </button>
        {chat.activeSessionId !== chat.primarySessionId && (
          <button
            type="button"
            disabled={chat.sending || chat.pending || speech.busy}
            onClick={() => void chat.selectSession(chat.primarySessionId)}
          >
            返回主会话
          </button>
        )}
      </div>
      <label className="conversation-picker">
        历史会话
        <select
          aria-label="历史会话"
          value={chat.activeSessionId}
          disabled={chat.sending || chat.pending || speech.busy}
          onChange={(event) => void chat.selectSession(event.target.value)}
        >
          {chat.sessions.map((session) => (
            <option key={session.id} value={session.id}>
              {session.id === chat.primarySessionId ? '主会话 · ' : ''}
              {session.title} · {new Date(session.updatedAt).toLocaleString('zh-CN')}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="chat-action conversation-delete"
        disabled={chat.sending || chat.pending || speech.busy || !chat.activeSessionId}
        onClick={() => setDeleteConfirm(chat.activeSessionId)}
      >
        删除当前会话
      </button>
      {deleteConfirm === chat.activeSessionId && Boolean(deleteConfirm) && (
        <div className="chat-notice" role="group" aria-label="确认删除会话">
          <p>
            {chat.activeSessionId === chat.primarySessionId &&
              '这是持续主会话，删除后将指定剩余会话或新建空白主会话。'}
            确认删除“{chat.sessions.find((session) => session.id === chat.activeSessionId)?.title}
            ”及其中的聊天记录？此操作不可撤销，长期记忆保留。
          </p>
          <button
            type="button"
            disabled={chat.sending || chat.pending || speech.busy}
            onClick={async () => {
              if (await chat.deleteSession(chat.activeSessionId)) setDeleteConfirm('')
            }}
          >
            确认删除会话
          </button>
          <button type="button" disabled={chat.pending} onClick={() => setDeleteConfirm('')}>
            取消
          </button>
        </div>
      )}
      {chat.status && !chat.status.hasKey && !chat.status.config.mockMode && (
        <p className="chat-notice">
          未配置密钥。
          <button type="button" onClick={onSettings}>
            去设置填写
          </button>
          。
        </p>
      )}
      {memoryError && (
        <p className="chat-notice" role="status">
          长期记忆暂不可用，仍可继续聊天。
        </p>
      )}
      <div
        className="chat-log chat-history-log"
        ref={log}
        onScroll={rememberViewport}
        role="log"
        aria-label="聊天记录"
        aria-live="polite"
      >
        <div className="chat-history-control" aria-busy={chat.loadingEarlier}>
          {chat.loadingEarlier ? (
            <span className="chat-history-status" role="status">
              正在加载聊天记录…
            </span>
          ) : chat.historyError ? (
            <>
              <span className="chat-history-status" role="status">
                {chat.historyError}
              </span>
              <button
                type="button"
                className="chat-history-button"
                disabled={chat.sending || speech.busy}
                onClick={() => void chat.loadEarlier()}
              >
                重试加载
              </button>
            </>
          ) : chat.hasMore ? (
            <button
              type="button"
              className="chat-history-button"
              disabled={chat.pending || chat.sending || speech.busy}
              onClick={() => void chat.loadEarlier()}
            >
              加载更早消息
            </button>
          ) : (
            <span className="chat-history-status" role="status">
              {chat.historyReady
                ? chat.messages.length
                  ? '已到最早的消息'
                  : '新对话，从这里开始'
                : '正在读取聊天记录…'}
            </span>
          )}
        </div>
        {chat.historyReady && !chat.messages.length && (
          <p className="chat-empty">
            你好，我在这里。
            <br />
            输入文字，开始一段新对话吧。
          </p>
        )}
        {chat.messages.map((message, index) => (
          <article
            key={message.id}
            data-message-id={message.id}
            className={`chat-message ${message.role}`}
          >
            <small>
              {message.role === 'user' ? '你' : message.mock ? '小鲸 · 模拟' : '小鲸 · AI'}
            </small>
            {message.role === 'assistant' ? (
              <MessageContent
                content={message.content}
                sourceIds={chat.messages[index - 1]?.search?.sources.map((source) => source.id)}
              />
            ) : (
              <div className="message-content">
                <p>{message.content}</p>
              </div>
            )}
            {message.failed && (
              <small>
                {message.search ? '已完成搜索，但回复未完成，请重试。' : '未成功发送，可在下方重试'}
              </small>
            )}
            {message.truncated && (
              <small role="status">
                {message.finishReason
                  ? REPLY_NOTICES[message.finishReason]
                  : '此历史回复标记为不完整，旧记录未保存具体停止原因。'}
              </small>
            )}
          </article>
        ))}
        {chat.sending && (
          <p className="chat-loading" role="status">
            {searchEnabled ? '正在搜索网页并整理回答…' : '小鲸正在思考…'}
          </p>
        )}
      </div>
      {speech.snapshot.error && (
        <p className="chat-error" role="alert">
          {speech.snapshot.error}
        </p>
      )}
      {chat.error && (
        <p className="chat-error" role="alert">
          {chat.error}
        </p>
      )}
      <form
        className="chat-compose"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <textarea
          aria-label="聊天内容"
          placeholder="想和小鲸说些什么？"
          autoFocus
          value={input}
          maxLength={MAX_INPUT_LENGTH}
          disabled={chat.sending || chat.pending || speech.busy}
          onChange={(event) => onInputChange(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault()
              void submit()
            }
          }}
        />
        <div className="compose-tools">
          <label className={`search-toggle${searchEnabled ? ' active' : ''}`}>
            <input
              type="checkbox"
              aria-label="本次联网搜索"
              checked={searchEnabled}
              disabled={chat.sending || chat.pending || speech.busy}
              onChange={(event) => onSearchChange(event.target.checked)}
            />
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <ellipse cx="12" cy="12" rx="4" ry="9" />
              <path d="M3 12h18" />
            </svg>
            联网搜索
          </label>
          <button
            type="button"
            className="voice-input-button"
            aria-label={speech.snapshot.phase === 'recording' ? '停止录音并识别' : '语音输入'}
            aria-pressed={['starting', 'recording'].includes(speech.snapshot.phase)}
            disabled={
              chat.sending ||
              chat.pending ||
              (speech.busy && !['starting', 'recording'].includes(speech.snapshot.phase))
            }
            onClick={() => {
              if (['starting', 'recording'].includes(speech.snapshot.phase))
                void speech.stopRecording()
              else void speech.start()
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {['starting', 'recording'].includes(speech.snapshot.phase) ? (
                <path d="M7 7h10v10H7Z" />
              ) : (
                <>
                  <rect x="9" y="2" width="6" height="13" rx="3" />
                  <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
                </>
              )}
            </svg>
          </button>
          <ContextMeter
            input={input}
            sessionId={chat.activeSessionId}
            sending={chat.sending}
            replyId={chat.replyId}
          />
          <button
            type="submit"
            disabled={
              !input.trim() ||
              input.length > MAX_INPUT_LENGTH ||
              chat.sending ||
              chat.pending ||
              speech.busy
            }
          >
            {chat.sending ? '等待中' : '发送'}
          </button>
        </div>
      </form>
    </section>
  )
}
