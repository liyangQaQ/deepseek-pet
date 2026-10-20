/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node test entry. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import Module, { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Exercise the existing hook/component without adding a DOM or renderer dependency.
function harness(path, exportName) {
  const slots = []
  let cursor = 0
  let effects = []
  const cleanups = []
  const hooks = {
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = initial
      return [
        slots[index],
        (value) => {
          slots[index] = typeof value === 'function' ? value(slots[index]) : value
        }
      ]
    },
    useRef(initial) {
      const index = cursor++
      return (slots[index] ??= { current: initial })
    },
    useCallback(value) {
      return value
    },
    useEffect(effect) {
      const index = cursor++
      if (!(index in slots)) {
        slots[index] = true
        effects.push(effect)
      }
    },
    useLayoutEffect(effect) {
      effects.push(effect)
    }
  }
  const filename = fileURLToPath(new URL(path, import.meta.url))
  const mod = new Module(filename)
  mod.filename = filename
  const require = createRequire(import.meta.url)
  mod.require = (id) => {
    if (id === 'react') return hooks
    if (id === '../../../shared/chat') return { MAX_INPUT_LENGTH: 2000, REPLY_NOTICES: {} }
    if (id === '../../../shared/personalities') return { getPersonality: () => ({ label: 'test' }) }
    if (id.startsWith('./')) return {}
    return require(id)
  }
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX
      }
    }).outputText,
    filename
  )
  return {
    render(...args) {
      cursor = 0
      return mod.exports[exportName](...args)
    },
    flush() {
      const pending = effects
      effects = []
      for (const effect of pending) {
        const cleanup = effect()
        if (cleanup) cleanups.push(cleanup)
      }
    },
    cleanup() {
      for (const cleanup of cleanups) cleanup()
    }
  }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
const ok = (value) => ({ ok: true, value })
function snapshot(start, end, sessionId = 'a') {
  return {
    companionId: 'pet',
    primarySessionId: 'a',
    activeSessionId: sessionId,
    sessions: [{ id: sessionId, title: 'test' }],
    messages: Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => ({
      id: `${sessionId}-${start + i}`,
      sequence: start + i,
      sessionId,
      role: 'user',
      content: `message ${start + i}`
    })),
    hasMore: start > 1,
    oldestSequence: start <= end ? start : null,
    sending: false
  }
}
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
async function setup(initial = snapshot(51, 100)) {
  let reload
  const api = {
    chatStatus: async () => ok({}),
    getConversations: async () => ok(initial),
    onConversationsChanged: (callback) => {
      reload = callback
      return () => {}
    }
  }
  globalThis.window = { api }
  const h = harness('../src/renderer/src/hooks/useChat.ts', 'useChat')
  const render = () => h.render(() => {})
  render()
  h.flush()
  await tick()
  return { h, api, render, reload: () => reload() }
}

test('history loading is local; refresh preserves expanded IDs, cursor and newest revisions; switching resets', async () => {
  const { h, api, render, reload } = await setup()
  const page = deferred()
  const calls = []
  api.getChatHistoryPage = (id, before) => {
    calls.push([id, before])
    return page.promise
  }
  const loading = render().loadEarlier()
  assert.equal(render().loadingEarlier, true)
  assert.equal(render().pending, false)
  page.resolve(ok(snapshot(1, 50)))
  await loading
  assert.equal(render().messages.length, 100)
  assert.equal(render().hasMore, false)
  const latest = snapshot(53, 102)
  latest.messages[0].content = 'revised'
  api.getConversations = async () => ok(latest)
  reload()
  await tick()
  assert.equal(render().messages.length, 102)
  assert.equal(new Set(render().messages.map((m) => m.id)).size, 102)
  assert.equal(render().messages[52].content, 'revised')
  assert.equal(render().hasMore, false)
  assert.deepEqual(calls, [['a', 51]])
  api.selectConversation = async () => ok(snapshot(51, 100, 'b'))
  await render().selectSession('b')
  assert.equal(render().messages.length, 50)
  assert.equal(render().hasMore, true)
  assert.ok(render().messages.every((m) => m.sessionId === 'b'))
  h.cleanup()
})

test('page failure is retryable with same cursor and old page rejection cannot overwrite a newer read', async () => {
  const { h, api, render, reload } = await setup()
  let calls = 0
  api.getChatHistoryPage = async (id, before) => {
    assert.equal(before, 51)
    return ++calls === 1
      ? { ok: false, error: { message: 'page unavailable' } }
      : ok(snapshot(1, 50))
  }
  await render().loadEarlier()
  assert.equal(render().historyError, 'page unavailable')
  assert.equal(render().error, '')
  assert.equal(render().loadingEarlier, false)
  await render().loadEarlier()
  assert.equal(render().historyError, '')
  assert.equal(render().messages.length, 100)
  api.selectConversation = async () => ok(snapshot(51, 100, 'b'))
  await render().selectSession('b')
  const stale = deferred()
  api.getChatHistoryPage = () => stale.promise
  const loading = render().loadEarlier()
  api.getConversations = async () => ok(snapshot(51, 100, 'c'))
  reload()
  await tick()
  stale.reject(new Error('stale'))
  await loading
  assert.equal(render().activeSessionId, 'c')
  assert.equal(render().historyError, '')
  assert.equal(render().loadingEarlier, false)
  h.cleanup()
})

test('initial history rejection can retry instead of remaining permanently pending; stale reload rejects are ignored', async () => {
  const { h, api, render, reload } = await setup()
  const stale = deferred()
  api.getConversations = () => stale.promise
  reload()
  api.getConversations = async () => ok(snapshot(1, 2, 'b'))
  reload()
  await tick()
  stale.reject(new Error('old read'))
  await tick()
  assert.equal(render().historyError, '')
  h.cleanup()

  const fresh = harness('../src/renderer/src/hooks/useChat.ts', 'useChat')
  api.getConversations = async () => {
    throw new Error('offline')
  }
  fresh.render(() => {})
  fresh.flush()
  await tick()
  assert.equal(fresh.render(() => {}).pending, true)
  assert.ok(fresh.render(() => {}).historyError)
  api.getConversations = async () => ok(snapshot(1, 2))
  await fresh.render(() => {}).loadEarlier()
  assert.equal(fresh.render(() => {}).pending, false)
  assert.equal(fresh.render(() => {}).historyError, '')
  fresh.cleanup()
})

function visit(node, predicate) {
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const found = visit(child, predicate)
    if (found) return found
  }
  return null
}

test('visible message anchor survives prepend and last-page controls; append follows only near bottom', () => {
  const h = harness('../src/renderer/src/components/ChatPanel.tsx', 'ChatPanel')
  const chat = { ...snapshot(51, 100), historyReady: true, loadingEarlier: false, historyError: '' }
  const props = { chat, speech: { snapshot: {}, busy: false }, input: '', memoryError: '' }
  let first = 51
  let controlHeight = 40
  const element = {
    scrollTop: 0,
    scrollHeight: 1100,
    clientHeight: 200,
    getBoundingClientRect: () => ({ top: 10 }),
    querySelectorAll: () =>
      chat.messages.map((message) => ({
        dataset: { messageId: message.id },
        getBoundingClientRect: () => {
          const top = 10 + controlHeight + (message.sequence - first) * 20 - element.scrollTop
          return { top, bottom: top + 20 }
        }
      }))
  }
  const render = () => {
    const tree = h.render(props)
    const log = visit(tree, (node) => node.props?.role === 'log')
    log.props.ref.current = element
    h.flush()
    return log
  }
  const log = render()
  element.scrollTop = 100
  log.props.onScroll()
  const anchorBefore = element.querySelectorAll()[3].getBoundingClientRect().top
  chat.messages = snapshot(1, 100).messages
  chat.hasMore = false
  first = 1
  controlHeight = 32 // Last-page text may have a different height.
  element.scrollHeight += 992
  render()
  assert.equal(element.querySelectorAll()[53].getBoundingClientRect().top, anchorBefore)
  const stable = element.scrollTop
  render()
  assert.equal(element.scrollTop, stable, 'compensation is not applied twice')
  chat.messages = snapshot(1, 102).messages
  element.scrollHeight += 40
  render()
  assert.equal(element.scrollTop, stable, 'reading history does not jump to newest')
  element.scrollTop = element.scrollHeight - element.clientHeight
  log.props.onScroll()
  chat.messages = snapshot(1, 103).messages
  element.scrollHeight += 20
  render()
  assert.equal(element.scrollTop, element.scrollHeight)
})
