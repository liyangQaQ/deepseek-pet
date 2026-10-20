/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests are JavaScript. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Module, { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import ts from 'typescript'

const nativeRequire = createRequire(import.meta.url)
const cache = new Map()
function load(filename, overrides = {}) {
  filename = path.resolve(filename)
  if (cache.has(filename)) return cache.get(filename).exports
  const mod = new Module(filename)
  mod.filename = filename
  mod.require = (name) =>
    overrides[name] ??
    (name.startsWith('.')
      ? load(path.resolve(path.dirname(filename), `${name}.ts`), overrides)
      : nativeRequire(name))
  cache.set(filename, mod)
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText,
    filename
  )
  return mod.exports
}
const { PushToTalk } = load('src/main/speech/PushToTalk.ts')
const { HoldToTalk } = load('src/renderer/src/audio/HoldToTalk.ts')
const { SpeechSession } = load('src/renderer/src/audio/SpeechSession.ts')
const { DEFAULT_PTT, validatePtt } = load('src/shared/push-to-talk.ts')
const { DEFAULT_SHORTCUTS, normalizeShortcut, validateShortcuts } = load('src/shared/shortcuts.ts')

test('global shortcut storage persists canonical bindings without persisting microphone mode', () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'deepseek-shortcuts-'))
  const storage = load('src/main/shortcuts.ts', {
    electron: { app: { getPath: () => directory } }
  })
  try {
    assert.deepEqual(storage.loadShortcuts(), DEFAULT_SHORTCUTS)
    storage.saveShortcuts({ petToggle: 'Alt+Shift+K', voiceToggle: 'Ctrl+Shift+F10' })
    assert.deepEqual(storage.loadShortcuts(), {
      petToggle: 'Alt+Shift+K',
      voiceToggle: 'Control+Shift+F10'
    })
    assert.deepEqual(
      Object.keys(
        JSON.parse(fs.readFileSync(path.join(directory, 'shortcuts.json'), 'utf8'))
      ).sort(),
      ['petToggle', 'voiceToggle']
    )
    fs.writeFileSync(path.join(directory, 'shortcuts.json'), '{bad')
    assert.deepEqual(storage.loadShortcuts(), DEFAULT_SHORTCUTS)
  } finally {
    fs.rmSync(path.join(directory, 'shortcuts.json'), { force: true })
    fs.rmdirSync(directory)
  }
})

test('shortcut validation canonicalizes modifier order and rejects duplicates, commands and extra fields', () => {
  assert.equal(normalizeShortcut('Shift + Ctrl + Space'), 'Control+Shift+Space')
  assert.equal(normalizeShortcut('control+t'), 'Control+T')
  assert.equal(normalizeShortcut('CTRL + shift + space'), 'Control+Shift+Space')
  for (const key of [
    'Space',
    'Shift+A',
    'Control+Control+A',
    'Control+Escape',
    'cmd.exe',
    'Control+F13'
  ])
    assert.throws(() => normalizeShortcut(key))
  assert.throws(() => validateShortcuts({ ...DEFAULT_SHORTCUTS, voiceToggle: 'Ctrl+Shift+Space' }))
  assert.throws(() => validateShortcuts({ ...DEFAULT_SHORTCUTS, command: 'run' }))
})

test('global bindings roll back conflicts and failed saves, support swaps and release only owned keys', () => {
  const { ShortcutBindings } = load('src/main/shortcuts.ts')
  const keys = new Map([['Control+Shift+F8', () => {}]])
  const calls = [],
    saved = []
  let failSave = false
  const bindings = new ShortcutBindings(
    DEFAULT_SHORTCUTS,
    {
      register: (key, callback) => {
        if (keys.has(key) || key === 'Alt+F4') return false
        keys.set(key, callback)
        return true
      },
      unregister: (key) => keys.delete(key)
    },
    { petToggle: () => calls.push('pet'), voiceToggle: () => calls.push('voice') },
    (value) => {
      if (failSave) throw new Error('save failed')
      saved.push(value)
    },
    () => 'Control+Shift+F8'
  )
  assert.equal(bindings.configure(DEFAULT_SHORTCUTS, false).error, '')
  keys.get(DEFAULT_SHORTCUTS.petToggle)()
  keys.get(DEFAULT_SHORTCUTS.voiceToggle)()
  assert.deepEqual(calls, ['pet', 'voice'])
  assert.match(
    bindings.configure({ ...DEFAULT_SHORTCUTS, voiceToggle: 'Ctrl+Shift+F8' }).error,
    /冲突/
  )
  assert.match(bindings.configure({ ...DEFAULT_SHORTCUTS, voiceToggle: 'Alt+F4' }).error, /占用/)
  assert.deepEqual(bindings.getStatus().registered, { petToggle: true, voiceToggle: true })
  assert.equal(saved.length, 0)
  const swapped = {
    petToggle: DEFAULT_SHORTCUTS.voiceToggle,
    voiceToggle: DEFAULT_SHORTCUTS.petToggle
  }
  assert.equal(bindings.configure(swapped).error, '')
  keys.get(swapped.petToggle)()
  assert.equal(calls.at(-1), 'pet')
  failSave = true
  assert.match(bindings.configure(DEFAULT_SHORTCUTS).error, /save failed/)
  assert.deepEqual(bindings.getStatus().config, swapped)
  assert.equal(keys.size, 3)
  bindings.dispose()
  assert.deepEqual([...keys.keys()], ['Control+Shift+F8'])
})
test('ordinary shortcut configuration persists and reloads; malformed files fall back safely', () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'deepseek-pet-ptt-settings-'))
  const target = path.join(directory, 'push-to-talk.json')
  const storage = load('src/main/speech/ptt-settings.ts', {
    electron: { app: { getPath: () => directory } }
  })
  try {
    assert.deepEqual(storage.loadPtt(), DEFAULT_PTT)
    const config = { ...DEFAULT_PTT, key: 'F11', alt: true }
    storage.savePtt(config)
    assert.deepEqual(storage.loadPtt(), config)
    fs.writeFileSync(target, '{broken', 'utf8')
    assert.deepEqual(storage.loadPtt(), DEFAULT_PTT)
  } finally {
    fs.rmSync(target, { force: true })
    fs.rmdirSync(directory)
  }
})
function fixture(options = {}) {
  const events = [],
    saved = [],
    reserved = new Set()
  const hook = new EventEmitter()
  hook.start = () => {
    if (options.failHook) throw new Error('native failure')
  }
  hook.stop = () => {}
  const shortcuts = {
    register: (key) => {
      if (key === options.conflict || reserved.has(key)) return false
      reserved.add(key)
      return true
    },
    unregister: (key) => reserved.delete(key)
  }
  const ptt = new PushToTalk(
    { ...DEFAULT_PTT },
    shortcuts,
    () => hook,
    (e) => events.push(e),
    (c) => {
      if (options.failSave) throw new Error('save failed')
      saved.push(c)
    },
    options.supported ?? true
  )
  return { ptt, hook, events, saved, reserved }
}
const key = (code = 66, extra = {}) => ({
  keycode: code,
  ctrlKey: true,
  shiftKey: true,
  altKey: false,
  metaKey: false,
  ...extra
})
test('voice mode gates native listening, cancels a held recording and safely resumes once', () => {
  const { ptt, hook, events } = fixture()
  ptt.setListening(false)
  ptt.configure(DEFAULT_PTT)
  assert.equal(hook.listenerCount('keydown'), 0)
  hook.emit('keydown', key())
  assert.equal(events.length, 0)
  ptt.setListening(true)
  ptt.setListening(true)
  assert.equal(hook.listenerCount('keydown'), 1)
  hook.emit('keydown', key())
  ptt.setListening(false)
  hook.emit('keyup', key())
  assert.deepEqual(
    events.map((event) => event.kind),
    ['press', 'cancel']
  )
  assert.equal(hook.listenerCount('keydown'), 0)
  ptt.setListening(true)
  hook.emit('keydown', key())
  hook.emit('keyup', key())
  assert.deepEqual(
    events.map((event) => event.kind),
    ['press', 'cancel', 'press', 'release']
  )
  ptt.dispose()
})
test('keydown repeats and duplicate keyup submit one hold; modifiers can be released first', () => {
  const { ptt, hook, events } = fixture()
  assert.equal(ptt.configure(DEFAULT_PTT).registered, true)
  for (let i = 0; i < 20; i++) hook.emit('keydown', key())
  hook.emit('keyup', key(42, { shiftKey: false }))
  hook.emit('keyup', key())
  assert.deepEqual(
    events.map((e) => e.kind),
    ['press', 'release']
  )
  hook.emit('keydown', key())
  hook.emit('keyup', key())
  assert.deepEqual(
    events.map((e) => e.id),
    [1, 1, 2, 2]
  )
  ptt.dispose()
})
test('Esc cancels once; repeat while key remains down cannot restart or submit', () => {
  const { ptt, hook, events } = fixture()
  ptt.configure(DEFAULT_PTT)
  hook.emit('keydown', key())
  hook.emit('keydown', key(1))
  hook.emit('keydown', key())
  hook.emit('keyup', key())
  assert.deepEqual(
    events.map((e) => e.kind),
    ['press', 'cancel']
  )
  ptt.dispose()
})
test('wrong modifiers or unrelated keys do not record', () => {
  const { ptt, hook, events } = fixture()
  ptt.configure(DEFAULT_PTT)
  hook.emit('keydown', key(65))
  hook.emit('keydown', key(66, { ctrlKey: false }))
  hook.emit('keydown', key())
  hook.emit('keyup', key())
  assert.equal(events.length, 0)
  ptt.dispose()
})
test('conflict restores old binding and does not save bad config', () => {
  const { ptt, reserved, saved } = fixture({ conflict: 'Control+Shift+F9' })
  ptt.configure(DEFAULT_PTT)
  const status = ptt.configure({ ...DEFAULT_PTT, key: 'F9' })
  assert.match(status.error, /占用/)
  assert.equal(status.registered, true)
  assert.equal(status.config.key, 'F8')
  assert.deepEqual([...reserved], ['Control+Shift+F8'])
  assert.equal(saved.length, 1)
  ptt.dispose()
})
test('native failure and unsupported platform release reserved shortcuts without crashing', () => {
  for (const options of [{ failHook: true }, { supported: false }]) {
    const { ptt, reserved } = fixture(options)
    assert.equal(ptt.configure(DEFAULT_PTT).registered, false)
    assert.ok(ptt.getStatus().error)
    assert.equal(reserved.size, 0)
    ptt.dispose()
  }
})
test('disable, reconfigure and shutdown cancel held recording; invalid input is rejected', () => {
  const { ptt, hook, events, reserved } = fixture()
  ptt.configure(DEFAULT_PTT)
  hook.emit('keydown', key())
  assert.equal(ptt.configure({ ...DEFAULT_PTT, enabled: false }).registered, false)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['press', 'cancel']
  )
  assert.equal(reserved.size, 0)
  assert.throws(() => validatePtt({ ...DEFAULT_PTT, ctrl: false, shift: false }))
  assert.throws(() => validatePtt({ ...DEFAULT_PTT, command: 'run' }))
  ptt.dispose()
})
test('failed save rolls back registration and keeps old config', () => {
  const { ptt, reserved } = fixture({ failSave: true })
  const result = ptt.configure({ ...DEFAULT_PTT, key: 'F10' })
  assert.equal(result.config.key, 'F8')
  assert.match(result.error, /save/)
  assert.deepEqual([...reserved], ['Control+Shift+F8'])
  ptt.dispose()
})
function deferredCapture() {
  let ready
  const calls = { starts: 0, stops: 0, chat: 0 }
  const session = new SpeechSession(
    {
      startRecording: () => {
        calls.starts++
        return new Promise((resolve) => {
          ready = resolve
        })
      },
      stopRecording: async () => {
        calls.stops++
        return { bytes: new Uint8Array(100) }
      },
      cancelRecording: () => {},
      stopPlayback: () => {},
      play: async (_, _signal, started) => {
        started()
      }
    },
    { transcribe: async () => 'text', synthesize: async () => ({}) },
    async () => {
      calls.chat++
      return 'reply'
    },
    () => {},
    () => {}
  )
  const hold = new HoldToTalk(session, () => false)
  return { hold, session, calls, ready: () => ready() }
}
test('release while capture starts is queued; repeats and duplicate releases never submit twice', async () => {
  const { hold, calls, ready } = deferredCapture()
  const start = hold.handle({ kind: 'press', id: 1 })
  await hold.handle({ kind: 'press', id: 1 })
  await hold.handle({ kind: 'release', id: 1 })
  await hold.handle({ kind: 'release', id: 1 })
  ready()
  await start
  assert.deepEqual(calls, { starts: 1, stops: 1, chat: 1 })
})
test('cancel during capture startup blocks late recording and chat', async () => {
  const { hold, session, calls, ready } = deferredCapture()
  const start = hold.handle({ kind: 'press', id: 1 })
  await hold.handle({ kind: 'cancel', id: 1 })
  ready()
  await start
  await hold.handle({ kind: 'release', id: 1 })
  assert.equal(session.snapshot.phase, 'idle')
  assert.deepEqual(calls, { starts: 1, stops: 0, chat: 0 })
})
test('busy TTS or text chat is not owned or stopped by PTT', async () => {
  for (const busy of [true, false]) {
    let cancelled = false
    const hold = new HoldToTalk(
      {
        busy,
        cancel: () => {
          cancelled = true
        },
        start: () => assert.fail('must not start'),
        stopRecording: () => assert.fail('must not stop')
      },
      () => !busy
    )
    for (const kind of ['press', 'release', 'cancel']) await hold.handle({ kind, id: 1 })
    assert.equal(cancelled, false)
  }
})
