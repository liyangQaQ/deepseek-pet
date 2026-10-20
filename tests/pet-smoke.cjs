/* eslint @typescript-eslint/no-require-imports: "off" -- Real Electron smoke entry. */
/* eslint @typescript-eslint/explicit-function-return-type: "off" -- JavaScript smoke entry. */
const { app, BrowserWindow, globalShortcut, session, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdtempSync, writeFileSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { spawn } = require('node:child_process')
const { screen } = require('electron')
const checkNative = process.argv.includes('--native')
const checkChatNative = checkNative || process.argv.includes('--chat-native')
const checkWindowControls = process.argv.includes('--window')
const checkAppearance = process.argv.includes('--appearance')
const checkShortcuts = process.argv.includes('--shortcuts')
const shortcutCallbacks = new Map()
if (checkShortcuts) {
  // Register with Electron normally; invoke captured callbacks to avoid injecting system keystrokes.
  const register = globalShortcut.register.bind(globalShortcut)
  const unregister = globalShortcut.unregister.bind(globalShortcut)
  globalShortcut.register = (key, callback) => {
    const ok = register(key, callback)
    if (ok) shortcutCallbacks.set(key, callback)
    return ok
  }
  globalShortcut.unregister = (key) => {
    shortcutCallbacks.delete(key)
    unregister(key)
  }
}
const nativePointer = (win, request) =>
  new Promise((resolve, reject) => {
    const data = { ...request, hwnd: win.getNativeWindowHandle().readBigUInt64LE().toString() }
    const child = spawn('python', [join(__dirname, 'windows-pointer.py'), JSON.stringify(data)], {
      windowsHide: true,
      timeout: 8000
    })
    let stdout = '',
      stderr = ''
    child.stdout.on('data', (part) => {
      stdout += part
    })
    child.stderr.on('data', (part) => {
      stderr += part
    })
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0
        ? resolve(JSON.parse(stdout))
        : reject(new Error(stderr || 'Native pointer probe failed'))
    )
  })
const { join, dirname, basename } = require('node:path')

// Never read daily user data, credentials, or connect to a real service.
const checkMemory = process.argv.includes('--memory')
const checkSessions = process.argv.includes('--sessions') || checkMemory
const checkQuality = process.argv.includes('--quality')
const checkSearch = process.argv.includes('--search')
const restoring = process.argv.includes('--restore')
const profile = checkSessions
  ? process.env.DEEPSEEK_PET_TEST_PROFILE
  : mkdtempSync(join(tmpdir(), 'deepseek-pet-ui-'))
assert.ok(profile)
assert.equal(dirname(profile), tmpdir())
assert.ok(
  basename(profile).startsWith(checkSessions ? 'deepseek-pet-sessions-' : 'deepseek-pet-ui-')
)
app.setPath('userData', profile)
const checkIdle = process.argv.includes('--idle')
if (checkIdle) {
  writeFileSync(
    join(profile, 'settings.json'),
    JSON.stringify({ size: 'medium', alwaysOnTop: true, animationsEnabled: false, idleMinutes: 2 })
  )
}
writeFileSync(
  join(profile, 'push-to-talk.json'),
  JSON.stringify({ enabled: false, key: 'F8', ctrl: true, alt: false, shift: true })
)
if (!restoring)
  writeFileSync(
    join(profile, 'chat-settings.json'),
    JSON.stringify({
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      mockMode: true,
      personalityId: 'gentle'
    })
  )
const longAnswer =
  '概念与解释\n' + '技术段落：保留换行、公式与例子。\n'.repeat(600) + '\n完整结尾🙂'
if (checkQuality && !restoring) {
  const { randomUUID } = require('node:crypto')
  const sessionId = randomUUID(),
    now = new Date().toISOString()
  writeFileSync(
    join(profile, 'conversations.json'),
    JSON.stringify({
      version: 1,
      activeSessionId: sessionId,
      sessions: [
        {
          id: sessionId,
          title: '长回答显示回归',
          createdAt: now,
          updatedAt: now,
          messages: [
            {
              id: randomUUID(),
              sessionId,
              createdAt: now,
              role: 'user',
              content: '详细解释一个技术概念'
            },
            {
              id: randomUUID(),
              sessionId,
              createdAt: now,
              role: 'assistant',
              content: longAnswer,
              mock: false,
              truncated: true,
              finishReason: 'length'
            }
          ]
        }
      ]
    })
  )
}
const openedSources = []
if (checkSearch) {
  const { randomUUID } = require('node:crypto')
  const sessionId = randomUUID(),
    now = new Date().toISOString()
  writeFileSync(
    join(profile, 'conversations.json'),
    JSON.stringify({
      version: 1,
      activeSessionId: sessionId,
      sessions: [
        {
          id: sessionId,
          title: 'Explicit search fixture',
          createdAt: now,
          updatedAt: now,
          messages: [
            {
              id: randomUUID(),
              sessionId,
              createdAt: now,
              role: 'user',
              content: 'Explicit simulated search request',
              search: {
                provider: 'deepseek',
                query: 'Electron documentation',
                searchedAt: now,
                sources: [
                  {
                    id: 1,
                    title: 'Electron BrowserWindow',
                    url: 'https://www.electronjs.org/docs/latest/api/browser-window',
                    snippet: 'Explicit test search fixture, not a real search response.'
                  }
                ]
              }
            },
            {
              id: randomUUID(),
              sessionId,
              createdAt: now,
              role: 'assistant',
              content: '**综合回答**：这是一段*说明*【6】。[1]\n`2 * 3`',
              mock: true,
              truncated: false
            }
          ]
        }
      ]
    })
  )
  // Only substitute the external browser boundary in this isolated test.
  require('electron').shell.openExternal = async (url) => {
    openedSources.push(url)
  }
}
require('../out/main/index.js')

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['https://*/*', 'http://*/*'] },
    (_details, callback) => callback({ cancel: true })
  )
  const win = BrowserWindow.getAllWindows()[0]
  const js = (code) => win.webContents.executeJavaScript(code, true)
  const waitFor = async (code, execute = js) => {
    const until = Date.now() + 5000
    while (!(await execute(code))) {
      if (Date.now() > until) throw new Error(`UI condition timed out: ${code}`)
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
  }
  let stage = 'startup'
  const watchdog = setTimeout(
    () => {
      console.error('Smoke stalled at', stage)
      app.exit(1)
    },
    checkIdle ? 160000 : checkAppearance ? 60000 : checkSessions ? 45000 : 20000
  )
  try {
    assert.ok(win, 'application created its window')
    if (win.webContents.isLoading()) await once(win.webContents, 'did-finish-load')
    await waitFor(
      "document.querySelector('.pet-character') && [...document.images].every(i => i.complete && i.naturalWidth === 1254)"
    )
    assert.equal(await js('document.body.innerText.trim()'), '')
    assert.equal(await js("document.querySelector('.pet-voice-status')"), null)
    for (const name of ['sleep', 'angry']) {
      const sprite = nativeImage.createFromPath(
        join(__dirname, '..', 'resources', 'transparent', `${name}.png`)
      )
      assert.deepEqual(sprite.getSize(), { width: 1254, height: 1254 })
      const pixels = sprite.toBitmap()
      let clear = 0,
        opaque = 0,
        soft = 0
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] === 0) clear++
        else if (pixels[i] >= 240) opaque++
        else soft++
      }
      assert.ok(
        clear > 100000 && opaque > 500000 && soft > 0,
        `${name} must contain real alpha and intact foreground`
      )
    }
    assert.equal(await js("document.querySelectorAll('.pet-actions button').length"), 2)
    assert.equal(
      await js("getComputedStyle(document.querySelector('.pet-image')).objectFit"),
      'contain'
    )
    assert.equal(
      await js("getComputedStyle(document.querySelector('.pet-image-drag')).webkitAppRegion"),
      'no-drag'
    )
    assert.equal(
      await js("getComputedStyle(document.querySelector('.pet-actions button')).webkitAppRegion"),
      'no-drag'
    )
    assert.equal(await js('getComputedStyle(document.body).backgroundColor'), 'rgba(0, 0, 0, 0)')
    assert.equal(win.isAlwaysOnTop(), true)
    const preferences = win.webContents.getLastWebPreferences()
    assert.equal(preferences.contextIsolation, true)
    assert.equal(preferences.nodeIntegration, false)
    assert.equal(preferences.sandbox, true)
    const shortcutRegistered = globalShortcut.isRegistered('Control+Shift+Space')

    if (process.argv.includes('--size')) {
      stage = 'size slider, persistence, rendering and small control hit testing'
      await js('window.api.openChatPanel()')
      const panel = BrowserWindow.getAllWindows().find((window) => window !== win)
      if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
      panel.webContents.setBackgroundThrottling(false)
      win.webContents.setBackgroundThrottling(false)
      const panelJs = (code) => panel.webContents.executeJavaScript(code, true)
      await waitFor("!!document.querySelector('.chat-toolbar button')", panelJs)
      await panelJs("document.querySelector('.chat-toolbar button').click()")
      await waitFor(
        "!!document.querySelector('#pet-size') && !document.querySelector('#pet-size').disabled",
        panelJs
      )
      assert.deepEqual(
        await panelJs(
          "(() => { const s = document.querySelector('#pet-size'); return [s.min, s.max, s.step, s.value]; })()"
        ),
        ['20', '140', '1', '70']
      )
      for (const size of [70, 40, 35, 30, 25, 20, 21, 140, 20]) {
        await panelJs(
          `(() => { const s = document.querySelector('#pet-size'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, '${size}'); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`
        )
        await waitFor(`(async () => (await window.api.getSettings()).size === ${size})()`, panelJs)
        await waitFor(
          `document.querySelector('.pet-stage').style.getPropertyValue('--pet-scale') === '${size / 100}'`
        )
        if (size !== 70)
          assert.equal(JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).size, size)
        const bounds = win.getContentBounds()
        // Windows DIP/device-pixel conversion can round either edge by one DIP.
        assert.ok(Math.abs(bounds.width - Math.round(2.8 * size)) <= 1)
        assert.ok(Math.abs(bounds.height - Math.round(3.4 * size)) <= 1)
        win.webContents.send('pet:hover', true)
        await waitFor("document.querySelector('.pet-character').dataset.hovered === 'true'")
        const metrics = await js(`(() => {
          const image = document.querySelector('.pet-image:not([hidden])').getBoundingClientRect();
          const buttons = [...document.querySelectorAll('.pet-actions button')].map(button => {
            const r = button.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === button };
          });
          return { width: image.width, height: image.height, buttons };
        })()`)
        assert.ok(Math.abs(metrics.width - (256 * size) / 100) < 1)
        assert.ok(Math.abs(metrics.height - (280 * size) / 100) < 1)
        for (const b of metrics.buttons) {
          assert.ok(b.x >= 0 && b.y >= 0 && b.right <= bounds.width && b.bottom <= bounds.height)
          assert.ok(b.width >= 23.9 && b.height >= 23.9 && b.hit, JSON.stringify(b))
        }
        await js(
          'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
        )
        writeFileSync(
          join(profile, `size-${size}.png`),
          (await win.webContents.capturePage()).toPNG()
        )
      }
      await panelJs('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      await waitFor("!!document.querySelector('.chat-toolbar')", panelJs)
      panel.hide()
      // Exercise the rendered chat button at the minimum size, not an IPC shortcut.
      const point = await js(
        "(() => { const r = document.querySelector('.pet-actions button').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()"
      )
      win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
      const openDeadline = Date.now() + 5000
      while (!panel.isVisible() && Date.now() < openDeadline)
        await new Promise((resolve) => setTimeout(resolve, 20))
      assert.equal(panel.isVisible(), true)
      console.log(
        JSON.stringify({ ok: true, sizeRange: '20-140', screenshots: profile, persistedSize: 20 })
      )
      clearTimeout(watchdog)
      app.quit()
      return
    }

    const screenshot = join(profile, 'pet.png')
    if (restoring) {
      stage = 'application restart recovery'
      await js('window.api.openChatPanel()')
      const panel = BrowserWindow.getAllWindows().find((window) => window !== win)
      if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
      const panelJs = (code) => panel.webContents.executeJavaScript(code, true)
      const expected = JSON.parse(readFileSync(join(profile, 'sessions-expected.json'), 'utf8'))
      await waitFor(
        `document.querySelectorAll('.chat-message').length === ${expected.messages.length}`,
        panelJs
      )
      const restored = await panelJs('window.api.getConversations()')
      assert.equal(restored.ok, true)
      assert.deepEqual(restored.value, expected)
      assert.equal(restored.value.activeSessionId, restored.value.primarySessionId)
      if (expected.hasMore) {
        await panelJs(
          "[...document.querySelectorAll('button')].find(b=>b.textContent==='加载更早消息').click()"
        )
        await waitFor("document.querySelectorAll('.chat-message').length === 56", panelJs)
        const displayed = await panelJs(
          "[...document.querySelectorAll('.chat-message.user p')].map(p=>p.textContent)"
        )
        assert.equal(displayed.at(-1), 'timeline-page-24')
      }
      assert.equal((await panelJs('window.api.chatStatus()')).value.config.replyLength, 'detailed')
      assert.equal((await panelJs('window.api.chatStatus()')).value.config.role.name, '海盐')
      assert.ok(
        await panelJs("document.querySelector('.chat-toolbar').textContent.includes('海盐')")
      )
      await panelJs("document.querySelector('.chat-toolbar button').click()")
      await waitFor('!!document.querySelector(\'[aria-label="打开角色设置"]\')', panelJs)
      await panelJs('document.querySelector(\'[aria-label="打开角色设置"]\').click()')
      await waitFor('!!document.querySelector(\'[aria-label="角色名称"]\')', panelJs)
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="角色名称"]\').value'),
        '海盐'
      )
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="性格特点"]\').value'),
        '理性、幽默'
      )
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="回答长度"]\').value'),
        'detailed'
      )
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="相处模式"]\').value'),
        'study'
      )
      await panelJs('document.querySelector(\'[aria-label="返回设置"]\').click()')
      await panelJs('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="历史会话"]\').value'),
        expected.activeSessionId
      )
      await panelJs(`window.api.selectConversation(${JSON.stringify(expected.sessions[1].id)})`)
      await waitFor("document.querySelectorAll('.chat-message').length === 2", panelJs)
      assert.ok(
        await panelJs(
          "document.querySelector('.chat-log').textContent.includes('only-second-session')"
        )
      )
      await panelJs(
        "[...document.querySelectorAll('button')].find(b=>b.textContent==='返回主会话').click()"
      )
      await waitFor(
        `document.querySelectorAll('.chat-message').length === ${expected.messages.length}`,
        panelJs
      )
      assert.equal(
        (await panelJs('window.api.getConversations()')).value.activeSessionId,
        expected.primarySessionId
      )
      await panelJs(`window.api.selectConversation(${JSON.stringify(expected.sessions[1].id)})`)
      await waitFor("document.querySelectorAll('.chat-message').length === 2", panelJs)
      console.log(
        'Smoke: separate Electron process restored exact session/message IDs, selection and history'
      )
      if (checkMemory) {
        stage = 'memory restart recovery and clearing'
        const saved = (await panelJs('window.api.memoryStatus()')).value
        assert.equal(saved.enabled, true)
        assert.equal(saved.items.length, 1)
        assert.equal(saved.items[0].content, '长期学习TypeScript，目标是完成桌宠项目')
        const expectedMemory = JSON.parse(
          readFileSync(join(profile, 'memory-expected.json'), 'utf8')
        )
        assert.deepEqual(saved, expectedMemory)
        await panelJs("document.querySelector('.chat-toolbar button').click()")
        await waitFor("!!document.querySelector('.settings-privacy')", panelJs)
        assert.equal(
          await panelJs('!!document.querySelector(\'[aria-label="打开长期记忆"]\')'),
          false
        )
        await panelJs(
          "[...document.querySelectorAll('button')].find(b => b.textContent === '清除长期记忆数据').click()"
        )
        await panelJs(
          "[...document.querySelectorAll('button')].find(b => b.textContent === '确认清除并暂停').click()"
        )
        await waitFor(
          '(async () => { const data = (await window.api.memoryStatus()).value; return !data.enabled && data.items.length === 0 })()',
          panelJs
        )
        assert.deepEqual((await panelJs('window.api.memoryStatus()')).value, {
          version: 2,
          enabled: false,
          items: [],
          organizer: { mode: 'local', lastRunAt: null, error: null },
          semantic: { status: 'idle', lastRunAt: null, error: null }
        })
        assert.equal((await panelJs('window.api.getConversations()')).value.messages.length, 2)
        console.log(
          'Smoke: exact confirmed memories restored across processes; clear removes all and disables without deleting history'
        )
        await panelJs('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      }
      stage = 'delete historical conversations'
      const memoryBeforeDelete = (await panelJs('window.api.memoryStatus()')).value
      const originalHistory = (await panelJs('window.api.getConversations()')).value
      await panelJs("document.querySelector('.conversation-delete').click()")
      await waitFor('!!document.querySelector(\'[aria-label="确认删除会话"]\')', panelJs)
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      writeFileSync(
        join(profile, 'delete-session.png'),
        (await panel.webContents.capturePage()).toPNG()
      )
      await panelJs(
        "[...document.querySelector('[aria-label=\"确认删除会话\"]').querySelectorAll('button')].find(b=>b.textContent==='取消').click()"
      )
      assert.deepEqual((await panelJs('window.api.getConversations()')).value, originalHistory)
      for (let index = 0; index < 2; index++) {
        await panelJs("document.querySelector('.conversation-delete').click()")
        await panelJs(
          "[...document.querySelectorAll('button')].find(b=>b.textContent==='确认删除会话').click()"
        )
        await waitFor(
          '!document.querySelector(\'[aria-label="确认删除会话"]\') && !document.querySelector(\'[aria-label="聊天内容"]\').disabled',
          panelJs
        )
        const current = (await panelJs('window.api.getConversations()')).value
        assert.equal(current.sessions.length, 1)
        if (index === 0) assert.equal(current.activeSessionId, expected.activeSessionId)
        else {
          assert.equal(current.messages.length, 0)
          assert.notEqual(current.activeSessionId, expected.activeSessionId)
        }
      }
      assert.deepEqual((await panelJs('window.api.memoryStatus()')).value, memoryBeforeDelete)
      const persisted = JSON.parse(
        readFileSync(join(profile, 'conversation-manifest.json'), 'utf8')
      ).state
      assert.equal(persisted.sessions.length, 1)
      assert.equal(persisted.primarySessionId, persisted.activeSessionId)
      assert.equal((await panelJs('window.api.getConversations()')).value.messages.length, 0)
      console.log(
        'Smoke: cancel/delete active and final history through React, persistence and independent memory passed'
      )
      clearTimeout(watchdog)
      app.quit()
      return
    }
    const matteConfig = require('../scripts/pet-matte.config.json')
    for (const [name, config] of Object.entries(matteConfig)) {
      const image = nativeImage.createFromPath(
        join(__dirname, '../resources/transparent', `${name}.png`)
      )
      const pixels = image.toBitmap()
      for (const [x, y] of config.backgroundSeeds) {
        assert.equal(pixels[(y * image.getSize().width + x) * 4 + 3], 0, `${name} gap ${x},${y}`)
      }
    }
    stage = 'capture'
    console.log('Smoke: capture pet')
    win.show()
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    writeFileSync(
      screenshot,
      (await win.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
    )

    if (checkAppearance) {
      stage = 'body clicks, drag exclusion, angry duration and cooldown'
      win.show()
      win.focus()
      const point = await js(
        "(() => { const r=document.querySelector('.pet-image-drag').getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)} })()"
      )
      const tap = async (drag = false) => {
        win.webContents.sendInputEvent({ type: 'mouseMove', ...point })
        win.webContents.sendInputEvent({
          type: 'mouseDown',
          ...point,
          button: 'left',
          clickCount: 1
        })
        if (drag) win.webContents.sendInputEvent({ type: 'mouseMove', x: point.x + 20, y: point.y })
        await new Promise((resolve) => setTimeout(resolve, 30))
        win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
      for (let i = 0; i < 5; i++) await tap(true)
      assert.equal(
        await js("document.querySelector('.pet-character').dataset.appearance"),
        'normal'
      )
      for (let i = 0; i < 4; i++) await tap()
      assert.equal(
        await js("document.querySelector('.pet-character').dataset.appearance"),
        'normal'
      )
      await tap()
      await waitFor("document.querySelector('.pet-character').dataset.appearance === 'angry'")
      const began = Date.now()
      writeFileSync(join(profile, 'angry.png'), (await win.webContents.capturePage()).toPNG())
      for (let i = 0; i < 5; i++) await tap()
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 4100 - (Date.now() - began))))
      assert.equal(
        await js("document.querySelector('.pet-character').dataset.appearance"),
        'normal'
      )
      for (let i = 0; i < 5; i++) await tap()
      assert.equal(
        await js("document.querySelector('.pet-character').dataset.appearance"),
        'normal'
      )
      win.hide()
      await new Promise((resolve) => setTimeout(resolve, 100))
      win.show()
      await waitFor("document.querySelector('.pet-character').dataset.appearance === 'normal'")
      console.log(
        'Smoke: body-only five clicks, drag exclusion, fixed angry duration, cooldown and hide/show passed'
      )
    }
    if (checkIdle) {
      stage = 'idle deadline'
      await js(
        "document.querySelector('main').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))"
      )
      console.log('Smoke: waiting for tired at one minute, then sleep at two minutes')
      await new Promise((resolve) => setTimeout(resolve, 62000))
      assert.equal(await js("document.querySelector('.pet-character').dataset.appearance"), 'tired')
      assert.equal(await js('!document.querySelector(\'img[src*="tired-"]\').hidden'), true)
      writeFileSync(join(profile, 'tired.png'), (await win.webContents.capturePage()).toPNG())
      await new Promise((resolve) => setTimeout(resolve, 63000))
      const isSleeping = "document.querySelector('.pet-character').dataset.appearance === 'sleep'"
      assert.equal(await js(isSleeping), true)
      assert.equal(await js('!document.querySelector(\'img[src*="sleep-"]\').hidden'), true)
      writeFileSync(join(profile, 'sleep.png'), (await win.webContents.capturePage()).toPNG())
      win.blur()
      win.focus()
      await js(`(() => {
        const stage = document.querySelector('main');
        stage.dispatchEvent(new PointerEvent('pointerenter'));
        stage.dispatchEvent(new PointerEvent('pointerleave'));
        window.dispatchEvent(new Event('focus'));
      })()`)
      assert.equal(await js(isSleeping), true, 'hover and focus must not wake the pet')
      await js(
        "document.querySelector('main').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}))"
      )
      await waitFor("document.querySelector('.pet-character').dataset.appearance === 'normal'")
      console.log('Smoke: real idle image, hover/focus retention and click wake passed')
    }

    // Cold normal-state opening, with no keyboard focus or appearance change to prime the hit area.
    stage = 'chat'
    console.log('Smoke: open chat')
    if (!checkIdle)
      assert.equal(
        await js("document.querySelector('.pet-character').dataset.appearance"),
        'normal'
      )
    // Chromium hit testing checks the shared hover area and the button's no-drag region.
    if (!checkNative) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 140, y: 140 })
      await waitFor("getComputedStyle(document.querySelector('.pet-actions')).opacity === '1'")
    }
    const button = await js(`(() => {
      const r = document.querySelector('.pet-actions button').getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`)
    if (checkNative) {
      const bounds = win.getBounds()
      win.moveTop()
      await nativePointer(win, {
        hover: screen.dipToScreenPoint({ x: bounds.x + 140, y: bounds.y + 140 }),
        target: screen.dipToScreenPoint({ x: bounds.x + button.x, y: bounds.y + button.y })
      })
      console.log(
        'Smoke: first normal-state click used Windows native input and verified HWND hit target'
      )
    } else {
      win.webContents.sendInputEvent({ type: 'mouseMove', ...button })
      await waitFor("getComputedStyle(document.querySelector('.pet-actions')).opacity === '1'")
      win.webContents.sendInputEvent({
        type: 'mouseDown',
        ...button,
        button: 'left',
        clickCount: 1
      })
    }
    await waitFor(`document.querySelector('.pet-stage').dataset.actionError !== 'true'`)
    const untilPanel = Date.now() + 5000
    while (BrowserWindow.getAllWindows().length < 2) {
      if (Date.now() > untilPanel) throw new Error('Actual chat button did not open the window')
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    assert.equal(BrowserWindow.getAllWindows().length, 2)
    // Open on the first press even if mouseup is delivered to the newly focused window.
    if (!checkNative)
      win.webContents.sendInputEvent({ type: 'mouseUp', ...button, button: 'left', clickCount: 1 })
    const panel = BrowserWindow.getAllWindows().find((window) => window !== win)
    const visibleDeadline = Date.now() + 5000
    while (!panel.isVisible()) {
      if (Date.now() > visibleDeadline)
        throw new Error(
          'First press created a hidden chat window: ' +
            JSON.stringify({
              id: panel.id,
              title: panel.getTitle(),
              minimized: panel.isMinimized(),
              bounds: panel.getBounds(),
              windows: BrowserWindow.getAllWindows().map((w) => ({
                id: w.id,
                visible: w.isVisible(),
                min: w.isMinimized()
              }))
            })
        )
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    assert.equal(panel.isVisible(), true)
    if (checkNative) {
      panel.hide()
      win.moveTop()
      const before = win.getBounds()
      const start = screen.dipToScreenPoint({ x: before.x + 140, y: before.y + 140 })
      const end = screen.dipToScreenPoint({ x: before.x + 180, y: before.y + 160 })
      await nativePointer(win, {
        mode: 'drag',
        hover: start,
        target: start,
        end,
        hold: 0.3,
        steps: 6
      })
      const after = win.getBounds()
      assert.ok(
        Math.abs(after.x - before.x - 40) <= 2 && Math.abs(after.y - before.y - 20) <= 2,
        'native image drag must move window'
      )
      console.log('Smoke: Windows native image drag and release passed')
      panel.show()
    }
    panel.webContents.setBackgroundThrottling(false)
    const panelJs = (code) => panel.webContents.executeJavaScript(code, true)
    stage = 'load chat'
    if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
    await waitFor('!!document.querySelector(\'[aria-label="聊天内容"]:not(:disabled)\')', panelJs)
    assert.equal(await panelJs("!!document.querySelector('.chat-compose .context-ring')"), true)
    // Install the explicit denial fixture before any shortcut or microphone action.
    await panelJs(
      `Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => { throw new DOMException('fixture', 'NotAllowedError'); } })`
    )
    if (checkShortcuts) {
      stage = 'shortcut configuration, conflicts and mode lifecycle'
      assert.equal((await panelJs('window.api.getShortcuts()')).voiceEnabled, false)
      await panelJs("document.querySelector('.chat-toolbar button').click()")
      await waitFor(
        '!!document.querySelector(\'[aria-label="桌宠显隐快捷键"]:not(:disabled)\')',
        panelJs
      )
      const config = { petToggle: 'Control+Alt+Shift+F10', voiceToggle: 'Control+T' }
      await panelJs(`(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        for (const [label, value] of ${JSON.stringify([
          ['桌宠显隐快捷键', config.petToggle],
          ['语音输入快捷键', 'control+t']
        ])}) {
          const input = document.querySelector('[aria-label="' + label + '"]');
          set.call(input, value); input.dispatchEvent(new Event('input', {bubbles: true}));
        }
      })()`)
      await panelJs(
        "[...document.querySelectorAll('button')].find(b=>b.textContent.includes('保存快捷键 /')).click()"
      )
      await waitFor(
        '!document.querySelector(\'[aria-label="全局快捷键设置"] fieldset\').disabled',
        panelJs
      )
      const firstStatus = await panelJs('window.api.getShortcuts()')
      const controlTAvailable = !firstStatus.error
      if (!controlTAvailable) {
        assert.match(firstStatus.error, /Control\+T.*占用/)
        config.voiceToggle = 'Control+Alt+Shift+F11'
        const fallback = await panelJs(`window.api.configureShortcuts(${JSON.stringify(config)})`)
        assert.equal(fallback.error, '', 'fallback bindings must register successfully')
        console.log(
          'Smoke: Control+T is occupied in this environment; explicit conflict shown, testing available fallback'
        )
      }
      await waitFor(
        `(async()=> (await window.api.getShortcuts()).config.petToggle === '${config.petToggle}')()`,
        panelJs
      )
      assert.deepEqual(JSON.parse(readFileSync(join(profile, 'shortcuts.json'), 'utf8')), config)
      assert.equal(globalShortcut.isRegistered(config.petToggle), true)
      assert.equal(globalShortcut.isRegistered(config.voiceToggle), true)
      win.show()
      shortcutCallbacks.get(config.petToggle)()
      assert.equal(win.isVisible(), false)
      shortcutCallbacks.get(config.petToggle)()
      assert.equal(win.isVisible(), true)
      assert.equal(
        await panelJs('!!document.querySelector(\'[aria-label="按住说话设置"]\')'),
        false
      )
      shortcutCallbacks.get(config.voiceToggle)()
      await waitFor('!!document.querySelector(\'[aria-label="聊天内容"]\')', panelJs)
      await waitFor("(async()=> (await window.api.getChatPanelState()).voice === 'error')()")
      assert.ok(
        await panelJs("document.querySelector('.chat-error').textContent"),
        'shortcut must request the microphone and report the explicit permission-denial fixture'
      )
      await panelJs('window.api.setVoiceMode(false)')
      await waitFor('(async()=> !(await window.api.getShortcuts()).voiceEnabled)()')
      const conflict = { ...config, voiceToggle: config.petToggle }
      const rejected = await panelJs(`window.api.configureShortcuts(${JSON.stringify(conflict)})`)
      assert.ok(rejected.error)
      assert.deepEqual(rejected.config, config)
      assert.equal(globalShortcut.isRegistered(config.petToggle), true)
      const restored = await panelJs(
        'window.api.configureShortcuts({petToggle:"Control+Shift+Space",voiceToggle:"Control+Shift+F9"})'
      )
      if (restored.error) {
        // Another running app may own the defaults; keep the known working custom bindings.
        assert.deepEqual(restored.config, config)
      }
      await waitFor('!!document.querySelector(\'[aria-label="聊天内容"]\')', panelJs)
      console.log(
        'Smoke: persisted custom shortcuts, real Electron registration/callbacks, hide/show, duplicate rejection and microphone activation passed'
      )
    }
    assert.equal(
      await panelJs("document.querySelectorAll('.chat-panel > .cloud-notice').length"),
      0
    )
    assert.equal(
      await panelJs("document.querySelector('.context-meter summary').textContent.trim()"),
      ''
    )
    if (checkChatNative) {
      stage = 'native chat title drag'
      await waitFor("!!document.querySelector('.context-details strong')", panelJs)
      panel.setAlwaysOnTop(true)
      panel.show()
      panel.moveTop()
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      const before = panel.getBounds()
      const point = await panelJs(`(() => {
        const rect = document.querySelector('.chat-titlebar h1').getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
      })()`)
      const start = screen.dipToScreenPoint({
        x: Math.round(before.x + point.x),
        y: Math.round(before.y + point.y)
      })
      const end = screen.dipToScreenPoint({
        x: Math.round(before.x + point.x + 40),
        y: Math.round(before.y + point.y + 20)
      })
      await nativePointer(panel, {
        mode: 'drag',
        hover: start,
        target: start,
        end,
        hold: 0.3,
        steps: 6
      })
      const after = panel.getBounds()
      assert.deepEqual(
        { width: after.width, height: after.height },
        { width: before.width, height: before.height },
        'dragging must preserve exact window dimensions'
      )
      assert.ok(
        Math.abs(after.x - before.x - 40) <= 2 && Math.abs(after.y - before.y - 20) <= 2,
        `native chat title drag must move the chat window: ${JSON.stringify({ before, after })}`
      )
      console.log('Smoke: Windows native chat title drag passed')
      panel.setAlwaysOnTop(false)
    }
    assert.equal(panel.webContents.getURL().endsWith('#chat'), true)
    if (checkWindowControls) {
      stage = 'window minimize, maximize, restore, fullscreen and Escape'
      const normal = panel.getBounds()
      await panelJs('document.querySelector(\'[aria-label="最大化"]\').click()')
      await waitFor(
        "(async()=> (await window.api.controlChatWindow('status')).maximized)()",
        panelJs
      )
      assert.equal(panel.isMaximized(), true)
      assert.equal(
        await panelJs("document.querySelector('.chat-window').classList.contains('is-fullscreen')"),
        false
      )
      await waitFor('!!document.querySelector(\'[aria-label="还原窗口"]\')', panelJs)
      await panelJs('document.querySelector(\'[aria-label="还原窗口"]\').click()')
      await waitFor(
        "(async()=> !(await window.api.controlChatWindow('status')).maximized)()",
        panelJs
      )
      assert.ok(Math.abs(panel.getBounds().width - normal.width) <= 2)
      await panelJs('document.querySelector(\'[aria-label="全屏"]\').click()')
      await waitFor(
        "(async()=> (await window.api.controlChatWindow('status')).fullscreen)()",
        panelJs
      )
      await waitFor(
        "document.querySelector('.chat-window').classList.contains('is-fullscreen')",
        panelJs
      )
      assert.equal(
        await panelJs("getComputedStyle(document.querySelector('.chat-titlebar')).display"),
        'none'
      )
      assert.equal(
        await panelJs("getComputedStyle(document.querySelector('.chat-toolbar')).display"),
        'none'
      )
      assert.ok(await panelJs('!!document.querySelector(\'[aria-label="退出沉浸全屏"]\')'))
      assert.ok(
        await panelJs(
          `(() => { const button = document.querySelector('.exit-fullscreen'), rect = button.getBoundingClientRect(); return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button; })()`
        ),
        'Fullscreen exit must be above the chat surface and receive real pointer input'
      )
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      writeFileSync(
        join(profile, 'immersive-fullscreen.png'),
        (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
      )
      panel.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      panel.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      await waitFor(
        "(async()=> !(await window.api.controlChatWindow('status')).fullscreen)()",
        panelJs
      )
      assert.equal(panel.isVisible(), true, 'Escape exits fullscreen without closing chat')
      panel.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F11' })
      panel.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F11' })
      await waitFor(
        "(async()=> (await window.api.controlChatWindow('status')).fullscreen)()",
        panelJs
      )
      await waitFor('!!document.querySelector(\'[aria-label="退出全屏"]\')', panelJs)
      await panelJs('document.querySelector(\'[aria-label="退出沉浸全屏"]\').click()')
      await waitFor(
        "(async()=> !(await window.api.controlChatWindow('status')).fullscreen)()",
        panelJs
      )
      await panelJs('document.querySelector(\'[aria-label="最小化"]\').click()')
      const deadline = Date.now() + 3000
      while (!panel.isMinimized()) {
        if (Date.now() > deadline) throw Error('minimize failed')
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
      await js('window.api.openChatPanel()')
      assert.equal(panel.isMinimized(), false)
      assert.equal(BrowserWindow.getAllWindows().length, 2)
      console.log(
        'Smoke: window maximize/restore, fullscreen button/F11/Escape, minimize and reuse passed'
      )
    }
    assert.equal(
      await panelJs('document.querySelector(\'[aria-label="本次联网搜索"]\').checked'),
      false
    )
    if (checkSearch) {
      stage = 'search UI and source browser boundary'
      assert.equal(
        await panelJs(
          'document.querySelectorAll(\'.search-sources, [aria-label="网页来源"]\').length'
        ),
        0
      )
      assert.deepEqual(openedSources, [])
      assert.equal(
        await panelJs("document.querySelector('.message-content').textContent.includes('【6】')"),
        false
      )
      assert.equal(
        await panelJs("document.querySelector('.message-content').textContent.includes('[1]')"),
        false
      )
      assert.equal(
        await panelJs("document.querySelector('.message-content strong').textContent"),
        '综合回答'
      )
      assert.equal(
        await panelJs("document.querySelector('.message-content em').textContent"),
        '说明'
      )
      assert.equal(
        await panelJs("document.querySelector('.message-content code').textContent"),
        '2 * 3'
      )
      assert.equal(
        (await panelJs('window.api.getConversations()')).value.messages[0].search.sources.length,
        1
      )
      await panelJs('document.querySelector(\'[aria-label="本次联网搜索"]\').click()')
      await panelJs(`(() => {
        const input=document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Search should fail honestly in mock mode');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`)
      await panelJs("document.querySelector('.chat-compose').requestSubmit()")
      await waitFor(
        "document.querySelector('.chat-error')?.textContent.includes('模拟模式不会访问搜索服务')",
        panelJs
      )
      assert.equal(
        await panelJs("document.querySelector('textarea').value"),
        'Search should fail honestly in mock mode'
      )
      assert.equal(await panelJs("document.querySelectorAll('.chat-message.assistant').length"), 1)
      writeFileSync(
        join(profile, 'search.png'),
        (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
      )
      await panelJs('document.querySelector(\'[aria-label="新建会话"]\').click()')
      await waitFor("document.querySelectorAll('.chat-message').length === 0", panelJs)
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="本次联网搜索"]\').checked'),
        true
      )
      console.log(
        'Smoke: unified search answer hides webpage cards, preserves internal evidence and reports honest search failure'
      )
      await panelJs('document.querySelector(\'[aria-label="本次联网搜索"]\').click()')
    }
    if (checkQuality) {
      stage = 'long reply display'
      assert.ok(
        await panelJs(`(() => {
        const log = document.querySelector('.chat-log');
        const user = document.querySelector('.chat-message.user');
        const ai = document.querySelector('.chat-message.assistant');
        const a = getComputedStyle(user), b = getComputedStyle(ai);
        const ur = user.getBoundingClientRect(), ar = ai.getBoundingClientRect(), lr = log.getBoundingClientRect();
        const textTop = (el) => el.querySelector('.message-content').getBoundingClientRect().top - el.querySelector('small').getBoundingClientRect().bottom;
        return a.padding === b.padding && Math.abs(textTop(user)-textTop(ai)) < 1 &&
          ur.right <= lr.right && ar.left >= lr.left && Math.abs(ur.left-ar.left) < 1 && Math.abs(ur.right-ar.right) < 1 && Math.abs(ur.width-ar.width) < 1 &&
          log.scrollWidth <= log.clientWidth + 1;
      })()`),
        'stacked bubbles must have matching left/right edges and width, independent of text length'
      )
      assert.equal(
        await panelJs("document.querySelector('.chat-message.assistant p').textContent"),
        longAnswer
      )
      assert.equal(
        await panelJs(
          "getComputedStyle(document.querySelector('.chat-message.assistant p')).whiteSpace"
        ),
        'pre-wrap'
      )
      assert.ok(
        await panelJs(
          "document.querySelector('.chat-message.assistant [role=status]').textContent.includes('模型达到')"
        )
      )
      await panelJs(
        "document.querySelector('.chat-log').scrollTop = document.querySelector('.chat-log').scrollHeight"
      )
      assert.ok(await panelJs("document.querySelector('.chat-log').scrollTop > 0"))
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      assert.ok(
        await panelJs(`(() => {
        const p = document.querySelector('.chat-message.assistant p');
        const range = document.createRange();
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let node, last; while ((node = walker.nextNode())) last = node;
        range.setStart(last, Math.max(0, last.textContent.length - 8));
        range.setEnd(last, last.textContent.length);
        const tail = range.getBoundingClientRect(), log = document.querySelector('.chat-log').getBoundingClientRect();
        return tail.top >= log.top && tail.bottom <= log.bottom + 1;
      })()`)
      )
      writeFileSync(
        join(profile, 'long-reply.png'),
        (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
      )
      const size = panel.getSize()
      panel.setSize(360, 620)
      // Exercise the real stylesheet at minimum width with multiline/unbroken text and fenced-code DOM.
      await panelJs(`(() => {
        document.querySelector('.chat-message.user .message-content p').textContent = '多行用户消息\\n' + 'long_word_'.repeat(50);
        const content = document.querySelector('.chat-message.assistant .message-content');
        const paragraph = document.createElement('p'); paragraph.textContent = '说明文字与代码块保持相同起始位置。';
        const pre = document.createElement('pre'), code = document.createElement('code');
        code.textContent = 'const value = "' + 'long_code_'.repeat(50) + '";\\nconsole.log(value)';
        pre.append(code); content.replaceChildren(paragraph, pre);
        document.querySelector('.chat-log').scrollTop = 0;
      })()`)
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      assert.ok(
        await panelJs(`(() => {
        const log = document.querySelector('.chat-log');
        return log.scrollWidth <= log.clientWidth + 1 && [...document.querySelectorAll('.chat-message, .message-content pre')].every(el => {
          const rect = el.getBoundingClientRect(), bounds = log.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right;
        });
      })()`),
        'long words and code blocks must stay inside narrow message bubbles'
      )
      await panelJs(`(() => {
        document.querySelector('.chat-message.user .message-content p').textContent = '用户消息\\n第二行也在同一个框中';
        document.querySelector('.chat-message.assistant code').textContent = 'const message = "同宽消息框";\\nconsole.log(message)';
      })()`)
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      writeFileSync(
        join(profile, 'message-alignment.png'),
        (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
      )
      panel.setSize(...size)
      await panelJs('document.querySelector(\'[aria-label="新建会话"]\').click()')
      await waitFor("document.querySelectorAll('.chat-message').length === 0", panelJs)
      console.log(
        'Smoke: >8000-character reply, exact ending, line breaks, scroll and truncation notice passed'
      )
    }
    if (checkQuality || checkSessions) {
      stage = 'reply length settings'
      await panelJs("document.querySelector('.chat-toolbar button').click()")
      await waitFor('!!document.querySelector(\'[aria-label="打开角色设置"]\')', panelJs)
      assert.equal(
        await panelJs(
          'document.querySelectorAll(\'[aria-label="模型上下文容量"], [aria-label="模拟回复"]\').length'
        ),
        0
      )
      assert.equal(
        await panelJs(
          'document.querySelectorAll(\'[aria-label="回答长度"], [aria-label="桌宠性格"], #pet-top, #pet-animation\').length'
        ),
        0
      )
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      writeFileSync(
        join(profile, 'settings-cleaned.png'),
        (await panel.webContents.capturePage()).toPNG()
      )
      await panelJs('document.querySelector(\'[aria-label="打开角色设置"]\').click()')
      await waitFor('!!document.querySelector(\'[aria-label="回答长度"]\')', panelJs)
      await panelJs(`(() => {
        const select = document.querySelector('[aria-label="回答长度"]');
        select.value = 'detailed'; select.dispatchEvent(new Event('change', {bubbles:true}));
      })()`)
      await panelJs("document.querySelector('.role-settings form').requestSubmit()")
      await waitFor(
        '(async () => (await window.api.chatStatus()).value.config.replyLength === "detailed")()',
        panelJs
      )
      await waitFor("!document.querySelector('.role-settings fieldset').disabled", panelJs)
      await panelJs('document.querySelector(\'[aria-label="返回设置"]\').click()')
      await panelJs('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      await waitFor("!!document.querySelector('textarea:not(:disabled)')", panelJs)
    }
    assert.equal(await js('document.body.innerText.trim()'), '')
    stage = 'first message'
    if (checkSessions) {
      stage = 'custom role editor'
      await panelJs("document.querySelector('.chat-toolbar button').click()")
      await waitFor('!!document.querySelector(\'[aria-label="打开角色设置"]\')', panelJs)
      await panelJs('document.querySelector(\'[aria-label="打开角色设置"]\').click()')
      await waitFor('!!document.querySelector(\'[aria-label="角色名称"]\')', panelJs)
      const fillRole = async (name, value) =>
        panelJs(`(() => {
        const input = document.querySelector('[aria-label="${name}"]');
        Object.getOwnPropertyDescriptor(input.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', {bubbles:true}));
      })()`)
      await fillRole('角色名称', '临时角色')
      await panelJs(
        "[...document.querySelectorAll('button')].find(b => b.textContent === '恢复默认角色').click()"
      )
      await waitFor(
        '(async () => (await window.api.chatStatus()).value.config.replyLength === "normal")()',
        panelJs
      )
      assert.equal(
        await panelJs('document.querySelector(\'[aria-label="角色名称"]\').value'),
        '小鲸'
      )
      await waitFor("!document.querySelector('.role-settings fieldset').disabled", panelJs)
      await fillRole('角色名称', '海盐')
      await fillRole('性格特点', '理性、幽默')
      await fillRole('说话风格', '耐心解释')
      await fillRole('兴趣爱好和共同话题', '编程和天文')
      await fillRole('自定义指令', '多使用具体例子')
      for (const [label, value] of [
        ['性格预设', 'energetic'],
        ['相处模式', 'study'],
        ['回答长度', 'detailed']
      ]) {
        await panelJs(
          `(() => { const select = document.querySelector('[aria-label="${label}"]'); select.value = '${value}'; select.dispatchEvent(new Event('change', {bubbles:true})); })()`
        )
      }
      await panelJs("document.querySelector('.role-settings form').requestSubmit()")
      await waitFor(
        '(async () => (await window.api.chatStatus()).value.config.role.name === "海盐")()',
        panelJs
      )
      assert.equal(
        (await panelJs('window.api.chatStatus()')).value.config.personalityId,
        'energetic'
      )
      await waitFor("!document.querySelector('.role-settings fieldset').disabled", panelJs)
      await panelJs(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
      )
      writeFileSync(
        join(profile, 'role-settings.png'),
        (await panel.webContents.capturePage()).toPNG()
      )
      await panelJs('document.querySelector(\'[aria-label="返回设置"]\').click()')
      await panelJs('document.querySelector(\'[aria-label="关闭设置"]\').click()')
      await waitFor("!!document.querySelector('textarea:not(:disabled)')", panelJs)
    }
    if (checkMemory) {
      stage = 'internal memory privacy UI'
      await panelJs("document.querySelector('.chat-toolbar button').click()")
      await waitFor("!!document.querySelector('.settings-privacy')", panelJs)
      assert.equal(await panelJs("!!document.querySelector('.memory-settings')"), false)
      assert.ok(
        await panelJs(
          "document.querySelector('.settings-privacy').textContent.includes('可能离开本地设备')"
        )
      )
      await panelJs(
        "[...document.querySelectorAll('button')].find(b => b.textContent === '暂停自动记忆').click()"
      )
      await waitFor('(async () => !(await window.api.memoryStatus()).value.enabled)()', panelJs)
      await waitFor(
        "!![...document.querySelectorAll('button')].find(b => b.textContent === '恢复自动记忆' && !b.disabled)",
        panelJs
      )
      await panelJs(
        "[...document.querySelectorAll('button')].find(b => b.textContent === '恢复自动记忆').click()"
      )
      await waitFor('(async () => (await window.api.memoryStatus()).value.enabled)()', panelJs)
      const seeded = await panelJs(
        'window.api.saveMemory({topic:"学习目标",content:"长期学习TypeScript，目标是完成桌宠项目",allowed:true})'
      )
      assert.equal(seeded.ok, true)
      writeFileSync(
        join(profile, 'memory-expected.json'),
        JSON.stringify((await panelJs('window.api.memoryStatus()')).value)
      )
      await panelJs(
        'document.querySelector(' + JSON.stringify('[aria-label="关闭设置"]') + ').click()'
      )
      await waitFor("!!document.querySelector('textarea:not(:disabled)')", panelJs)
      console.log(
        'Smoke: internal memory has no management page; privacy disclosure and pause/resume remain available'
      )
    }
    // Feed the existing React form, then submit through its existing handler.
    await panelJs(`(() => {
      const input = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'hello');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await panelJs("document.querySelector('.chat-compose').requestSubmit()")
    await waitFor("document.querySelectorAll('.chat-message.assistant').length === 1", panelJs)
    stage = 'second message'
    await panelJs(`(() => {
      const input = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'second turn');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await panelJs("document.querySelector('.chat-compose').requestSubmit()")
    await waitFor("document.querySelectorAll('.chat-message.assistant').length === 2", panelJs)
    stage = 'capture chat'
    await panelJs(`(() => {
      const input = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'keep my draft');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    stage = 'capture chat page'
    writeFileSync(
      join(profile, 'chat.png'),
      (await panel.webContents.capturePage(undefined, { stayAwake: true })).toPNG()
    )
    stage = 'close chat invoke'
    await panelJs('window.api.closeChatPanel()')
    stage = 'close chat'
    assert.equal(panel.isVisible(), false)
    assert.equal(panel.isDestroyed(), false)
    assert.equal(win.isDestroyed(), false)
    await waitFor("document.querySelector('.pet-character').dataset.appearance === 'happy'")
    await waitFor("document.querySelector('.pet-character').dataset.appearance === 'normal'")

    // Explicit browser-API substitute: never access the real microphone in UI smoke.
    stage = 'voice'
    console.log('Smoke: simulated microphone permission failure')
    await js('window.api.toggleVoiceInput()')
    await waitFor(
      "document.querySelector('.chat-error')?.textContent.includes('麦克风权限被拒绝')",
      panelJs
    )
    assert.equal(await panelJs("document.querySelector('textarea').value"), 'keep my draft')
    if (checkSessions) {
      stage = 'conversation management'
      const originalPanelId = panel.id
      const original = (await panelJs('window.api.getConversations()')).value
      assert.equal(original.messages.length, 4)
      await panelJs('document.querySelector(\'[aria-label="新建会话"]\').click()')
      await waitFor(
        "document.querySelectorAll('.chat-message').length === 0 && !document.querySelector('textarea').disabled",
        panelJs
      )
      assert.equal(await panelJs("document.querySelector('textarea').value"), '')
      await panelJs(`(() => {
        const input = document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'only-second-session');
        input.dispatchEvent(new Event('input', {bubbles:true}));
      })()`)
      await panelJs("document.querySelector('.chat-compose').requestSubmit()")
      await waitFor("document.querySelectorAll('.chat-message.assistant').length === 1", panelJs)
      await panelJs(`(() => {
        const select = document.querySelector('[aria-label="历史会话"]');
        select.value = ${JSON.stringify(original.activeSessionId)};
        select.dispatchEvent(new Event('change', {bubbles:true}));
      })()`)
      await waitFor("document.querySelectorAll('.chat-message').length === 4", panelJs)
      assert.equal(await panelJs("document.querySelector('textarea').value"), 'keep my draft')
      panel.close()
      await js('window.api.openChatPanel()')
      assert.equal(panel.id, originalPanelId)
      assert.equal((await panelJs('window.api.getConversations()')).value.messages.length, 4)
      // Destroy the renderer during a request; the main-process send must survive.
      await panelJs('void window.api.sendChat("survive-window-destruction")')
      await waitFor('(async () => (await window.api.getConversations()).value.sending)()', panelJs)
      panel.destroy()
      await js('window.api.openChatPanel()')
      const replacement = BrowserWindow.getAllWindows().find((window) => window !== win)
      assert.notEqual(replacement.id, originalPanelId)
      if (replacement.webContents.isLoading())
        await once(replacement.webContents, 'did-finish-load')
      const replacementJs = (code) => replacement.webContents.executeJavaScript(code, true)
      await waitFor(
        "document.querySelectorAll('.chat-message').length === 6 && !document.querySelector('textarea').disabled",
        replacementJs
      )
      await js('window.api.openChatPanel()')
      assert.equal(BrowserWindow.getAllWindows().length, 2)
      const snapshot = (await replacementJs('window.api.getConversations()')).value
      assert.equal(snapshot.sessions.length, 2)
      assert.equal(snapshot.activeSessionId, original.activeSessionId)
      assert.equal((await replacementJs('window.api.chatStatus()')).value.config.role.name, '海盐')
      assert.ok(
        snapshot.messages
          .filter((m) => m.role === 'assistant')
          .every((m) => m.content.includes('海盐'))
      )
      writeFileSync(join(profile, 'sessions-expected.json'), JSON.stringify(snapshot))
      if (!checkMemory) {
        stage = 'primary timeline pagination'
        for (let i = 0; i < 25; i++) {
          const result = await replacementJs(`window.api.sendChat('timeline-page-${i}')`)
          assert.equal(result.ok, true)
        }
        await waitFor("document.querySelectorAll('.chat-message').length === 50", replacementJs)
        const paged = (await replacementJs('window.api.getConversations()')).value
        assert.equal(paged.hasMore, true)
        await replacementJs(
          "[...document.querySelectorAll('button')].find(b=>b.textContent==='加载更早消息').click()"
        )
        await waitFor("document.querySelectorAll('.chat-message').length === 56", replacementJs)
        writeFileSync(join(profile, 'sessions-expected.json'), JSON.stringify(paged))
      }
      // Exit while a branch is selected: the next process must resume the primary.
      await replacementJs(
        `window.api.selectConversation(${JSON.stringify(snapshot.sessions[1].id)})`
      )
      console.log(
        'Smoke: new/switch sessions, per-session drafts, reuse and destroyed-window recovery passed'
      )
      clearTimeout(watchdog)
      app.quit()
      return
    }
    assert.equal(await panelJs("document.querySelectorAll('.chat-message.assistant').length"), 2)
    for (let i = 0; i < 3; i++) await js('window.api.toggleVoiceInput()')
    assert.equal(BrowserWindow.getAllWindows().length, 2)
    panel.close()
    assert.equal(panel.isVisible(), false)
    await js('window.api.openChatPanel()')
    assert.equal(panel.isVisible(), true)
    assert.equal(await panelJs("document.querySelector('textarea').value"), 'keep my draft')
    win.hide()
    app.emit('second-instance')
    assert.equal(win.isVisible(), true)
    assert.equal(BrowserWindow.getAllWindows().length, 2)
    const updated = await panelJs(
      'window.api.updateSettings({idleMinutes: 1, alwaysOnTop: false, size: 85})'
    )
    assert.equal(updated.idleMinutes, 1)
    assert.equal(updated.alwaysOnTop, true)
    await waitFor(
      "document.querySelector('.pet-stage').style.getPropertyValue('--pet-scale') === '0.85'"
    )
    app.once('will-quit', () => {
      clearTimeout(watchdog)
      assert.equal(globalShortcut.isRegistered('Control+Shift+Space'), false)
      console.log(JSON.stringify({ ok: true, shortcutRegistered, screenshot, profile }))
    })
    app.quit()
  } catch (error) {
    console.error(stage, error)
    app.exit(1)
  }
})
