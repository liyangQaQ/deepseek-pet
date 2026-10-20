/* eslint @typescript-eslint/no-require-imports: "off", @typescript-eslint/explicit-function-return-type: "off" -- Explicit real offline speech probe with synthetic audio. */
const { app, BrowserWindow, session, globalShortcut } = require('electron')
const { join, resolve } = require('node:path')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const root = resolve(__dirname, '..')
const fixture = process.argv[2]
assert.ok(fixture, 'Pass a known synthetic Chinese WAV fixture; never the daily microphone')
process.env.DEEPSEEK_PET_SPEECH_ROOT ||= join(app.getPath('appData'), 'deepseek-pet/speech-runtime')
app.getAppPath = () => root
const profile = mkdtempSync(join(tmpdir(), 'deepseek-local-stt-'))
app.setPath('userData', profile)
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
app.commandLine.appendSwitch('use-file-for-fake-audio-capture', fixture)
writeFileSync(
  join(profile, 'chat-settings.json'),
  JSON.stringify({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', mockMode: true })
)
writeFileSync(
  join(profile, 'push-to-talk.json'),
  JSON.stringify({ enabled: false, key: 'F8', ctrl: true, shift: true, alt: false })
)
writeFileSync(
  join(profile, 'shortcuts.json'),
  JSON.stringify({ petToggle: 'Control+Alt+Shift+F10', voiceToggle: 'control+t' })
)
let voiceShortcut
const register = globalShortcut.register.bind(globalShortcut)
globalShortcut.register = (key, callback) => {
  const ok = register(key, callback)
  if (ok && ['Control+T', 'Control+Alt+Shift+F11'].includes(key)) voiceShortcut = callback
  return ok
}
require('../out/main/index.js')
app.whenReady().then(async () => {
  const deadline = setTimeout(() => app.exit(1), 110000)
  try {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (_, cb) => cb({ cancel: true })
    )
    const pet = BrowserWindow.getAllWindows()[0]
    if (pet.webContents.isLoading()) await once(pet.webContents, 'did-finish-load')
    await pet.webContents.executeJavaScript('window.api.openChatPanel()')
    const panel = BrowserWindow.getAllWindows().find((w) => w !== pet)
    if (panel.webContents.isLoading()) await once(panel.webContents, 'did-finish-load')
    panel.webContents.setBackgroundThrottling(false)
    const js = (code) => panel.webContents.executeJavaScript(code, true)
    const wait = async (code) => {
      const end = Date.now() + 90000
      while (!(await js(code))) {
        if (Date.now() > end) throw Error('Speech UI timeout')
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    await wait('!!document.querySelector(\'[aria-label="语音输入"]:not(:disabled)\')')
    await js(
      `(() => { const input = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '保留原有草稿'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`
    )
    const controlTAvailable = typeof voiceShortcut === 'function'
    if (!controlTAvailable) {
      const status = await js('window.api.getShortcuts()')
      assert.match(status.error, /Control\+T.*占用/)
      const fallback = await js(
        'window.api.configureShortcuts({petToggle:"Control+Alt+Shift+F10",voiceToggle:"Control+Alt+Shift+F11"})'
      )
      assert.equal(fallback.error, '')
    }
    const started = Date.now()
    assert.equal((await js('window.api.getShortcuts()')).voiceEnabled, false)
    // Observe actual recorder tracks to verify mode-off releases the microphone without transcription.
    await js(`(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (...args) => {
        const stream = await original(...args); window.testSpeechStream = stream; return stream;
      };
    })()`)
    await js('document.querySelector(\'[aria-label="语音输入"]\').click()')
    await wait('window.testSpeechStream?.getAudioTracks().some(t=>t.readyState === "live")')
    await js('window.api.setVoiceMode(false)')
    await wait('window.testSpeechStream.getTracks().every(t=>t.readyState === "ended")')
    await wait('!!document.querySelector(\'[aria-label="语音输入"]:not(:disabled)\')')
    assert.equal(await js("document.querySelector('textarea').value"), '保留原有草稿')
    assert.equal(
      typeof voiceShortcut,
      'function',
      'The configured recording shortcut must be registered by Electron'
    )
    voiceShortcut()
    await wait('window.testSpeechStream?.getAudioTracks().some(t=>t.readyState === "live")')
    await wait('!!document.querySelector(\'[aria-label="停止录音并识别"]\')')
    await new Promise((r) => setTimeout(r, 6500))
    voiceShortcut()
    await wait(
      "document.querySelector('textarea').value.includes('\\n') || !!document.querySelector('.chat-error')"
    )
    const text = await js("document.querySelector('textarea').value")
    assert.ok(
      /学习|语音识别|中文/u.test(text),
      'Known Chinese audio must be transcribed by the actual local model: ' +
        (await js("document.querySelector('.chat-error')?.textContent || 'empty transcript'"))
    )
    assert.ok(text.startsWith('保留原有草稿\n'))
    assert.equal(
      await js("document.querySelectorAll('.chat-message').length"),
      0,
      'Transcription must not auto-send'
    )
    await js("document.querySelector('.chat-compose').requestSubmit()")
    await wait("document.querySelectorAll('.chat-message.assistant').length === 1")
    console.log(
      JSON.stringify({
        ok: true,
        actualFasterWhisper: true,
        syntheticMicrophone: true,
        offline: true,
        draftThenExistingChat: true,
        modeOffReleasesTracks: true,
        shortcutStartsAndStopsRecording: true,
        controlTAvailable,
        elapsedMs: Date.now() - started
      })
    )
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  } finally {
    clearTimeout(deadline)
    app.exit(process.exitCode || 0)
  }
})
