/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests use JavaScript. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Module, { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import vm from 'node:vm'

const nativeRequire = createRequire(import.meta.url)
function loader(overrides = {}) {
  const cache = new Map()
  const load = (filename) => {
    filename = path.resolve(filename)
    if (cache.has(filename)) return cache.get(filename).exports
    const mod = new Module(filename)
    mod.filename = filename
    mod.require = (name) =>
      Object.hasOwn(overrides, name)
        ? overrides[name]
        : name.startsWith('.')
          ? load(path.resolve(path.dirname(filename), `${name}.ts`))
          : nativeRequire(name)
    cache.set(filename, mod)
    mod._compile(
      ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
      }).outputText,
      filename
    )
    return mod.exports
  }
  return load
}

const { Appearance } = loader()('src/renderer/src/pet/Appearance.ts')

test('Windows launch clears Node mode without disabling the Electron sandbox for dev or preview', () => {
  for (const command of ['dev', 'preview']) {
    const child = new EventEmitter()
    const parentEnv = { ELECTRON_RUN_AS_NODE: '1' }
    const exits = []
    let launched
    vm.runInNewContext(fs.readFileSync('scripts/run-electron-vite.cjs', 'utf8'), {
      __dirname: path.resolve('scripts'),
      console: { warn: () => undefined, log: () => undefined, error: () => undefined },
      process: {
        platform: 'win32',
        execPath: process.execPath,
        argv: ['node', 'wrapper', command],
        env: parentEnv,
        exit: (code) => exits.push(code)
      },
      require: (name) => {
        if (name === 'node:os') return { release: () => '10.0.26200' }
        if (name === 'node:child_process')
          return {
            spawn: (executable, args, options) => {
              launched = { executable, args, options }
              return child
            }
          }
        return nativeRequire(name)
      }
    })
    assert.equal(launched.executable, process.execPath)
    assert.deepEqual(Array.from(launched.args), [
      path.resolve('node_modules/electron-vite/bin/electron-vite.js'),
      command
    ])
    assert.equal(launched.options.env.ELECTRON_RUN_AS_NODE, undefined)
    assert.equal(launched.options.env.NO_SANDBOX, undefined)
    assert.equal(parentEnv.ELECTRON_RUN_AS_NODE, '1')
    child.emit('exit', null, 'SIGTERM')
    assert.deepEqual(exits, [1])
  }
})

test('Preload replays hover received before React subscribes, validates values and releases listeners', () => {
  const ipc = new EventEmitter()
  let api
  loader({
    electron: {
      ipcRenderer: ipc,
      contextBridge: {
        exposeInMainWorld: (_name, value) => {
          api = value
        }
      }
    }
  })('src/preload/index.ts')
  ipc.emit('pet:hover', {}, true)
  const values = []
  const unsubscribe = api.onPetHover((value) => values.push(value))
  assert.deepEqual(values, [true])
  ipc.emit('pet:hover', {}, 'invalid')
  ipc.emit('pet:hover', {}, false)
  unsubscribe()
  ipc.emit('pet:hover', {}, true)
  assert.deepEqual(values, [true, false])
})
function appearanceFixture(idleMs = 120000) {
  let now = 0
  let sequence = 0
  const timers = new Map()
  const changes = []
  const time = {
    now: () => now,
    schedule: (callback, delay) => {
      const id = ++sequence
      timers.set(id, { at: now + delay, callback })
      return id
    },
    cancel: (id) => timers.delete(id)
  }
  const advance = (duration) => {
    const end = now + duration
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (!next || next[1].at > end) break
      now = next[1].at
      timers.delete(next[0])
      next[1].callback()
    }
    now = end
  }
  return {
    appearance: new Appearance(idleMs, (value) => changes.push(value), time),
    changes,
    advance,
    timers
  }
}

test('idle appearance changes once, activity wakes it and starts a fresh idle deadline', () => {
  const { appearance, changes, advance } = appearanceFixture()
  advance(59999)
  assert.deepEqual(changes, [])
  advance(1)
  assert.deepEqual(changes, ['tired'])
  advance(600000)
  assert.deepEqual(changes, ['tired', 'sleep'])
  appearance.interact()
  advance(59999)
  assert.deepEqual(changes, ['tired', 'sleep', 'normal'])
  advance(1)
  assert.deepEqual(changes, ['tired', 'sleep', 'normal', 'tired'])
  appearance.dispose()
})

test('success stays happy for three seconds; repeated success extends feedback without flashing', () => {
  const { appearance, changes, advance } = appearanceFixture()
  appearance.celebrate()
  advance(2500)
  appearance.interact()
  appearance.celebrate()
  advance(2999)
  assert.deepEqual(changes, ['happy'])
  advance(1)
  assert.deepEqual(changes, ['happy', 'normal'])
  advance(57000)
  assert.deepEqual(changes, ['happy', 'normal', 'tired'])
  appearance.dispose()
})

test('busy operations suspend idle, changing the timeout reschedules it, disposal clears callbacks', () => {
  const { appearance, changes, advance } = appearanceFixture()
  advance(30000)
  appearance.configure(60000, true)
  advance(120000)
  assert.deepEqual(changes, [])
  appearance.celebrate()
  appearance.configure(60000, false)
  advance(3000)
  assert.deepEqual(changes, ['happy', 'normal'])
  appearance.configure(120000, false)
  advance(56999)
  assert.deepEqual(changes, ['happy', 'normal'])
  advance(1)
  assert.deepEqual(changes, ['happy', 'normal', 'tired'])
  advance(60000)
  assert.deepEqual(changes, ['happy', 'normal', 'tired', 'sleep'])
  appearance.celebrate()
  appearance.dispose()
  advance(600000)
  assert.equal(changes.at(-1), 'happy')
})

test('tired uses one minute and sleep two; activity resets both and stale callbacks are ignored', () => {
  const { TIRED_AFTER_MS, SLEEP_AFTER_MS } = loader()('src/renderer/src/pet/Appearance.ts')
  assert.equal(TIRED_AFTER_MS, 60000)
  assert.equal(SLEEP_AFTER_MS, 120000)
  const { appearance, changes, advance, timers } = appearanceFixture(SLEEP_AFTER_MS)
  const stale = [...timers.values()][0].callback
  advance(59999)
  assert.deepEqual(changes, [])
  advance(1)
  assert.deepEqual(changes, ['tired'])
  advance(59999)
  assert.equal(changes.at(-1), 'tired')
  appearance.interact()
  stale()
  assert.equal(changes.at(-1), 'normal')
  advance(120000)
  assert.equal(changes.at(-1), 'sleep')
  appearance.interact()
  assert.equal(changes.at(-1), 'normal')
  appearance.dispose()
  assert.equal(timers.size, 0)
  appearance.clickBody()
  advance(120000)
  assert.equal(changes.at(-1), 'normal')
})

test('five body clicks in three seconds trigger four seconds of anger, with separate fifteen-second cooldown', () => {
  const { appearance, changes, advance } = appearanceFixture(120000)
  for (let i = 0; i < 10; i++) appearance.interact()
  assert.deepEqual(changes, [], 'ordinary activity is not a body click')
  for (let i = 0; i < 4; i++) appearance.clickBody()
  assert.deepEqual(changes, [])
  appearance.clickBody()
  assert.deepEqual(changes, ['angry'])
  advance(3500)
  for (let i = 0; i < 10; i++) appearance.clickBody()
  appearance.celebrate()
  advance(500)
  assert.equal(changes.at(-1), 'normal', 'continued clicks and replies must not extend angry')
  advance(10999)
  for (let i = 0; i < 5; i++) appearance.clickBody()
  assert.equal(changes.at(-1), 'normal')
  advance(1)
  for (let i = 0; i < 5; i++) appearance.clickBody()
  assert.equal(changes.at(-1), 'angry')
  appearance.dispose()
})

test('expired clicks do not accumulate; sleeping wakes before the fifth click becomes angry', () => {
  const { appearance, changes, advance } = appearanceFixture(120000)
  for (let i = 0; i < 5; i++) {
    appearance.clickBody()
    advance(1000)
  }
  assert.deepEqual(changes, [])
  advance(120000)
  assert.equal(changes.at(-1), 'sleep')
  for (let i = 0; i < 5; i++) appearance.clickBody()
  assert.deepEqual(changes.slice(-2), ['normal', 'angry'])
  appearance.dispose()
})

test('angry outranks an elapsed sleep deadline and a stale happy callback', () => {
  const { appearance, changes, advance, timers } = appearanceFixture(2000)
  appearance.celebrate()
  const stale = [...timers.values()].map((timer) => timer.callback)
  for (let i = 0; i < 5; i++) appearance.clickBody()
  stale.forEach((callback) => callback())
  advance(3999)
  assert.equal(changes.at(-1), 'angry')
  advance(1)
  assert.equal(changes.at(-1), 'sleep')
  appearance.dispose()
})

test('hidden pets have no timers; idle pauses while reaction deadlines expire, resume and dispose are safe', () => {
  const { appearance, changes, advance, timers } = appearanceFixture(120000)
  advance(60000)
  appearance.setVisible(false)
  assert.equal(timers.size, 0)
  advance(600000)
  assert.deepEqual(changes, ['tired'])
  appearance.setVisible(true)
  advance(59999)
  assert.deepEqual(changes, ['tired'])
  advance(1)
  assert.equal(changes.at(-1), 'sleep')
  for (let i = 0; i < 5; i++) appearance.clickBody()
  appearance.setVisible(false)
  assert.equal(timers.size, 0)
  advance(10000)
  assert.equal(changes.at(-1), 'angry', 'hidden state must not perform useless image transitions')
  appearance.setVisible(true)
  assert.equal(changes.at(-1), 'normal', 'expired angry must not reappear after showing')
  assert.ok(timers.size <= 2)
  appearance.dispose()
  appearance.setVisible(false)
  appearance.setVisible(true)
  assert.equal(timers.size, 0)
})

test('old ordinary settings migrate; idle limits persist and unknown fields are rejected', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deepseek-pet-settings-'))
  const settings = loader({ electron: { app: { getPath: () => directory } } })(
    'src/main/settings.ts'
  )
  try {
    fs.writeFileSync(
      path.join(directory, 'settings.json'),
      JSON.stringify({ size: 'small', alwaysOnTop: false, animationsEnabled: false })
    )
    const loaded = settings.loadSettings()
    assert.deepEqual(loaded, {
      size: 85,
      alwaysOnTop: true,
      animationsEnabled: false,
      idleMinutes: 5
    })
    settings.saveSettings({ ...loaded, idleMinutes: 1 })
    assert.equal(settings.loadSettings().idleMinutes, 1)
    for (const [label, expected] of [
      ['small', 85],
      ['medium', 100],
      ['large', 120]
    ]) {
      fs.writeFileSync(
        path.join(directory, 'settings.json'),
        JSON.stringify({ size: label, animationsEnabled: false, idleMinutes: 23 })
      )
      assert.deepEqual(settings.loadSettings(), {
        size: expected,
        alwaysOnTop: true,
        animationsEnabled: false,
        idleMinutes: 23
      })
      assert.throws(() => settings.validateSettingsPatch({ size: label }))
    }
    for (const size of [20, 21, 25, 30, 31, 35, 40, 60, 61, 70, 85, 100, 120, 139, 140]) {
      settings.saveSettings({ ...loaded, size, idleMinutes: 23 })
      assert.equal(settings.loadSettings().size, size)
      assert.equal(settings.loadSettings().idleMinutes, 23)
    }
    for (const size of [19, 141, 20.5, '70', null, NaN, Infinity, -Infinity])
      assert.throws(() => settings.validateSettingsPatch({ size }))
    fs.unlinkSync(path.join(directory, 'settings.json'))
    assert.equal(settings.loadSettings().size, 70)
    for (const value of [0, -1, 121, 1.5, '5', null, NaN])
      assert.throws(() => settings.validateSettingsPatch({ idleMinutes: value }))
    assert.throws(() => settings.validateSettingsPatch({ apiKey: 'test-only' }))
  } finally {
    assert.equal(path.dirname(directory), os.tmpdir())
    assert.ok(path.basename(directory).startsWith('deepseek-pet-settings-'))
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test('percentage sizes produce rounded window dimensions', () => {
  const { getPetWindowSize, DEFAULT_SETTINGS } = loader()('src/shared/pet.ts')
  assert.equal(DEFAULT_SETTINGS.size, 70)
  for (const size of [20, 21, 25, 30, 31, 35, 40, 60, 70, 85, 100, 120, 140])
    assert.deepEqual(getPetWindowSize(size), [Math.round(2.8 * size), Math.round(3.4 * size)])
})

function sizeSettingsHookFixture() {
  const states = []
  const effects = []
  const listeners = new Map()
  const calls = []
  let broadcast
  const saved = { size: 70, alwaysOnTop: true, animationsEnabled: true, idleMinutes: 5 }
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document
  const events = {
    addEventListener: (key, callback) => listeners.set(key, callback),
    removeEventListener: (key) => listeners.delete(key)
  }
  globalThis.window = {
    ...events,
    api: {
      getSettings: async () => saved,
      onSettingsChanged: (callback) => {
        broadcast = callback
        return () => {
          broadcast = undefined
        }
      },
      updateSettings: (patch) =>
        new Promise((resolve, reject) => calls.push({ patch, resolve, reject }))
    }
  }
  globalThis.document = { ...events, visibilityState: 'visible' }
  const { usePetSettings } = loader({
    react: {
      useState: (initial) => {
        const index = states.length
        states.push(initial)
        return [
          initial,
          (value) => {
            states[index] = value
          }
        ]
      },
      useRef: (current) => ({ current }),
      useCallback: (callback) => callback,
      useEffect: (effect) => effects.push(effect)
    }
  })('src/renderer/src/hooks/usePetSettings.ts')
  const hook = usePetSettings()
  const dispose = effects[0]()
  return {
    hook,
    calls,
    states,
    listeners,
    broadcast: (value) => broadcast(value),
    dispose,
    restore: () => {
      dispose()
      globalThis.window = originalWindow
      globalThis.document = originalDocument
    }
  }
}

const settleSettings = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

test('size hook shows latest intent immediately, coalesces input and serializes trailing saves', async () => {
  const f = sizeSettingsHookFixture()
  try {
    await settleSettings()
    assert.equal(f.states[1], false) // loading is separate from ordinary pending
    for (let size = 71; size <= 95; size++) await f.hook.update({ size })
    assert.equal(f.states[0].size, 95)
    assert.equal(f.calls.length, 0)
    await new Promise((resolve) => setTimeout(resolve, 140))
    assert.equal(f.calls.length, 1)
    assert.deepEqual(f.calls[0].patch, { size: 95 })
    await f.hook.update({ size: 121 })
    await f.hook.update({ idleMinutes: 11 })
    const old = { size: 95, alwaysOnTop: true, animationsEnabled: true, idleMinutes: 5 }
    f.broadcast(old)
    assert.equal(f.states[0].size, 121)
    assert.equal(f.states[0].idleMinutes, 11)
    assert.equal(f.calls.length, 1)
    f.calls[0].resolve(old)
    await settleSettings()
    assert.equal(f.calls.length, 2)
    assert.deepEqual(f.calls[1].patch, { size: 121, idleMinutes: 11 })
    assert.equal(f.states[0].size, 121)
    const drained = f.hook.flush()
    f.calls[1].resolve({ ...old, ...f.calls[1].patch })
    assert.equal(await drained, true)
    assert.equal(f.states[2], false)
    assert.equal(f.states[0].size, 121)
  } finally {
    f.restore()
  }
})

test('size hook retains failed intent for explicit retry and flushes on hide and unmount', async () => {
  const f = sizeSettingsHookFixture()
  try {
    await settleSettings()
    await f.hook.update({ size: 60 })
    const failed = f.hook.flush()
    f.calls[0].reject(new Error('test-only disk failure'))
    assert.equal(await failed, false)
    assert.match(f.states[3], /未保存/)
    assert.equal(f.states[0].size, 60)
    assert.equal(f.states[2], false)
    const retry = f.hook.retry()
    assert.deepEqual(f.calls[1].patch, { size: 60 })
    const saved = { size: 60, alwaysOnTop: true, animationsEnabled: true, idleMinutes: 5 }
    f.calls[1].resolve(saved)
    assert.equal(await retry, true)
    assert.equal(f.states[3], '')
    await f.hook.update({ size: 140 })
    globalThis.document.visibilityState = 'hidden'
    f.listeners.get('visibilitychange')()
    assert.deepEqual(f.calls[2].patch, { size: 140 })
    f.calls[2].resolve({ ...saved, size: 140 })
    await settleSettings()
    await f.hook.update({ size: 71 })
    f.dispose()
    assert.deepEqual(f.calls[3].patch, { size: 71 })
    f.calls[3].resolve({ ...saved, size: 71 })
    await settleSettings()
  } finally {
    f.restore()
  }
})

test('size hook continues with the newest value after an older in-flight failure', async () => {
  const f = sizeSettingsHookFixture()
  try {
    await settleSettings()
    await f.hook.update({ size: 80 })
    const result = f.hook.flush()
    await f.hook.update({ size: 130 })
    f.calls[0].reject(new Error('test-only first write failure'))
    await settleSettings()
    assert.equal(f.calls.length, 2)
    assert.deepEqual(f.calls[1].patch, { size: 130 })
    assert.equal(f.states[0].size, 130)
    f.calls[1].resolve({ size: 130, alwaysOnTop: true, animationsEnabled: true, idleMinutes: 5 })
    assert.equal(await result, true)
    assert.equal(f.states[3], '')
  } finally {
    f.restore()
  }
})

async function windowFixture({ lock = true, register = true, browserFailure = false } = {}) {
  const app = new EventEmitter()
  app.requestSingleInstanceLock = () => lock
  app.quit = () => {
    app.quitCalled = true
  }
  let ready = Promise.resolve()
  app.whenReady = () => ({ then: (callback) => (ready = ready.then(callback)) })
  const windows = []
  const permissions = {
    setPermissionCheckHandler(handler) {
      this.check = handler
    },
    setPermissionRequestHandler(handler) {
      this.request = handler
    }
  }
  const pointer = { x: -1000, y: -1000 }
  class Window extends EventEmitter {
    static getAllWindows() {
      return windows.filter((win) => !win.destroyed)
    }
    constructor(options) {
      super()
      this.options = options
      this.visible = false
      this.destroyed = false
      this.webContents = new EventEmitter()
      this.webContents.mainFrame = { url: '' }
      this.webContents.session = permissions
      this.webContents.setWindowOpenHandler = () => {}
      this.webContents.send = () => {}
      this.messages = []
      this.webContents.send = (channel, value) => this.messages.push({ channel, value })
      this.webContents.getURL = () => this.webContents.mainFrame.url
      windows.push(this)
    }
    loadFile(filename) {
      this.webContents.mainFrame.url = pathToFileURL(filename).href
    }
    loadURL(url) {
      this.webContents.mainFrame.url = url
      this.webContents.emit('did-start-loading')
    }
    close() {
      const event = {
        prevented: false,
        preventDefault() {
          this.prevented = true
        }
      }
      this.emit('close', event)
      if (!event.prevented) this.destroy()
    }
    destroy() {
      this.destroyed = true
      this.emit('closed')
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return this.visible
    }
    isMinimized() {
      return this.minimized ?? false
    }
    minimize() {
      this.minimized = true
    }
    restore() {
      this.minimized = false
    }
    isMaximized() {
      return this.maximized ?? false
    }
    maximize() {
      this.maximized = true
    }
    unmaximize() {
      this.maximized = false
    }
    isFullScreen() {
      return this.fullscreen ?? false
    }
    setFullScreen(value) {
      this.fullscreen = value
    }
    getBounds() {
      return {
        x: this.position?.x ?? 100,
        y: this.position?.y ?? 200,
        width: this.options.width,
        height: this.options.height
      }
    }
    setPosition(x, y) {
      this.position = { x, y }
    }
    setBounds(bounds) {
      this.position = { x: bounds.x, y: bounds.y }
      this.options.width = bounds.width
      this.options.height = bounds.height
    }
    getContentBounds() {
      return this.getBounds()
    }
    setContentBounds(bounds) {
      this.setBounds(bounds)
    }
    show() {
      this.visible = true
    }
    hide() {
      this.visible = false
      this.emit('hide')
    }
    focus() {
      this.focused = true
    }
    setAlwaysOnTop(value) {
      this.options.alwaysOnTop = value
    }
    setMinimumSize(...dimensions) {
      this.minimumSize = dimensions
    }
    setMaximumSize(...dimensions) {
      this.maximumSize = dimensions
    }
    setSize(...dimensions) {
      this.size = dimensions
    }
  }
  const shortcuts = new Map()
  let canRegister = register
  const globalShortcut = {
    register: (key, callback) => {
      if (!canRegister || shortcuts.has(key)) return false
      shortcuts.set(key, callback)
      return true
    },
    unregister: (key) => shortcuts.delete(key),
    unregisterAll: () => shortcuts.clear()
  }
  const trays = []
  class FakeTray extends EventEmitter {
    constructor() {
      super()
      trays.push(this)
    }
    setToolTip(value) {
      this.tooltip = value
    }
    setContextMenu(menu) {
      this.menu = menu
    }
    destroy() {
      this.destroyed = true
    }
  }
  const handlers = new Map()
  const ipcMain = new EventEmitter()
  ipcMain.handle = (key, callback) => handlers.set(key, callback)
  ipcMain.removeHandler = (key) => handlers.delete(key)
  const opened = []
  const lookups = []
  const service = () => ({
    dispose: () => undefined,
    cancel: () => undefined,
    source: (...args) => {
      lookups.push(args)
      return args[2] === 1
        ? { ok: true, value: 'https://www.electronjs.org/docs/latest/api/browser-window' }
        : { ok: false, error: { code: 'INVALID_INPUT', message: 'Invalid source' } }
    }
  })
  const saved = []
  const realSettings = loader({ electron: {} })('src/main/settings.ts')
  loader({
    electron: {
      app,
      BrowserWindow: Window,
      ipcMain,
      globalShortcut,
      screen: {
        getCursorScreenPoint: () => ({ ...pointer }),
        getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })
      },
      Tray: FakeTray,
      Menu: { buildFromTemplate: (template) => template },
      nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
      powerMonitor: new EventEmitter(),
      shell: {
        openExternal: async (url) => {
          opened.push(url)
          if (browserFailure) throw new Error('private browser failure')
        }
      }
    },
    '@electron-toolkit/utils': {
      electronApp: { setAppUserModelId: () => undefined },
      optimizer: { watchWindowShortcuts: () => undefined },
      is: { dev: false }
    },
    '../../resources/icon.png?asset': 'test-icon',
    './settings': {
      loadSettings: () => ({
        size: 100,
        alwaysOnTop: true,
        animationsEnabled: true,
        idleMinutes: 5
      }),
      validateSettingsPatch: realSettings.validateSettingsPatch,
      saveSettings: (value) => saved.push(value)
    },
    './chat': { createChatService: service }
  })('src/main/index.ts')
  await ready
  return {
    app,
    windows,
    shortcuts,
    handlers,
    tray: trays[0],
    saved,
    pointer,
    permissions,
    opened,
    lookups,
    allowRegistration: () => {
      canRegister = true
    }
  }
}

test('activity IPC accepts only trusted app frames and forwards no keys or text', async () => {
  const { windows, handlers } = await windowFixture()
  const pet = windows[0]
  const event = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  const report = handlers.get('pet:interact')
  assert.throws(() => report({ sender: {}, senderFrame: {} }))
  assert.throws(() => report({ ...event, senderFrame: { ...event.senderFrame } }))
  report(event)
  assert.deepEqual(pet.messages.at(-1), { channel: 'pet:activity', value: undefined })
  pet.destroy()
  assert.equal(handlers.size, 0)
})

test('global toggle reuses the same window through repeated hide/show; second launch restores it', async () => {
  const { app, windows, shortcuts, handlers, saved } = await windowFixture()
  assert.equal(windows.length, 1)
  const win = windows[0]
  assert.equal(win.options.frame, false)
  assert.equal(win.options.transparent, true)
  assert.equal(win.options.alwaysOnTop, true)
  assert.deepEqual(win.options.webPreferences, {
    preload: path.join(path.resolve('src'), 'preload/index.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true
  })
  win.emit('ready-to-show')
  const toggle = shortcuts.get('Control+Shift+Space')
  assert.equal(typeof toggle, 'function')
  toggle()
  assert.equal(win.visible, false)
  toggle()
  assert.equal(win.visible, true)
  for (let i = 0; i < 10; i++) toggle()
  app.emit('activate')
  win.hide()
  app.emit('second-instance')
  assert.equal(win.visible, true)
  assert.equal(windows.length, 1)
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame }
  assert.throws(() => handlers.get('pet:get-settings')({ sender: {} }))
  handlers.get('pet:update-settings')(event, { alwaysOnTop: false, idleMinutes: 10 })
  assert.equal(saved.at(-1).alwaysOnTop, true)
  assert.equal(saved.at(-1).idleMinutes, 10)
  win.destroyed = true
  win.emit('closed')
  assert.equal(shortcuts.size, 0)
  assert.equal(handlers.size, 0)
  app.emit('will-quit')
})

test('percentage resizing persists and updates both Windows constraints after stopping pet drag', async () => {
  const { windows, handlers, saved, pointer } = await windowFixture()
  const pet = windows[0]
  pet.show()
  const event = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  const update = handlers.get('pet:update-settings')
  Object.assign(pointer, { x: 140, y: 240 })
  handlers.get('pet:begin-drag')(event)
  update(event, { size: 71 })
  assert.equal(saved.at(-1).size, 71)
  assert.deepEqual(pet.minimumSize, [199, 241])
  assert.deepEqual(pet.maximumSize, [199, 241])
  assert.deepEqual(pet.size, [199, 241])
  Object.assign(pointer, { x: 800, y: 600 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.equal(pet.position, undefined)
  for (const size of ['small', '70', 19, 141, 70.5]) assert.throws(() => update(event, { size }))
  assert.equal(saved.at(-1).size, 71)
  update(event, { size: 20 })
  assert.deepEqual(pet.minimumSize, [56, 68])
  assert.deepEqual(pet.maximumSize, [56, 68])
  assert.deepEqual(pet.size, [56, 68])
  update(event, { size: 140 })
  assert.deepEqual(pet.size, [392, 476])
  pet.destroy()
})

test('shortcut conflict leaves tray recovery available and retry can register successfully', async () => {
  const { app, windows, tray, shortcuts, allowRegistration } = await windowFixture({
    register: false
  })
  assert.equal(shortcuts.size, 0)
  assert.match(tray.tooltip, /注册失败/)
  tray.menu[0].click()
  assert.equal(windows[0].visible, true)
  allowRegistration()
  tray.menu[2].click()
  assert.equal(shortcuts.size, 2)
  assert.equal(tray.menu[2].enabled, false)
  app.emit('will-quit')
  assert.equal(shortcuts.size, 0)
})

test('a process without the single-instance lock quits before creating windows or registering shortcuts', async () => {
  const { app, windows, shortcuts } = await windowFixture({ lock: false })
  assert.equal(app.quitCalled, true)
  assert.equal(windows.length, 0)
  assert.equal(shortcuts.size, 0)
})

test('chat is a separate reusable window; close hides it without quitting or destroying the pet', async () => {
  const { app, windows, handlers } = await windowFixture()
  const pet = windows[0]
  const petEvent = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(petEvent)
  // No ready-to-show event and no second click are needed for initial visibility.
  assert.equal(windows[1].visible, true)
  assert.equal(windows[1].focused, true)
  handlers.get('chat:open-panel')(petEvent)
  assert.equal(windows.length, 2)
  const panel = windows[1]
  assert.equal(panel.webContents.getURL().endsWith('#chat'), true)
  assert.equal(panel.options.webPreferences.sandbox, true)
  const panelEvent = { sender: panel.webContents, senderFrame: panel.webContents.mainFrame }
  await assert.rejects(handlers.get('memory:propose')(petEvent))
  await assert.rejects(
    handlers.get('memory:propose')({
      sender: panel.webContents,
      senderFrame: { url: panel.webContents.getURL() }
    })
  )
  assert.throws(() => handlers.get('chat:panel-ready')(petEvent))
  for (const channel of [
    'chat:conversations',
    'chat:history-page',
    'chat:context-status',
    'chat:begin-drag',
    'chat:end-drag',
    'chat:window-control',
    'pet:shortcuts-configure',
    'chat:rebuild-context',
    'chat:create-conversation',
    'chat:select-conversation',
    'chat:delete-conversation',
    'chat:clear',
    'memory:status',
    'memory:save',
    'memory:enable',
    'memory:delete',
    'memory:clear'
  ]) {
    assert.throws(() => handlers.get(channel)(petEvent, 'not-an-id'))
    assert.throws(() =>
      handlers.get(channel)(
        { sender: panel.webContents, senderFrame: { url: panel.webContents.getURL() } },
        'not-an-id'
      )
    )
    assert.throws(() =>
      handlers.get(channel)(
        {
          sender: panel.webContents,
          senderFrame: { ...panel.webContents.mainFrame, url: 'https://example.com' }
        },
        'not-an-id'
      )
    )
  }
  handlers.get('chat:toggle-voice')(petEvent)
  assert.equal(
    panel.messages.filter((message) => message.channel === 'chat:panel-command').length,
    0
  )
  handlers.get('chat:panel-ready')(panelEvent)
  assert.deepEqual(panel.messages.at(-1), { channel: 'chat:panel-command', value: 'toggle-voice' })
  assert.throws(() =>
    handlers.get('chat:panel-state')(petEvent, { sending: false, voice: 'idle', replyId: 1 })
  )
  assert.throws(() =>
    handlers.get('chat:panel-state')(panelEvent, {
      sending: false,
      voice: 'idle',
      replyId: 1,
      key: 'test'
    })
  )
  handlers.get('chat:panel-state')(panelEvent, { sending: true, voice: 'recording', replyId: 1 })
  assert.equal(pet.messages.at(-1).value.voice, 'recording')
  handlers.get('chat:close-panel')(panelEvent)
  assert.equal(panel.visible, false)
  assert.equal(panel.destroyed, false)
  assert.equal(pet.destroyed, false)
  assert.notEqual(app.quitCalled, true)
  handlers.get('chat:open-panel')(petEvent)
  assert.equal(panel.visible, true)
  assert.equal(windows.length, 2)
  panel.destroy()
  handlers.get('chat:open-panel')(petEvent)
  const replacement = windows[2]
  assert.notEqual(replacement, panel)
  handlers.get('chat:open-panel')(petEvent)
  assert.equal(windows.length, 3)
  app.emit('before-quit')
  replacement.close()
  assert.equal(replacement.destroyed, true)
  pet.destroy()
})

test('window actions are chat-frame-only, validated and preserve conversation window reuse', async () => {
  const { windows, handlers, pointer } = await windowFixture()
  const pet = windows[0]
  const petEvent = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(petEvent)
  const panel = windows[1],
    event = { sender: panel.webContents, senderFrame: panel.webContents.mainFrame }
  const control = handlers.get('chat:window-control')
  for (const action of [undefined, null, {}, 'delete', 'close', 'setBounds'])
    assert.throws(() => control(event, action))
  assert.throws(() => control(petEvent, 'maximize'))
  assert.deepEqual(control(event, 'status'), { maximized: false, fullscreen: false })
  assert.equal(control(event, 'maximize').maximized, true)
  handlers.get('chat:begin-drag')(event)
  Object.assign(pointer, { x: 500, y: 500 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.equal(panel.position, undefined)
  assert.equal(control(event, 'maximize').maximized, false)
  assert.equal(control(event, 'fullscreen').fullscreen, true)
  assert.equal(control(event, 'exit-fullscreen').fullscreen, false)
  control(event, 'minimize')
  assert.equal(panel.isMinimized(), true)
  handlers.get('chat:open-panel')(petEvent)
  assert.equal(panel.isMinimized(), false)
  assert.equal(windows.length, 2)
  pet.destroy()
})

test('chat dragging compensates frame rounding without cumulative growth and stops after release', async () => {
  const { windows, handlers, pointer } = await windowFixture()
  const pet = windows[0],
    petEvent = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(petEvent)
  const panel = windows[1],
    event = { sender: panel.webContents, senderFrame: panel.webContents.mainFrame }
  const before = panel.getBounds()
  // Simulate the observed Windows non-client/DPI conversion, not a fake successful move.
  panel.setContentBounds = (bounds) => panel.setBounds({ ...bounds, height: bounds.height + 1 })
  Object.assign(pointer, { x: 120, y: 220 })
  handlers.get('chat:begin-drag')(event)
  for (let i = 1; i <= 5; i++) {
    Object.assign(pointer, { x: 120 + i * 10, y: 220 + i * 5 })
    await new Promise((resolve) => setTimeout(resolve, 24))
    assert.equal(panel.getBounds().width, before.width)
    assert.equal(panel.getBounds().height, before.height)
  }
  handlers.get('chat:end-drag')(event)
  const after = panel.getBounds()
  Object.assign(pointer, { x: 1600, y: 900 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.deepEqual(panel.getBounds(), after)
  assert.equal(after.x - before.x, 50)
  pet.destroy()
})

test('client-area image drag is pet-only, follows cursor with bounded movement and stops on release/hide', async () => {
  const { windows, handlers, pointer } = await windowFixture()
  const pet = windows[0]
  pet.show()
  const petEvent = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(petEvent)
  const panel = windows[1]
  const start = handlers.get('pet:begin-drag'),
    stop = handlers.get('pet:end-drag')
  assert.throws(() =>
    start({ sender: panel.webContents, senderFrame: panel.webContents.mainFrame })
  )
  assert.throws(() =>
    start({ sender: pet.webContents, senderFrame: { url: pet.webContents.getURL() } })
  )
  Object.assign(pointer, { x: 140, y: 240 })
  start(petEvent)
  Object.assign(pointer, { x: 180, y: 260 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.deepEqual(pet.position, { x: 140, y: 220 })
  stop(petEvent)
  Object.assign(pointer, { x: 9000, y: 9000 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.deepEqual(pet.position, { x: 140, y: 220 })
  start(petEvent)
  Object.assign(pointer, { x: 20000, y: 20000 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.deepEqual(pet.position, { x: 1888, y: 1048 })
  pet.hide()
  const last = { ...pet.position }
  Object.assign(pointer, { x: 0, y: 0 })
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.deepEqual(pet.position, last)
  pet.destroy()
})

test('native cursor hover covers the whole window and microphone permissions exclude other frames and video', async () => {
  const { windows, handlers, pointer, permissions } = await windowFixture()
  const pet = windows[0]
  pet.show()
  for (const point of [
    { x: 110, y: 210 },
    { x: 240, y: 370 },
    { x: 370, y: 530 }
  ]) {
    Object.assign(pointer, point)
    await new Promise((resolve) => setTimeout(resolve, 110))
    assert.equal(pet.messages.findLast((message) => message.channel === 'pet:hover').value, true)
  }
  Object.assign(pointer, { x: 999, y: 999 })
  await new Promise((resolve) => setTimeout(resolve, 110))
  assert.equal(pet.messages.findLast((message) => message.channel === 'pet:hover').value, false)
  const event = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(event)
  const panel = windows[1]
  const details = {
    isMainFrame: true,
    requestingUrl: panel.webContents.getURL(),
    mediaType: 'audio'
  }
  assert.equal(permissions.check(panel.webContents, 'media', '', details), true)
  assert.equal(permissions.check(pet.webContents, 'media', '', details), false)
  assert.equal(
    permissions.check(panel.webContents, 'media', '', { ...details, mediaType: 'video' }),
    false
  )
  assert.equal(
    permissions.check(panel.webContents, 'media', '', { ...details, isMainFrame: false }),
    false
  )
  let granted
  permissions.request(
    panel.webContents,
    'media',
    (value) => {
      granted = value
    },
    { ...details, mediaTypes: ['audio', 'video'] }
  )
  assert.equal(granted, false)
  pet.destroy()
})

test('source opening requires the chat main frame and resolves a stored ID before using the browser', async () => {
  const { windows, handlers, opened, lookups } = await windowFixture()
  const pet = windows[0],
    petEvent = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(petEvent)
  const panel = windows[1],
    panelEvent = { sender: panel.webContents, senderFrame: panel.webContents.mainFrame }
  const open = handlers.get('chat:open-source')
  await assert.rejects(open(petEvent, 'session', 'message', 1))
  await assert.rejects(
    open(
      { sender: panel.webContents, senderFrame: { url: panel.webContents.getURL() } },
      'session',
      'message',
      1
    )
  )
  assert.equal(opened.length, 0)
  assert.equal((await open(panelEvent, 'session', 'message', 1)).ok, true)
  assert.deepEqual(lookups, [['session', 'message', 1]])
  assert.deepEqual(opened, ['https://www.electronjs.org/docs/latest/api/browser-window'])
  assert.equal((await open(panelEvent, 'session', 'message', 9)).ok, false)
  assert.equal(opened.length, 1)
  pet.destroy()
  assert.equal(handlers.has('chat:open-source'), false)
  const failing = await windowFixture({ browserFailure: true })
  const p = failing.windows[0],
    e = { sender: p.webContents, senderFrame: p.webContents.mainFrame }
  failing.handlers.get('chat:open-panel')(e)
  const c = failing.windows[1]
  const result = await failing.handlers.get('chat:open-source')(
    { sender: c.webContents, senderFrame: c.webContents.mainFrame },
    'session',
    'message',
    1
  )
  assert.equal(result.ok, false)
  assert.equal(JSON.stringify(result).includes('private browser failure'), false)
  p.destroy()
})

test('local speech only accepts the chat main frame and rejects malformed audio before worker startup', async () => {
  const { windows, handlers } = await windowFixture()
  const pet = windows[0]
  const petEvent = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame }
  handlers.get('chat:open-panel')(petEvent)
  const panel = windows[1]
  for (const channel of ['speech:local-transcribe', 'speech:local-cancel']) {
    assert.throws(() => handlers.get(channel)(petEvent, {}))
    assert.throws(() =>
      handlers.get(channel)(
        {
          sender: panel.webContents,
          senderFrame: { ...panel.webContents.mainFrame, url: 'https://untrusted.example' }
        },
        {}
      )
    )
  }
  const panelEvent = { sender: panel.webContents, senderFrame: panel.webContents.mainFrame }
  assert.throws(() => handlers.get('speech:voice-mode')(panelEvent, 'true'))
  assert.equal(
    (await handlers.get('speech:local-transcribe')(panelEvent, {})).error.code,
    'CANCELLED'
  )
  assert.equal(handlers.get('speech:voice-mode')(panelEvent, true).voiceEnabled, true)
  const result = await handlers.get('speech:local-transcribe')(
    { sender: panel.webContents, senderFrame: panel.webContents.mainFrame },
    { path: 'arbitrary.wav' }
  )
  assert.equal(result.error.code, 'INVALID_INPUT')
  assert.equal(handlers.get('speech:voice-mode')(panelEvent, false).voiceEnabled, false)
  pet.destroy()
})
