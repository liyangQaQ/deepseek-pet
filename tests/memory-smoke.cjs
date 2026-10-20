/* eslint @typescript-eslint/no-require-imports: "off" -- Isolated Electron test. */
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
if (!restoring) {
  writeFileSync(
    join(profile, 'chat-settings.json'),
    JSON.stringify({ baseUrl: 'https://api.deepseek.com', model: 'test-model', mockMode: false })
  )
  writeFileSync(
    join(profile, 'push-to-talk.json'),
    JSON.stringify({ enabled: false, key: 'F8', ctrl: true, alt: false, shift: true })
  )
}
let requests = 0
// Explicit transport substitute. Never switch mock settings to a real network.
net.fetch = async (url, options) => {
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer auto-memory-test-key')
  requests++
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: '隔离测试回复，非真实模型结果' }, finish_reason: 'stop' }]
    })
  )
}
require('../out/main/index.js')
app.whenReady().then(async () => {
  const watchdog = setTimeout(() => app.exit(1), 25000)
  try {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_, callback) => callback({ cancel: true })
    )
    const pet = BrowserWindow.getAllWindows()[0]
    if (pet.webContents.isLoading()) await once(pet.webContents, 'did-finish-load')
    await pet.webContents.executeJavaScript('window.api.openChatPanel()')
    const panel = BrowserWindow.getAllWindows().find((window) => window !== pet)
    if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
    panel.webContents.setBackgroundThrottling(false)
    const js = (code) => panel.webContents.executeJavaScript(code, true)
    const wait = async (code) => {
      const until = Date.now() + 5000
      while (!(await js(code))) {
        if (Date.now() > until) throw new Error(`Condition timed out: ${code}`)
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
    }
    const status = async () => {
      const result = await js('window.api.memoryStatus()')
      assert.equal(result.ok, true)
      return result.value
    }
    const send = async (text) => {
      const result = await js(`window.api.sendChat(${JSON.stringify(text)})`)
      assert.equal(result.ok, true)
    }
    const invoke = async (code) => {
      const result = await js(code)
      assert.equal(result.ok, true, JSON.stringify(result.error))
      return result.value
    }
    const click = async (text) => {
      await wait(
        `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled)`
      )
      await js(
        `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`
      )
    }
    const openPrivacy = async () => {
      await wait("!!document.querySelector('.chat-toolbar button')")
      await js("document.querySelector('.chat-toolbar button').click()")
      await wait("!!document.querySelector('.settings-privacy')")
      assert.equal(await js('!!document.querySelector(\'[aria-label="打开长期记忆"]\')'), false)
      assert.ok(
        await js(
          "document.querySelector('.settings-privacy').textContent.includes('额外 API 用量')"
        )
      )
    }
    const closePrivacy = async () => {
      await js('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      await wait("!!document.querySelector('.chat-toolbar')")
    }
    await wait('!!document.querySelector(\'[aria-label="聊天内容"]:not(:disabled)\')')
    assert.equal(panel.webContents.getLastWebPreferences().contextIsolation, true)
    assert.equal(panel.webContents.getLastWebPreferences().sandbox, true)
    assert.equal(panel.webContents.getLastWebPreferences().nodeIntegration, false)
    if (restoring) {
      const expected = JSON.parse(readFileSync(join(profile, 'auto-memory-expected.json'), 'utf8'))
      assert.deepEqual(await status(), expected)
      await openPrivacy()
      const before = (await js('window.api.getConversations()')).value
      await click('清除长期记忆数据')
      await wait('!!document.querySelector(\'[aria-label="确认清除长期记忆"]\')')
      await click('确认清除并暂停')
      await wait(
        "document.querySelector('.settings-privacy').textContent.includes('长期记忆已清除并暂停')"
      )
      assert.deepEqual((await status()).items, [])
      assert.equal((await status()).enabled, false)
      await js('window.api.enableMemory(true)')
      assert.deepEqual((await status()).items, [])
      assert.deepEqual((await js('window.api.getConversations()')).value, before)
      assert.equal(requests, 0)
      console.log(
        'Auto memory smoke: second Electron process restored exact sources/revisions; clear and resume never replay old chats'
      )
    } else {
      assert.equal((await status()).enabled, true)
      assert.equal((await js('window.api.saveChatKey("auto-memory-test-key")')).ok, true)
      await send('我喜欢咖啡。')
      await js('window.api.createConversation()')
      await send('以后请叫我小林。')
      await send('以后请叫我小周。')
      const snapshot = await status()
      assert.equal(snapshot.items.length, 2)
      const name = snapshot.items.find((item) => item.topic === '称呼')
      assert.equal(name.revisions[0].content, '以后请叫我小林。')
      await openPrivacy()
      assert.equal(await js("document.querySelectorAll('[data-memory-id]').length"), 0)
      // Retained compatibility IPC is tested separately from the intentionally removed forms.
      await invoke(
        `window.api.saveMemory(${JSON.stringify({ id: name.id, expectedUpdatedAt: name.updatedAt, topic: name.topic, content: '请称呼用户为小李', allowed: true })})`
      )
      const coffee = snapshot.items.find((item) => item.kind === 'preference')
      await invoke(`window.api.deleteMemory(${JSON.stringify(coffee.id)})`)
      assert.equal((await status()).items.length, 1)
      await closePrivacy()
      await send('我喜欢咖啡。')
      assert.equal((await status()).items.length, 1)
      await js('window.api.enableMemory(false)')
      await send('我喜欢栀子花。')
      await js('window.api.enableMemory(true)')
      assert.equal((await status()).items.length, 1)
      assert.equal(requests, 5, 'Only one transport request per chat, none for local extraction')
      writeFileSync(join(profile, 'auto-memory-expected.json'), JSON.stringify(await status()))
      await openPrivacy()
      await js(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      writeFileSync(
        join(profile, 'auto-memory.png'),
        (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
      )
      console.log(
        'Auto memory smoke: default collection, cross-session update, privacy UI, compatibility edit/delete, duplicate suppression and pause passed (explicit network substitute)'
      )
    }
    clearTimeout(watchdog)
    app.quit()
  } catch (error) {
    console.error(error.stack)
    app.exit(1)
  }
})
