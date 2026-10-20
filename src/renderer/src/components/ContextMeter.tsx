import { useEffect, useState } from 'react'
import type { ContextStatus } from '../../../shared/context'

export function ContextMeter({
  input,
  sessionId,
  sending,
  replyId
}: {
  input: string
  sessionId: string
  sending: boolean
  replyId: number
}): React.JSX.Element {
  const [status, setStatus] = useState<ContextStatus | null>(null)
  const [error, setError] = useState('')
  const [rebuilding, setRebuilding] = useState(false)
  const recover = async (): Promise<void> => {
    if (sending || rebuilding) return
    setRebuilding(true)
    try {
      const result = await window.api.rebuildContext()
      if (result.ok) {
        setStatus(result.value)
        setError('')
      } else setError(result.error.message)
    } catch {
      setError('摘要重建未完成，原始记录已保留，请检查磁盘后重试。')
    } finally {
      setRebuilding(false)
    }
  }
  useEffect(() => {
    let active = true
    let ticket = 0
    const refresh = (): void => {
      const request = ++ticket
      void window.api
        .getContextStatus(input)
        .then((result) => {
          if (!active || request !== ticket) return
          if (result.ok) {
            setStatus(result.value)
            setError(result.value.error ?? '')
          } else {
            setStatus(null)
            setError(result.error.message)
          }
        })
        .catch(() => {
          if (active) {
            setStatus(null)
            setError('上下文统计暂不可用。')
          }
        })
    }
    const timer = setTimeout(refresh, input ? 300 : 0)
    const changed = window.api.onConversationsChanged(refresh)
    const memories = window.api.onMemoriesChanged(refresh)
    return () => {
      active = false
      clearTimeout(timer)
      changed()
      memories()
    }
  }, [input, sessionId, sending, replyId])
  if (!status)
    return (
      <div className="context-meter" aria-label="上下文统计">
        <details>
          <summary aria-label={error || '正在估算上下文'} title={error || '正在估算上下文'}>
            <svg className="context-ring" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="context-track" cx="12" cy="12" r="9" />
            </svg>
          </summary>
          <div className="context-details" role="status">
            {error || '正在估算上下文…'}
            {error && (
              <button type="button" disabled={sending || rebuilding} onClick={() => void recover()}>
                从原始记录重建摘要
              </button>
            )}
          </div>
        </details>
      </div>
    )
  const percent = status.ratio === null ? null : Math.round(status.ratio * 1000) / 10
  const label = percent === null ? '上下文：模型容量未知' : `上下文已用 ${percent}%`
  return (
    <div className="context-meter" aria-label="上下文统计">
      <details>
        <summary aria-label={label} title={label}>
          <svg
            className={`context-ring${(status.ratio ?? 0) >= 0.75 ? ' warning' : ''}`}
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle className="context-track" cx="12" cy="12" r="9" />
            <circle
              className="context-fill"
              cx="12"
              cy="12"
              r="9"
              pathLength="100"
              strokeDasharray={`${Math.min(100, Math.max(0, percent ?? 0))} 100`}
              transform="rotate(-90 12 12)"
            />
          </svg>
        </summary>
        <div className="context-details">
          <strong>{label}</strong>
          {status.capacity !== null && (
            <progress
              aria-label="上下文占用"
              max={status.capacity}
              value={Math.min(status.capacity, status.inputTokens + status.outputReserve)}
            />
          )}
          <p>
            输入 {status.inputTokens.toLocaleString()} + 回答预留{' '}
            {status.outputReserve.toLocaleString()} token
            {status.capacity
              ? ` / ${status.capacity.toLocaleString()}`
              : '；容量未知，不显示占用百分比'}
            。
          </p>
          <p>
            分项基础估算：规则和角色 {status.breakdown.system} · 记忆 {status.breakdown.memory} ·
            摘要 {status.breakdown.summary} · 最近消息 {status.breakdown.history} · 本次输入{' '}
            {status.breakdown.input} · 搜索 {status.breakdown.search}。
          </p>
          {status.usage && (
            <p>
              API 返回：输入 {status.usage.promptTokens} / 实际输出 {status.usage.completionTokens}{' '}
              token，属于单次请求，不是整个会话累计。
            </p>
          )}
          <p>
            {status.capacitySource === 'official'
              ? '容量依据官方资料（2026-10-19，1M 保守按100万计）。'
              : status.capacitySource === 'user'
                ? '容量由你按服务商说明填写，未自动验证。'
                : '可在模型连接设置中按服务商说明填写容量。'}{' '}
            发送前为文本估算，可能有误差。
          </p>
          {status.summaryThrough > 0 && (
            <p>已整理至消息序号 {status.summaryThrough}；完整原始聊天仍保留。</p>
          )}
          {status.peakRatio !== null && status.peakRatio >= 0.75 && (
            <p>
              本轮警戒参考：{Math.round(status.peakRatio * 100)}%。已知容量达到 75%
              时提前整理，原始聊天不删除。
            </p>
          )}
          {error && (
            <p role="status">
              {error}
              <button type="button" disabled={sending || rebuilding} onClick={() => void recover()}>
                从原始记录重建摘要
              </button>
            </p>
          )}
        </div>
      </details>
      {status.notice && (
        <p className="context-reflection" role="status">
          {status.notice}
        </p>
      )}
    </div>
  )
}
