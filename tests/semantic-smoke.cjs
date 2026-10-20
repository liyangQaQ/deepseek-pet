/* eslint @typescript-eslint/no-require-imports: "off" -- Isolated Electron semantic-memory fixture. */
/* eslint @typescript-eslint/explicit-function-return-type: "off" -- JavaScript test helpers. */
const { app, BrowserWindow, net, session } = require('electron')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')
const { tmpdir } = require('node:os')
const profile = process.env.DEEPSEEK_PET_MEMORY_PROFILE
assert.ok(
  profile && dirname(profile) === tmpdir() && basename(profile).startsWith('deepseek-auto-memory-')
)
app.setPath('userData', profile)
const restoring = process.argv.includes('--restore')
if (restoring) {
  // Explicitly age the isolated cooldown fixture; do not wait or claim a real 30-second interval.
  const progress = JSON.parse(readFileSync(join(profile, 'memory-semantic.json'), 'utf8'))
  progress.lastAttempt = Date.now() - 31000
  writeFileSync(join(profile, 'memory-semantic.json'), JSON.stringify(progress))
}
if (!restoring) {
  writeFileSync(
    join(profile, 'chat-settings.json'),
    JSON.stringify({
      baseUrl: 'https://semantic-test.invalid',
      model: 'semantic-fixture',
      mockMode: false
    })
  )
  writeFileSync(
    join(profile, 'push-to-talk.json'),
    JSON.stringify({ enabled: false, key: 'F8', ctrl: true, shift: true, alt: false })
  )
}
let analyses = 0,
  lastChat
const quote = '最近迷上拿铁了，早上都想来一杯。'
net.fetch = async (url, options) => {
  assert.equal(url, 'https://semantic-test.invalid/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer semantic-test-key')
  const body = JSON.parse(options.body)
  let content = '隔离测试的正常回复。'
  if (body.messages[0].content.includes('后台记忆整理器')) {
    analyses++
    const input = JSON.parse(body.messages[1].content)
    const source = input.messages.find((message) => message.content === quote)
    if (restoring) assert.equal(source, undefined, 'deleted/processed source must not be replayed')
    content = JSON.stringify({
      memories: source
        ? [
            {
              messageId: source.id,
              quote,
              topic: '饮品：拿铁',
              kind: 'preference',
              certainty: 'explicit',
              tags: ['咖啡', '拿铁', '饮品'],
              targetId: null,
              relation: 'new'
            }
          ]
        : []
    })
  } else lastChat = body
  return new Response(
    JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] })
  )
}
require('../out/main/index.js')
app.whenReady().then(async () => {
  let stage = 'startup'
  try {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_, callback) => callback({ cancel: true })
    )
    const pet = BrowserWindow.getAllWindows()[0]
    if (pet.webContents.isLoading()) await once(pet.webContents, 'did-finish-load')
    await pet.webContents.executeJavaScript('window.api.openChatPanel()', true)
    const panel = BrowserWindow.getAllWindows().find((window) => window !== pet)
    if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
    panel.webContents.setBackgroundThrottling(false)
    const js = (code) => panel.webContents.executeJavaScript(code, true)
    const invoke = async (code) => {
      const result = await js(code)
      assert.equal(result.ok, true, JSON.stringify(result.error))
      return result.value
    }
    const status = () => invoke('window.api.memoryStatus()')
    const send = (text) => invoke(`window.api.sendChat(${JSON.stringify(text)})`)
    const wait = async (condition) => {
      const deadline = Date.now() + 10000
      while (!(await condition())) {
        if (Date.now() > deadline) throw Error('Timed out: ' + stage)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
    if (!restoring) {
      await invoke('window.api.saveChatKey("semantic-test-key")')
      stage = 'automatic batching without a manual flush or memory confirmation'
      for (const text of [quote, '这是一段普通闲聊。', '先说说今天的天气。', '我们晚点再聊。'])
        await send(text)
      await wait(async () => analyses === 1 && (await status()).items.length === 1)
      const memory = (await status()).items[0]
      assert.equal(memory.content, quote)
      assert.equal(memory.sources[0].quote, quote)
      assert.ok(memory.tags.includes('咖啡'))
      const before = await invoke('window.api.getConversations()')
      assert.equal(before.messages.length, 8)
      await invoke('window.api.createConversation()')
      await send('还记得我爱喝什么咖啡吗？')
      assert.ok(lastChat.messages[0].content.includes(quote))
      await js("document.querySelector('.chat-toolbar button').click()")
      await wait(() => js("!!document.querySelector('.settings-privacy')"))
      assert.equal(await js("!!document.querySelector('[data-memory-id]')"), false)
      assert.ok(
        await js(
          "document.querySelector('.settings-privacy').textContent.includes('额外 API 用量')"
        )
      )
      writeFileSync(
        join(profile, 'semantic-memory.png'),
        (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
      )
      writeFileSync(
        join(profile, 'semantic-expected.json'),
        JSON.stringify({ memory, primary: before.primarySessionId, first: before.messages[0] })
      )
      console.log(
        'Semantic smoke: default automatic 4-turn batch, source-verified implicit preference, synonym recall across sessions and privacy/status UI passed (explicit model substitute)'
      )
    } else {
      stage = 'restart, edit, delete and no stale replay'
      const expected = JSON.parse(readFileSync(join(profile, 'semantic-expected.json'), 'utf8'))
      assert.deepEqual((await status()).items[0], expected.memory)
      const history = await invoke('window.api.getConversations()')
      assert.equal(history.activeSessionId, expected.primary)
      assert.deepEqual(history.messages[0], expected.first)
      await send('咖啡偏好还记得吗？')
      assert.ok(lastChat.messages[0].content.includes(quote))
      const edited = await invoke(
        `window.api.saveMemory(${JSON.stringify({ id: expected.memory.id, topic: expected.memory.topic, content: '现在只在周末喝拿铁。', allowed: true, expectedUpdatedAt: expected.memory.updatedAt })})`
      )
      assert.equal(edited.items[0].origin, 'manual')
      await invoke(`window.api.deleteMemory(${JSON.stringify(expected.memory.id)})`)
      for (const text of ['聊聊新的一天。', '这是另一个话题。', '继续普通闲聊。', '先聊到这里。'])
        await send(text)
      await wait(() => Promise.resolve(analyses === 1))
      assert.deepEqual((await status()).items, [])
      assert.equal(
        lastChat.messages[0].content.includes(quote),
        false,
        'deleted memory absent from model system context'
      )
      await invoke('window.api.enableMemory(false)')
      const calls = analyses
      await send('最近迷上抹茶。')
      assert.equal(analyses, calls)
      assert.equal((await status()).enabled, false)
      assert.ok((await invoke('window.api.getConversations()')).messages.length > 8)
      console.log(
        'Semantic smoke: second process restored IDs/provenance/tags, manual edit, deletion with subsequent automatic batch, no stale source replay or context injection, pause and raw history retention passed'
      )
    }
    app.quit()
  } catch (error) {
    console.error('Semantic smoke ' + stage, error)
    app.exit(1)
  }
})
