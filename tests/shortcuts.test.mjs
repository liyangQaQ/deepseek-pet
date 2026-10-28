/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests are JavaScript. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Module, { createRequire } from 'node:module'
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

const { DEFAULT_SHORTCUTS, normalizeShortcut, validateShortcuts } = load('src/shared/shortcuts.ts')

test('global shortcut storage persists canonical bindings', () => {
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

test('shortcut validation canonicalizes modifier order and rejects duplicates and extra fields', () => {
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
    }
  )
  assert.equal(bindings.configure(DEFAULT_SHORTCUTS, false).error, '')
  keys.get(DEFAULT_SHORTCUTS.petToggle)()
  keys.get(DEFAULT_SHORTCUTS.voiceToggle)()
  assert.deepEqual(calls, ['pet', 'voice'])
  assert.match(
    bindings.configure({ ...DEFAULT_SHORTCUTS, voiceToggle: 'Ctrl+Shift+F8' }).error,
    /占用/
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
