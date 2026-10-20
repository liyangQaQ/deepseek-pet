/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests are JavaScript. */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Module, { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const nativeRequire = createRequire(import.meta.url)
const directory = path.dirname(fileURLToPath(import.meta.url))
const cache = new Map()
function load(relative) {
  const filename = path.resolve(directory, relative)
  if (cache.has(filename)) return cache.get(filename).exports
  const mod = new Module(filename)
  mod.filename = filename
  mod.require = (name) =>
    name.startsWith('.')
      ? load(path.relative(directory, path.resolve(path.dirname(filename), `${name}.ts`)))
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
const { SpeechSession } = load('../src/renderer/src/audio/SpeechSession.ts')
const { MockAudioController } = load('../src/renderer/src/audio/MockAudioController.ts')
const { createSpeechService } = load('../src/main/speech/service.ts')
const { SpeechError, speechDelay } = load('../src/shared/speech.ts')
const { createMockAudio } = load('../src/shared/mock-audio.ts')
const clip = { ...createMockAudio(20, 0), source: 'mock' }
function fixture(overrides = {}) {
  const states = []
  const calls = { starts: 0, chat: 0, synth: 0, plays: 0 }
  const audio = {
    startRecording: async () => {
      calls.starts++
    },
    stopRecording: async () => clip,
    cancelRecording: () => {},
    stopPlayback: () => {},
    play: async (_, signal, started) => {
      calls.plays++
      started()
      await speechDelay(5, signal)
    },
    ...overrides.audio
  }
  const provider = {
    id: 'test',
    transcribe: async () => '你好小鲸',
    synthesize: async () => {
      calls.synth++
      return createMockAudio(20)
    },
    ...overrides.provider
  }
  const send =
    overrides.send ??
    (async (text) => {
      calls.chat++
      assert.equal(text, '你好小鲸')
      return '模拟聊天回复'
    })
  const session = new SpeechSession(
    audio,
    provider,
    send,
    () => {},
    (state) => states.push(state),
    overrides.onTranscript
  )
  return { session, states, calls }
}

test('input-only recognition fills the draft once without chat, synthesis or playback', async () => {
  let draft = 'already typed'
  const { session, calls } = fixture({
    onTranscript: (text) => {
      draft += `\n${text}`
    }
  })
  await session.start()
  await session.stopRecording()
  await session.stopRecording()
  await session.speak('must not speak')
  assert.equal(draft, 'already typed\n你好小鲸')
  assert.equal(session.snapshot.phase, 'idle')
  assert.equal(calls.chat, 0)
  assert.equal(calls.synth, 0)
  assert.equal(calls.plays, 0)
})

test('input-only permission and network failures keep the existing draft unchanged', async () => {
  for (const code of ['PERMISSION_DENIED', 'NETWORK']) {
    let draft = 'keep this draft'
    let deliveries = 0
    const { session, calls } = fixture({
      onTranscript: (text) => {
        deliveries++
        draft = text
      },
      ...(code === 'PERMISSION_DENIED'
        ? {
            audio: {
              startRecording: async () => {
                throw new SpeechError(code, 'test permission rejected')
              }
            }
          }
        : {
            provider: {
              transcribe: async () => {
                throw new SpeechError(code, 'test recognition network failure')
              }
            }
          })
    })
    await session.start()
    await session.stopRecording()
    assert.equal(session.snapshot.phase, 'error')
    assert.ok(session.snapshot.error)
    assert.equal(deliveries, 0)
    assert.equal(draft, 'keep this draft')
    assert.equal(calls.chat, 0)
    assert.equal(calls.synth, 0)
  }
})

test('rapid stop during startup is queued once; cancelling recognition drops a late input result', async () => {
  let captureReady
  let recognized
  const deliveries = []
  const { session, calls } = fixture({
    onTranscript: (text) => deliveries.push(text),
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
  await session.start()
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
  assert.equal(calls.chat, 0)
})

test('missing online adapter reports unavailable and never falls back to a simulated recording', async () => {
  let used = false
  const session = new SpeechSession(
    null,
    {
      transcribe: () => {
        used = true
      }
    },
    () => null,
    () => {},
    () => {},
    () => {
      used = true
    }
  )
  await session.start()
  await session.stopRecording()
  assert.equal(session.snapshot.phase, 'error')
  assert.match(session.snapshot.error, /尚未接入/)
  assert.equal(used, false)
})

test('record → STT → existing chat → TTS → playback reaches speaking and ends idle', async () => {
  const { session, states, calls } = fixture()
  await session.start()
  assert.equal(session.snapshot.phase, 'recording')
  await session.stopRecording()
  assert.equal(session.snapshot.transcript, '你好小鲸')
  assert.equal(session.snapshot.phase, 'idle')
  assert.equal(states.at(-1), 'idle')
  assert.ok(states.indexOf('listening') < states.indexOf('thinking'))
  assert.ok(states.indexOf('thinking') < states.indexOf('speaking'))
  assert.equal(calls.chat, 1)
  assert.equal(calls.synth, 1)
  assert.equal(calls.plays, 1)
})

test('cancel recording and repeated start cannot send chat or start duplicate capture', async () => {
  const { session, calls } = fixture()
  await session.start()
  await session.start()
  assert.equal(calls.starts, 1)
  session.cancel()
  await session.stopRecording()
  assert.equal(session.snapshot.phase, 'idle')
  assert.equal(calls.chat, 0)
})

test('cancel during STT ignores late transcript', async () => {
  let finish
  const { session, calls } = fixture({
    provider: {
      transcribe: () =>
        new Promise((resolve) => {
          finish = resolve
        })
    }
  })
  await session.start()
  const pending = session.stopRecording()
  await Promise.resolve()
  await Promise.resolve()
  session.cancel()
  finish('迟到的文字')
  await pending
  assert.equal(calls.chat, 0)
  assert.equal(calls.plays, 0)
  assert.equal(session.snapshot.phase, 'idle')
})

test('cancel during chat ignores late reply and never synthesizes or plays it', async () => {
  let finish
  const { session, calls } = fixture({
    send: () =>
      new Promise((resolve) => {
        finish = resolve
      })
  })
  await session.start()
  const pending = session.stopRecording()
  for (let i = 0; i < 4; i++) await Promise.resolve()
  session.cancel()
  finish('迟到的回复')
  await pending
  assert.equal(calls.synth, 0)
  assert.equal(calls.plays, 0)
  assert.equal(session.snapshot.phase, 'idle')
})

test('manual stop during playback returns idle and blocks stale playback callbacks', async () => {
  let started
  const { session, states } = fixture({
    audio: {
      play: async (_, signal, callback) => {
        started = callback
        callback()
        await speechDelay(100, signal)
      }
    }
  })
  const playing = session.speak('你好')
  for (let i = 0; i < 4; i++) await Promise.resolve()
  assert.equal(session.snapshot.phase, 'playing')
  session.cancel()
  await playing
  started()
  assert.equal(session.snapshot.phase, 'idle')
  assert.equal(states.at(-1), 'idle')
})

test('permission denial, empty recording and STT errors do not send a chat request', async () => {
  for (const audio of [
    {
      startRecording: async () => {
        throw new SpeechError('PERMISSION_DENIED', '拒绝')
      }
    },
    { stopRecording: async () => ({ ...clip, bytes: new Uint8Array() }) }
  ]) {
    const { session, calls } = fixture({ audio })
    await session.start()
    await session.stopRecording()
    assert.equal(session.snapshot.phase, 'error')
    assert.equal(calls.chat, 0)
  }
  const { session, calls } = fixture({
    provider: {
      transcribe: async () => {
        throw new SpeechError('NETWORK', '识别网络失败')
      }
    }
  })
  await session.start()
  await session.stopRecording()
  assert.equal(session.snapshot.error, '识别网络失败')
  assert.equal(calls.chat, 0)
})

test('TTS and playback failures are recoverable, keeping state confused rather than speaking', async () => {
  const { session, states } = fixture({
    provider: {
      synthesize: async () => {
        throw new SpeechError('NETWORK', '合成失败')
      }
    }
  })
  await session.speak('你好')
  assert.equal(session.snapshot.phase, 'error')
  assert.equal(states.at(-1), 'confused')
  const next = fixture()
  next.session.setScenario('playback-error')
  await next.session.speak('你好')
  assert.equal(next.session.snapshot.phase, 'error')
  next.session.setScenario('normal')
  await next.session.speak('你好')
  assert.equal(next.session.snapshot.phase, 'idle')
})

test('main process speech validates payloads and returns Chinese mock results/WAV, no credentials', async () => {
  const service = createSpeechService()
  for (const recording of [
    null,
    { ...clip, source: 'microphone' },
    { ...clip, bytes: new Uint8Array(2000001) }
  ]) {
    assert.equal((await service.transcribe(recording, 'normal')).error.code, 'INVALID_INPUT')
  }
  assert.equal(
    (await service.transcribe({ ...clip, bytes: new Uint8Array() }, 'normal')).error.code,
    'EMPTY_RECORDING'
  )
  assert.equal((await service.transcribe(clip, 'unknown')).error.code, 'INVALID_INPUT')
  assert.equal((await service.synthesize('', 'normal')).error.code, 'INVALID_INPUT')
  const text = await service.transcribe(clip, 'normal')
  assert.equal(text.ok, true)
  assert.ok(text.value.includes('小鲸'))
  const audio = await service.synthesize('你好', 'normal')
  assert.equal(audio.ok, true)
  assert.equal(new TextDecoder().decode(audio.value.bytes.slice(0, 4)), 'RIFF')
  assert.equal((await service.transcribe(clip, 'stt-network')).error.code, 'NETWORK')
  assert.equal((await service.synthesize('你好', 'tts-network')).error.code, 'NETWORK')
})

test('main process can cancel STT and rejects concurrent requests', async () => {
  const service = createSpeechService()
  const pending = service.transcribe(clip, 'normal')
  assert.equal((await service.synthesize('你好', 'normal')).error.code, 'BUSY')
  service.cancel()
  assert.equal((await pending).error.code, 'CANCELLED')
})

const originalAudio = globalThis.Audio
const originalRevoke = URL.revokeObjectURL
after(() => {
  globalThis.Audio = originalAudio
  URL.revokeObjectURL = originalRevoke
})
test('AudioController releases audio/Blob on ended and abort; mock microphone permission fails explicitly', async () => {
  const audioInstances = []
  let revoked = 0
  URL.revokeObjectURL = (url) => {
    revoked++
    originalRevoke.call(URL, url)
  }
  globalThis.Audio = class {
    constructor() {
      audioInstances.push(this)
    }
    play() {
      return Promise.resolve()
    }
    pause() {
      this.paused = true
    }
    removeAttribute(name) {
      assert.equal(name, 'src')
    }
    load() {
      this.loaded = true
    }
  }
  const audio = new MockAudioController()
  let started = false
  const first = audio.play(clip, new AbortController().signal, () => {
    started = true
  })
  await Promise.resolve()
  assert.equal(started, true)
  audioInstances.at(-1).onended()
  await first
  assert.equal(audioInstances.at(-1).paused, true)
  assert.equal(revoked, 1)
  const controller = new AbortController()
  const second = audio.play(clip, controller.signal, () => {})
  controller.abort()
  await assert.rejects(second, { code: 'CANCELLED' })
  assert.equal(revoked, 2)
  await assert.rejects(
    audio.startRecording({ scenario: 'permission-denied', signal: new AbortController().signal }),
    { code: 'PERMISSION_DENIED' }
  )
})
