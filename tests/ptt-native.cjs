/* eslint @typescript-eslint/no-require-imports: "off" -- Electron smoke entry uses CommonJS. */
// Run with Electron, not Node. Does not open windows, capture audio or inject keys.
const { app, globalShortcut } = require('electron')
const { createRequire } = require('node:module')
const { resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { mkdtempSync } = require('node:fs')

app.setPath('userData', mkdtempSync(resolve(tmpdir(), 'deepseek-pet-native-')))
app.whenReady().then(async () => {
  let hook
  const accelerator = 'Control+Shift+F11'
  try {
    const load = process.env.PTT_TEST_APP
      ? createRequire(resolve(process.env.PTT_TEST_APP, 'package.json'))
      : require
    hook = load('uiohook-napi').uIOhook
    if (!globalShortcut.register(accelerator, () => {})) {
      throw new Error('Native smoke shortcut occupied: Control+Shift+F11')
    }
    hook.start()
    await new Promise((resolve) => setTimeout(resolve, 100))
    hook.stop()
    hook = null
    const second = load('uiohook-napi').uIOhook
    second.start()
    second.stop()
    console.log(
      JSON.stringify({
        ok: true,
        electron: process.versions.electron,
        node: process.versions.node,
        arch: process.arch,
        packagedModule: Boolean(process.env.PTT_TEST_APP)
      })
    )
    app.exit(0)
  } catch (error) {
    console.error(error.message)
    if (hook) {
      try {
        hook.stop()
      } catch {
        /* Cleanup after failed start. */
      }
    }
    app.exit(1)
  } finally {
    globalShortcut.unregister(accelerator)
  }
})
