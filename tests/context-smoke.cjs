/* eslint @typescript-eslint/no-require-imports: "off" -- Isolated Electron integration test. */
/* eslint @typescript-eslint/explicit-function-return-type: "off" -- JavaScript test helpers. */
const { app, BrowserWindow, net, session } = require('electron')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')
const { tmpdir } = require('node:os')
const profile = process.env.DEEPSEEK_PET_MEMORY_PROFILE
assert.ok(
  profile && dirname(profile) === tmpdir() && basename(profile).startsWith('deepseek-auto-memory-')
)
app.setPath('userData', profile)
const restoring = process.argv.includes('--restore')
if (!restoring) {
  writeFileSync(
    join(profile, 'chat-settings.json'),
    JSON.stringify({
      baseUrl: 'https://context-test.invalid',
      model: 'context-fixture',
      mockMode: false
    })
  )
  writeFileSync(
    join(profile, 'push-to-talk.json'),
    JSON.stringify({ enabled: false, key: 'F8', ctrl: true, alt: false, shift: true })
  )
  const id = randomUUID(),
    at = '2026-10-01T08:00:00.000Z'
  writeFileSync(
    join(profile, 'conversations.json'),
    JSON.stringify({
      version: 1,
      activeSessionId: id,
      sessions: [
        {
          id,
          title: '持续主会话',
          createdAt: at,
          updatedAt: at,
          messages: [
            {
              id: randomUUID(),
              sessionId: id,
              createdAt: at,
              role: 'user',
              content: '早期项目的代号是蓝色鲸鱼。'
            },
            {
              id: randomUUID(),
              sessionId: id,
              createdAt: at,
              role: 'assistant',
              content: '这是过去会话的明确测试记录。',
              mock: false
            }
          ]
        }
      ]
    })
  )
}
const requests = []
net.fetch = async (url, options) => {
  assert.equal(url, 'https://context-test.invalid/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer context-test-key')
  const body = JSON.parse(options.body)
  requests.push(body)
  // Explicit fixture usage, not a claim to implement the real model tokenizer.
  const prompt = Math.ceil(
    body.messages.reduce(
      (sum, message) => sum + Buffer.byteLength(message.content, 'utf8') / 2 + 6,
      3
    )
  )
  assert.ok(prompt + body.max_tokens <= 8192, 'Fixture capacity must be respected')
  return new Response(
    JSON.stringify({
      choices: [
        { message: { content: '隔离测试解释。' + '技术细节'.repeat(170) }, finish_reason: 'stop' }
      ],
      usage: { prompt_tokens: prompt, completion_tokens: 500, total_tokens: prompt + 500 }
    })
  )
}
require('../out/main/index.js')
app.whenReady().then(async () => {
  let stage = 'startup'
  const watchdog = setTimeout(() => {
    console.error(`Context smoke stalled: ${stage}`)
    app.exit(1)
  }, 45000)
  try {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_, callback) => callback({ cancel: true })
    )
    const pet = BrowserWindow.getAllWindows()[0]
    if (pet.webContents.isLoading()) await once(pet.webContents, 'did-finish-load')
    const petJs = (code) => pet.webContents.executeJavaScript(code, true)
    await petJs('window.api.openChatPanel()')
    const panel = BrowserWindow.getAllWindows().find((window) => window !== pet)
    if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
    panel.webContents.setBackgroundThrottling(false)
    const js = (code) => panel.webContents.executeJavaScript(code, true)
    const wait = async (code) => {
      const until = Date.now() + 6000
      while (!(await js(code))) {
        if (Date.now() > until) throw new Error(`UI timeout: ${code}`)
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
    }
    const invoke = async (code) => {
      const result = await js(code)
      assert.equal(result.ok, true, JSON.stringify(result.error))
      return result.value
    }
    const stats = () => invoke('window.api.getContextStatus()')
    const history = () => invoke('window.api.getConversations()')
    const send = (text) => invoke(`window.api.sendChat(${JSON.stringify(text)})`)
    const allMessages = async () => {
      let page = await history(),
        messages = page.messages
      while (page.hasMore) {
        page = await invoke(
          `window.api.getChatHistoryPage(${JSON.stringify(page.activeSessionId)}, ${page.oldestSequence})`
        )
        messages = [...page.messages, ...messages]
      }
      return messages
    }
    await wait('!!document.querySelector(\'[aria-label="聊天内容"]:not(:disabled)\')')
    if (restoring) {
      stage = 'restart and recover compressed context'
      const expected = JSON.parse(readFileSync(join(profile, 'context-expected.json'), 'utf8'))
      assert.equal((await history()).activeSessionId, expected.primary)
      assert.deepEqual(await stats(), expected.stats)
      const raw = await allMessages()
      assert.equal(raw.length, expected.messages)
      assert.equal(raw[0].id, expected.first.id)
      assert.equal(raw[0].createdAt, expected.first.createdAt)
      assert.equal(raw[0].content, expected.first.content)
      await send('请继续蓝色鲸鱼项目的早期话题。')
      assert.ok(requests.at(-1).messages[0].content.includes('蓝色鲸鱼'))
      assert.equal((await stats()).notice, null)
      await send('2026年10月1日我们聊了什么？')
      assert.ok(requests.at(-1).messages[0].content.includes('早期项目的代号是蓝色鲸鱼'))
      await wait(
        "document.querySelector('[aria-label=\"上下文统计\"]')?.textContent.includes('API 返回')"
      )
      await js('document.querySelector(\'[aria-label="上下文统计"] details\').open = true')
      assert.ok(
        await js(
          "document.querySelector('[aria-label=\"上下文统计\"]').textContent.includes('不是整个会话累计')"
        )
      )
      stage = 'recover derived summary through its guarded UI action'
      const beforeRepair = await history()
      writeFileSync(join(profile, 'context-state.json'), '{broken')
      await invoke(`window.api.selectConversation(${JSON.stringify(expected.primary)})`)
      await wait(
        "[...document.querySelectorAll('button')].some(button=>button.textContent==='从原始记录重建摘要')"
      )
      await js(
        "[...document.querySelectorAll('button')].find(button=>button.textContent==='从原始记录重建摘要').click()"
      )
      await wait(
        "![...document.querySelectorAll('button')].some(button=>button.textContent==='从原始记录重建摘要') && !!document.querySelector('[aria-label=\"上下文统计\"]')"
      )
      assert.deepEqual(await history(), beforeRepair)
      assert.equal((await stats()).notice, null)
      await invoke(`window.api.selectConversation(${JSON.stringify(expected.branch)})`)
      assert.equal((await history()).messages.length, 2)
      console.log(
        'Context smoke: second process restored raw IDs/timestamps and API-usage fixture; continued early topic, suppressed repeated reflection, rebuilt damaged derived summary through React without changing raw history'
      )
    } else {
      stage = 'unknown capacity and clean model settings'
      await wait(
        "document.querySelector('[aria-label=\"上下文统计\"]')?.textContent.includes('模型容量未知')"
      )
      assert.equal((await stats()).ratio, null)
      await js("document.querySelector('.chat-toolbar button').click()")
      await wait('!!document.querySelector(\'[aria-label="模型名称"]\')')
      assert.equal(
        await js(
          'document.querySelectorAll(\'[aria-label="模型上下文容量"], [aria-label="模拟回复"]\').length'
        ),
        0
      )
      await js('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      await wait("!!document.querySelector('.chat-toolbar')")
      const configuration = (await invoke('window.api.chatStatus()')).config
      await invoke(
        `window.api.configureChat(${JSON.stringify({ ...configuration, contextTokens: 8192, personalityId: 'tsundere', role: { ...configuration.role, traits: '傲娇' } })})`
      )
      await invoke('window.api.saveChatKey("context-test-key")')
      panel.webContents.reload()
      await once(panel.webContents, 'did-finish-load')
      await wait('!!document.querySelector(\'[aria-label="聊天内容"]:not(:disabled)\')')
      const primary = (await history()).activeSessionId
      const first = (await allMessages())[0]
      const branch = (await invoke('window.api.createConversation()')).activeSessionId
      await send('我喜欢咖啡。')
      await invoke(`window.api.selectConversation(${JSON.stringify(primary)})`)
      await send('咖啡偏好是什么？')
      assert.ok(requests.at(-1).messages[0].content.includes('我喜欢咖啡'))
      stage = 'long chat, warning, compaction and continued conversation'
      let reflections = 0
      for (let i = 0; i < 30; i++) {
        await send(`第${i}段技术讨论：` + '普通任务细节'.repeat(70))
        const current = await stats()
        if (current.notice) {
          reflections++
          assert.ok(current.notice.includes('才不会'))
          assert.ok(current.peakRatio >= 0.75)
          assert.ok(current.summaryThrough > 0)
          await wait("!!document.querySelector('.context-reflection')")
          await js('document.querySelector(\'[aria-label="上下文统计"] details\').open = true')
          await js(
            'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
          )
          assert.ok(
            await js(
              "document.querySelector('.chat-compose button[type=submit]').getBoundingClientRect().bottom <= innerHeight + 1"
            ),
            'Expanded statistics must not push Send out of the chat window'
          )
          writeFileSync(
            join(profile, 'context-warning.png'),
            (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
          )
        }
      }
      assert.equal(reflections, 1)
      assert.ok((await stats()).summaryThrough > 0)
      assert.ok((await stats()).usage.promptTokens > 0)
      const count = (await allMessages()).length
      assert.equal(count, 64)
      // Live refresh now preserves already loaded messages. Reload to exercise
      // a genuine first page rather than expecting refresh to discard history.
      panel.webContents.reload()
      await once(panel.webContents, 'did-finish-load')
      await wait("document.querySelectorAll('.chat-message').length === 50")
      await js(
        "[...document.querySelectorAll('button')].find(button=>button.textContent==='加载更早消息').click()"
      )
      await wait("document.querySelectorAll('.chat-message').length === 64")
      await send('请回忆蓝色鲸鱼这个早期项目代号。')
      assert.ok(requests.at(-1).messages[0].content.includes('蓝色鲸鱼'))
      stage = 'memory updates, deletion and pause in assembled requests'
      let memory = (await invoke('window.api.memoryStatus()')).items.find(
        (item) => item.content === '我喜欢咖啡。'
      )
      await invoke(
        `window.api.saveMemory(${JSON.stringify({ id: memory.id, expectedUpdatedAt: memory.updatedAt, topic: memory.topic, content: '我不再喜欢咖啡，现在喜欢红茶。', allowed: true })})`
      )
      await send('咖啡偏好最近有什么变化？')
      assert.ok(requests.at(-1).messages[0].content.includes('红茶'))
      memory = (await invoke('window.api.memoryStatus()')).items.find(
        (item) => item.id === memory.id
      )
      await invoke(`window.api.deleteMemory(${JSON.stringify(memory.id)})`)
      await send('咖啡偏好现在是什么？')
      assert.equal(JSON.stringify(requests.at(-1)).includes('我喜欢咖啡'), false)
      assert.equal(JSON.stringify(requests.at(-1)).includes('红茶'), false)
      await invoke('window.api.enableMemory(false)')
      await send('我喜欢栀子花。')
      await invoke('window.api.enableMemory(true)')
      assert.deepEqual((await invoke('window.api.memoryStatus()')).items, [])
      const expected = {
        primary,
        branch,
        first,
        stats: await stats(),
        messages: (await allMessages()).length
      }
      panel.close()
      await petJs('window.api.openChatPanel()')
      assert.equal((await history()).activeSessionId, primary)
      assert.equal((await allMessages()).length, expected.messages)
      writeFileSync(join(profile, 'context-expected.json'), JSON.stringify(expected))
      await invoke(`window.api.selectConversation(${JSON.stringify(branch)})`)
      console.log(
        'Context smoke: unknown capacity, settings, cross-session memory, 30-turn compaction, reflection cooldown, raw pagination, update/delete/pause and window reopen passed (explicit transport substitute)'
      )
    }
    clearTimeout(watchdog)
    app.quit()
  } catch (error) {
    console.error(stage, error.stack)
    app.exit(1)
  }
})
