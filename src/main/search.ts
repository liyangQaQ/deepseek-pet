import { net } from 'electron'
import type { SearchEvidence, SearchSource } from '../shared/search'
import { MAX_SEARCH_RESULTS, sourceUrl, validSearchQuery } from '../shared/search'
import { ChatError } from './deepseek'

// Standalone official API, not a claim that Chat Completions browses automatically.
export async function searchWeb(
  query: string,
  key: string,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {}
): Promise<SearchEvidence> {
  if (!validSearchQuery(query))
    throw new ChatError('INVALID_INPUT', '搜索词需要 1–128 个字符，请单独填写精简搜索词。')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000)
  try {
    const response = await (options.fetch ?? net.fetch)(
      'https://api.deepseek.com/v1/tools/search',
      {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          query: query.trim(),
          count: MAX_SEARCH_RESULTS,
          need_content: false
        })
      }
    )
    if (!response.ok) {
      await response.body?.cancel()
      const messages: Record<number, string> = {
        401: '搜索鉴权失败，请检查已有 DeepSeek 密钥。',
        402: '搜索服务余额不足，请检查 DeepSeek 账户。',
        403: '搜索服务拒绝访问，当前账户可能没有可用权限。',
        404: '当前账户或服务暂不可用此搜索接口。',
        429: '搜索请求过于频繁，请稍后重试。'
      }
      throw new ChatError(
        'SEARCH',
        messages[response.status] ?? '联网搜索服务暂不可用，请稍后重试。'
      )
    }
    const data = (await response.json()) as { results?: unknown }
    if (!data || !Array.isArray(data.results))
      throw new ChatError('SEARCH', '搜索服务返回格式错误，没有当作联网成功。')
    const sources: SearchSource[] = []
    const urls = new Set<string>()
    for (const item of data.results.slice(0, 50)) {
      if (!item || typeof item !== 'object') continue
      const raw = item as Record<string, unknown>,
        url = sourceUrl(raw.url)
      if (!url || urls.has(url) || typeof raw.title !== 'string' || !raw.title.trim()) continue
      const snippet =
        typeof raw.summary === 'string' && raw.summary.trim()
          ? raw.summary
          : typeof raw.snippet === 'string'
            ? raw.snippet
            : ''
      sources.push({
        id: sources.length + 1,
        title: raw.title.trim().slice(0, 300),
        url,
        snippet: snippet.slice(0, 1600),
        ...(typeof raw.date === 'string' && Number.isFinite(Date.parse(raw.date))
          ? { publishedAt: raw.date }
          : {})
      })
      urls.add(url)
      if (sources.length === MAX_SEARCH_RESULTS) break
    }
    if (!sources.length)
      throw new ChatError('SEARCH', '没有找到可用的网页来源，未生成联网总结；请调整搜索词。')
    return {
      provider: 'deepseek',
      query: query.trim(),
      searchedAt: new Date().toISOString(),
      sources
    }
  } catch (error) {
    if (error instanceof ChatError) throw error
    throw new ChatError(
      'SEARCH',
      controller.signal.aborted
        ? '联网搜索超时，未生成联网总结，请稍后重试。'
        : '联网搜索失败，请检查网络和服务后重试。'
    )
  } finally {
    clearTimeout(timer)
  }
}
