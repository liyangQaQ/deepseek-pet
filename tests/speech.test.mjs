/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests are JavaScript. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Module, { createRequire } from 'node:module'
import ts from 'typescript'

const nativeRequire = createRequire(import.meta.url)
const cache = new Map()
function load(filename) {
  filename = path.resolve(filename)
  if (cache.has(filename)) return cache.get(filename).exports
  const mod = new Module(filename)
  mod.filename = filename
  mod.require = (name) =>
    name.startsWith('.')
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

const { SpeechSession } = load('src/renderer/src/audio/SpeechSession.ts')
const { SpeechError } = load('src/shared/speech.ts')
const clip = {
  bytes: new Uint8Array(100),
  mimeType: 'audio/webm',
  durationMs: 20,
  source: 'microphone'
}

function fixture(overrides = {}) {
  const states = []
  const deliveries = []
  const calls = { starts: 0 }
  const audio = {
    startRecording: async () => {
      calls.starts++
    },
    stopRecording: async () => clip,
    cancelRecording: () => {},
    ...overrides.audio
  }
  const provider = {
    transcribe: async () => '你好小鲸',
    ...overrides.provider
  }
  const session = new SpeechSession(
    audio,
    provider,
    () => {},
    (state) => states.push(state),
    (text) => deliveries.push(text)
  )
  return { session, states, deliveries, calls }
}

test('recognition fills the draft once and returns to idle without chat or playback', async () => {
  const { session, states, deliveries, calls } = fixture()
  await session.start()
  assert.equal(session.snapshot.phase, 'recording')
  await session.stopRecording()
  await session.stopRecording()
  assert.deepEqual(deliveries, ['你好小鲸'])
  assert.equal(session.snapshot.transcript, '你好小鲸')
  assert.equal(session.snapshot.phase, 'idle')
  assert.equal(states.at(-1), 'idle')
  assert.ok(states.indexOf('listening') < states.indexOf('thinking'))
  assert.equal(calls.starts, 1)
})

test('permission and recognition failures keep the existing draft unchanged', async () => {
  for (const failure of [
    {
      audio: {
        startRecording: async () => {
          throw new SpeechError('PERMISSION_DENIED', '拒绝')
        }
      }
    },
    {
      provider: {
        transcribe: async () => {
          throw new SpeechError('UNAVAILABLE', '识别失败')
        }
      }
    }
  ]) {
    const { session, deliveries } = fixture(failure)
    await session.start()
    await session.stopRecording()
    assert.equal(session.snapshot.phase, 'error')
    assert.ok(session.snapshot.error)
    assert.equal(deliveries.length, 0)
  }
})

test('rapid stop during startup is queued once; cancelling recognition drops a late result', async () => {
  let captureReady
  let recognized
  const { session, deliveries } = fixture({
    audio: {
      startRecording: () =>
        new Promise((resolve) => {
          captureReady = resolve
        })
    },
    provider: {
      transcribe: () =>
        new Promise((resolve) => {
          recognized = resolve
        })
    }
  })
  const starting = session.start()
  await session.stopRecording()
  await session.stopRecording()
  captureReady()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  assert.equal(session.snapshot.phase, 'transcribing')
  session.cancel()
  recognized('late input')
  await starting
  assert.deepEqual(deliveries, [])
  assert.equal(session.snapshot.phase, 'idle')
})

test('cancel during recognition ignores a late transcript', async () => {
  let finish
  const { session, deliveries } = fixture({
    provider: {
      transcribe: () =>
        new Promise((resolve) => {
          finish = resolve
        })
    }
  })
  await session.start()
  const pending = session.stopRecording()
  for (let i = 0; i < 4; i++) await Promise.resolve()
  session.cancel()
  finish('迟到的文字')
  await pending
  assert.deepEqual(deliveries, [])
  assert.equal(session.snapshot.phase, 'idle')
})

test('empty recording and repeated start are rejected without duplicate capture', async () => {
  const { session, calls } = fixture({
    audio: { stopRecording: async () => ({ ...clip, bytes: new Uint8Array() }) }
  })
  await session.start()
  await session.start()
  await session.stopRecording()
  assert.equal(calls.starts, 1)
  assert.equal(session.snapshot.phase, 'error')
  assert.match(session.snapshot.error, /录音为空/)
})

test('a second start while recording does not open another microphone session', async () => {
  const { session, calls } = fixture()
  const first = session.start()
  await session.start()
  await first
  assert.equal(calls.starts, 1)
  session.cancel()
})
