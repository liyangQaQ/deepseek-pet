/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node fixtures. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import Module, { createRequire } from 'node:module'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import ts from 'typescript'
const require = createRequire(import.meta.url)
function load(file, overrides = {}) {
  const filename = path.resolve(file),
    mod = new Module(filename)
  mod.filename = filename
  mod.require = (id) =>
    overrides[id] ??
    (id.startsWith('.')
      ? load(path.resolve(path.dirname(filename), id + '.ts'), overrides)
      : require(id))
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText,
    filename
  )
  return mod.exports
}
const valid = {
  source: 'microphone',
  mimeType: 'audio/webm',
  durationMs: 1000,
  bytes: new Uint8Array(100)
}
valid.bytes.set([0x1a, 0x45, 0xdf, 0xa3])
function serviceFixture() {
  const children = [],
    calls = []
  const { createLocalSpeechService } = load('src/main/speech/local.ts', {
    electron: {
      app: { getPath: () => '/isolated', getAppPath: () => process.cwd(), isPackaged: false }
    },
    'node:fs': { existsSync: () => true },
    'node:child_process': {
      spawn: (...args) => {
        calls.push(args)
        const child = new EventEmitter()
        child.stdin = new PassThrough()
        child.stdout = new PassThrough()
        child.stderr = new PassThrough()
        child.kill = () => {
          child.killed = true
        }
        children.push(child)
        return child
      }
    }
  })
  return { service: createLocalSpeechService(), children, calls }
}
test('local worker validates payload, limits concurrency and uses fixed offline paths without a shell', async () => {
  const { service, children, calls } = serviceFixture()
  for (const input of [
    null,
    { ...valid, path: 'arbitrary' },
    { ...valid, source: 'mock' },
    { ...valid, durationMs: 30001 },
    { ...valid, bytes: new Uint8Array(2_000_001) }
  ])
    assert.equal((await service.transcribe(input)).error.code, 'INVALID_INPUT')
  assert.equal(calls.length, 0)
  const request = service.transcribe(valid)
  assert.equal((await service.transcribe(valid)).error.code, 'BUSY')
  assert.equal(calls[0][2].shell, false)
  assert.equal(calls[0][2].windowsHide, true)
  assert.equal(calls[0][2].env.HF_HUB_OFFLINE, '1')
  children[0].stdout.write(JSON.stringify({ text: '本地中文识别' }))
  children[0].emit('close', 0)
  assert.deepEqual(await request, { ok: true, value: '本地中文识别' })
})
test('local cancel kills worker, ignores late output and permits a new operation; invalid results fail closed', async () => {
  const { service, children } = serviceFixture()
  const pending = service.transcribe(valid)
  service.cancel()
  assert.equal((await pending).error.code, 'CANCELLED')
  assert.equal(children[0].killed, true)
  children[0].stdout.write('{"text":"late"}')
  children[0].emit('close', 0)
  const next = service.transcribe(valid)
  children[1].stdout.write('private upstream diagnostic')
  children[1].emit('close', 1)
  const result = await next
  assert.equal(result.error.code, 'UNAVAILABLE')
  assert.equal(result.error.message.includes('private'), false)
})
test('microphone records bounded webm and releases tracks; permission startup cancellation drops late stream', async (t) => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    originalRecorder = globalThis.MediaRecorder
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else delete globalThis.navigator
    globalThis.MediaRecorder = originalRecorder
  })
  let stopped = 0,
    acquire
  const stream = { getTracks: () => [{ stop: () => stopped++ }] }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => stream } }
  })
  globalThis.MediaRecorder = class {
    static isTypeSupported() {
      return true
    }
    state = 'inactive'
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob([new Uint8Array(100)]) })
        this.onstop?.()
      })
    }
  }
  const { MicrophoneAudioController } = load('src/renderer/src/audio/MicrophoneAudioController.ts')
  const audio = new MicrophoneAudioController(),
    controller = new AbortController()
  await audio.startRecording({ signal: controller.signal })
  const clip = await audio.stopRecording()
  assert.equal(clip.mimeType, 'audio/webm')
  assert.equal(clip.source, 'microphone')
  assert.equal(clip.bytes.length, 100)
  assert.equal(stopped, 1)
  navigator.mediaDevices.getUserMedia = () =>
    new Promise((resolve) => {
      acquire = resolve
    })
  const late = audio.startRecording({ signal: controller.signal })
  controller.abort()
  acquire(stream)
  await assert.rejects(late, (error) => error.code === 'CANCELLED')
  assert.equal(stopped, 2)
})

test('input-only session stops at the 30-second limit and transcribes once without auto-chat or TTS', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { SpeechSession } = load('src/renderer/src/audio/SpeechSession.ts')
  const delivered = []
  let stops = 0
  const audio = {
    startRecording: async () => {},
    stopRecording: async () => {
      stops++
      return valid
    },
    cancelRecording: () => {},
    stopPlayback: () => {}
  }
  const provider = { transcribe: async () => '中文转写', synthesize: () => assert.fail('No TTS') }
  const session = new SpeechSession(
    audio,
    provider,
    () => assert.fail('No auto-chat'),
    () => {},
    () => {},
    (text) => delivered.push(text)
  )
  await session.start()
  t.mock.timers.tick(30000)
  for (let i = 0; i < 5; i++) await Promise.resolve()
  assert.equal(stops, 1)
  assert.deepEqual(delivered, ['中文转写'])
  assert.equal(session.snapshot.phase, 'idle')
})
