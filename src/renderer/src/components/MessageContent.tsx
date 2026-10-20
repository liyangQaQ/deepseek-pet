import type { ReactNode } from 'react'
import { Fragment } from 'react'

// A deliberately small Markdown renderer: React escapes all text; no HTML or remote assets.
function inline(text: string, sourceIds: readonly number[]): ReactNode[] {
  const clean = (value: string): string =>
    value.replace(
      /【([\d\s,，、]+)】|\[([\d\s,，、]+)\]/gu,
      (marker, chinese: string | undefined, ascii: string | undefined, offset: number) => {
        const ids = (chinese ?? ascii ?? '')
          .split(/[\s,，、]+/u)
          .filter(Boolean)
          .map(Number)
        if (
          !sourceIds.length ||
          !ids.length ||
          ids.some((id) => !Number.isInteger(id) || id < 1 || id > 999)
        )
          return marker
        const line = value.slice(
          value.lastIndexOf('\n', offset) + 1,
          value.indexOf('\n', offset) === -1 ? value.length : value.indexOf('\n', offset)
        )
        if (
          /数组|区间|矩阵|向量|索引|下标|集合|编号|第.*题/u.test(line) ||
          /^[题章项条次号]/u.test(value.slice(offset + marker.length))
        )
          return marker
        return ''
      }
    )
  const result: ReactNode[] = []
  const pattern =
    /(`+)([^\n]*?)\1|\*\*([^\s*](?:[^*]*?[^\s*])?)\*\*|(?<![a-zA-Z0-9*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?![a-zA-Z0-9*])/gu
  let last = 0
  for (const match of text.matchAll(pattern)) {
    result.push(clean(text.slice(last, match.index)))
    const key = match.index
    result.push(
      match[1] ? (
        <code key={key}>{match[2]}</code>
      ) : match[3] ? (
        <strong key={key}>{clean(match[3])}</strong>
      ) : (
        <em key={key}>{clean(match[4])}</em>
      )
    )
    last = match.index + match[0].length
  }
  result.push(clean(text.slice(last)))
  return result
}

export function MessageContent({
  content,
  sourceIds = []
}: {
  content: string
  sourceIds?: readonly number[]
}): React.JSX.Element {
  const blocks: ReactNode[] = []
  const fence = /^```[^\n]*\n([\s\S]*?)(?:\n```[ \t]*(?=\n|$)|$)/gm
  const text = (value: string, offset: number): void => {
    const lines = value.split('\n')
    blocks.push(
      <p key={offset}>
        {lines.map((line, index) => {
          const heading = line.match(/^#{1,6}\s+(.+)$/)
          const list = line.match(/^\s*[-*+]\s+(.+)$/)
          const body = heading?.[1] ?? list?.[1] ?? line
          return (
            <Fragment key={index}>
              {heading ? (
                <strong className="message-heading">{inline(body, sourceIds)}</strong>
              ) : (
                <>
                  {list && <span aria-hidden="true">• </span>}
                  {inline(body, sourceIds)}
                </>
              )}
              {index < lines.length - 1 ? '\n' : ''}
            </Fragment>
          )
        })}
      </p>
    )
  }
  let last = 0
  for (const match of content.matchAll(fence)) {
    if (match.index > last) text(content.slice(last, match.index).replace(/\n$/, ''), last)
    blocks.push(
      <pre key={`code-${match.index}`}>
        <code>{match[1]}</code>
      </pre>
    )
    last = match.index + match[0].length
    if (content[last] === '\n') last++
  }
  if (last < content.length || !blocks.length) text(content.slice(last), last)
  return <div className="message-content">{blocks}</div>
}
