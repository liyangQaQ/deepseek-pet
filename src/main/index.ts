import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  globalShortcut,
  screen,
  powerMonitor
} from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { getPetWindowSize } from '../shared/pet'
import { loadSettings, saveSettings, validateSettingsPatch } from './settings'
import { createChatService } from './chat'
import { createLocalSpeechService } from './speech/local'
import { DEFAULT_PANEL_STATE, validatePanelState } from '../shared/chat-panel'
import type { ChatPanelCommand } from '../shared/chat-panel'
import { PetDrag } from './pet-drag'
import { ShortcutBindings, loadShortcuts, saveShortcuts } from './shortcuts'
import type { ShortcutStatus } from '../shared/shortcuts'

let tray: Tray | null = null
let petWindow: BrowserWindow | null = null
let quitting = false
const debug = (message: string): void => {
  if (is.dev) console.log(`[deepseek-pet] ${message}`)
}
app.on('before-quit', () => {
  quitting = true
})

function showPet(): void {
  if (!petWindow || petWindow.isDestroyed()) {
    debug('showPet: no live pet window')
    return
  }
  if (petWindow.isMinimized()) petWindow.restore()
  petWindow.show()
  petWindow.focus()
}

function createWindow(): void {
  debug('createWindow')
  if (petWindow && !petWindow.isDestroyed()) {
    debug('reusing existing pet window')
    showPet()
    return
  }
  let settings = loadSettings()
  const [width, height] = getPetWindowSize(settings.size)
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width,
    height,
    title: 'DeepSeekPet',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  debug(`pet window constructed (${width}x${height})`)
  petWindow = mainWindow
  const petDrag = new PetDrag(mainWindow, screen)
  mainWindow.on('blur', () => petDrag.stop())
  mainWindow.on('hide', () => petDrag.stop())
  mainWindow.webContents.on('did-start-loading', () => petDrag.stop())

  mainWindow.on('ready-to-show', () => {
    debug('pet window ready-to-show')
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (details.url === 'https://electron-vite.org/') {
      void shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  // Keep this window on its own local page; IPC accepts only that main frame.
  const rendererURL =
    is.dev && process.env['ELECTRON_RENDERER_URL']
      ? new URL(process.env['ELECTRON_RENDERER_URL']).href
      : pathToFileURL(join(__dirname, '../renderer/index.html')).href
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== rendererURL) event.preventDefault()
  })
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[deepseek-pet] renderer failed to load (${code}): ${description} ${url}`)
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[deepseek-pet] renderer gone: ${details.reason} (${details.exitCode})`)
  })
  // Native drag regions can swallow DOM hover. Send only a boolean, never global coordinates.
  let previousHover: boolean | undefined
  const hoverTimer = setInterval(() => {
    if (mainWindow.isDestroyed()) return
    const point = screen.getCursorScreenPoint()
    const bounds = mainWindow.getBounds()
    const hovered =
      mainWindow.isVisible() &&
      point.x >= bounds.x &&
      point.y >= bounds.y &&
      point.x < bounds.x + bounds.width &&
      point.y < bounds.y + bounds.height
    if (hovered !== previousHover && mainWindow.webContents.getURL() === rendererURL) {
      previousHover = hovered
      mainWindow.webContents.send('pet:hover', hovered)
    }
  }, 100)
  hoverTimer.unref()
  mainWindow.webContents.on('did-finish-load', () => {
    previousHover = undefined
  })

  let chatPanel: BrowserWindow | null = null
  let chatDrag: PetDrag | null = null
  let panelReady = false
  let panelWantsVisible = false
  let panelState = { ...DEFAULT_PANEL_STATE }
  let pendingPanelMessages: ChatPanelCommand[] = []
  const chatURL = `${rendererURL}#chat`
  const trustedChat = (contents: Electron.WebContents | null): boolean =>
    !!chatPanel &&
    !chatPanel.isDestroyed() &&
    contents === chatPanel.webContents &&
    contents.getURL() === chatURL
  const permissions = mainWindow.webContents.session
  permissions.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      trustedChat(contents) &&
      permission === 'media' &&
      details.mediaType === 'audio' &&
      details.isMainFrame &&
      details.requestingUrl === chatURL
  )
  permissions.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      trustedChat(contents) &&
        permission === 'media' &&
        details.isMainFrame &&
        details.requestingUrl === chatURL &&
        'mediaTypes' in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio'
    )
  })
  const frameMatches = (
    event: IpcMainInvokeEvent | IpcMainEvent,
    window: BrowserWindow | null,
    url: string
  ): boolean =>
    !!window &&
    !window.isDestroyed() &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame?.url === url
  const checkPanelSender = (event: IpcMainInvokeEvent): void => {
    if (!frameMatches(event, chatPanel, chatURL))
      throw new Error('Unauthorized chat panel operation')
  }
  const publishPanelState = (): void => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('chat:panel-state', panelState)
  }
  ipcMain.handle('pet:interact', (event) => {
    checkSender(event)
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('pet:activity')
  })
  ipcMain.handle('pet:begin-drag', (event) => {
    if (!frameMatches(event, mainWindow, rendererURL)) throw new Error('Unauthorized pet drag')
    petDrag.start()
  })
  ipcMain.handle('pet:end-drag', (event) => {
    if (!frameMatches(event, mainWindow, rendererURL)) throw new Error('Unauthorized pet drag')
    petDrag.stop()
  })
  const sendPanelMessage = (command: ChatPanelCommand): void => {
    if (!chatPanel || chatPanel.isDestroyed()) return
    if (!panelReady) {
      // Bounded startup queue preserves a fast voice toggle before React subscribes.
      if (pendingPanelMessages.length < 8) pendingPanelMessages.push(command)
      return
    }
    chatPanel.webContents.send('chat:panel-command', command)
  }
  const openChatPanel = (): void => {
    panelWantsVisible = true
    if (chatPanel && !chatPanel.isDestroyed()) {
      if (chatPanel.isMinimized()) chatPanel.restore()
      chatPanel.show()
      chatPanel.focus()
      return
    }
    panelReady = false
    chatPanel = new BrowserWindow({
      width: 460,
      height: 620,
      minWidth: 360,
      minHeight: 420,
      title: 'DeepSeekPet · 聊天',
      frame: false,
      show: false,
      backgroundColor: '#f1faff',
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    const panel = chatPanel
    const publishWindowState = (): void => {
      if (!panel.isDestroyed())
        panel.webContents.send('chat:window-state', {
          maximized: panel.isMaximized(),
          fullscreen: panel.isFullScreen()
        })
    }
    panel.on('maximize', publishWindowState)
    panel.on('unmaximize', publishWindowState)
    panel.on('enter-full-screen', publishWindowState)
    panel.on('leave-full-screen', publishWindowState)
    const drag = new PetDrag(panel, screen)
    chatDrag = drag
    panel.on('hide', () => drag.stop())
    panel.on('blur', () => drag.stop())
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    panel.webContents.on('will-navigate', (event, url) => {
      if (url !== chatURL) event.preventDefault()
    })
    panel.webContents.on('did-start-loading', () => {
      if (panelReady) pendingPanelMessages = []
      panelReady = false
      localSpeech.cancel()
      panelState = { ...DEFAULT_PANEL_STATE }
      publishPanelState()
    })
    panel.on('ready-to-show', () => {
      if (panelWantsVisible) {
        panel.show()
        panel.focus()
      }
    })
    panel.webContents.on('did-finish-load', () => {
      if (panelWantsVisible) {
        panel.show()
        panel.focus()
      }
    })
    // Closing a conversation hides its window, retaining the draft and React history.
    panel.on('close', (event) => {
      if (quitting) return
      event.preventDefault()
      panelWantsVisible = false
      cancelVoice()
      pendingPanelMessages = []
      panel.hide()
    })
    panel.on('closed', () => {
      localSpeech.cancel()
      drag.stop()
      if (chatPanel !== panel) return
      chatDrag = null
      chatPanel = null
      panelReady = false
      pendingPanelMessages = []
      panelState = { ...DEFAULT_PANEL_STATE }
      publishPanelState()
    })
    panel.loadURL(chatURL)
    // First open must be visible even if the hidden renderer has not painted yet.
    panel.show()
    panel.focus()
  }

  const checkSender = (event: IpcMainInvokeEvent | IpcMainEvent): void => {
    if (!frameMatches(event, mainWindow, rendererURL) && !frameMatches(event, chatPanel, chatURL)) {
      throw new Error('Unauthorized pet operation')
    }
  }

  const ping = (event: IpcMainEvent): void => {
    checkSender(event)
    console.log('pong')
  }
  ipcMain.on('ping', ping)

  ipcMain.handle('chat:open-panel', (event) => {
    checkSender(event)
    openChatPanel()
  })
  ipcMain.handle('chat:close-panel', (event) => {
    checkPanelSender(event)
    chatPanel?.close()
  })
  ipcMain.handle('chat:begin-drag', (event) => {
    checkPanelSender(event)
    if (chatPanel?.isMaximized() || chatPanel?.isFullScreen()) return
    chatDrag?.start()
  })
  ipcMain.handle('chat:end-drag', (event) => {
    checkPanelSender(event)
    chatDrag?.stop()
  })
  ipcMain.handle('chat:window-control', (event, action: unknown) => {
    checkPanelSender(event)
    if (
      !['status', 'minimize', 'maximize', 'fullscreen', 'exit-fullscreen'].includes(
        action as string
      )
    )
      throw new Error('Invalid chat window action')
    const panel = chatPanel!
    if (action !== 'status') chatDrag?.stop()
    if (action === 'minimize') panel.minimize()
    if (action === 'maximize') {
      if (panel.isFullScreen()) panel.setFullScreen(false)
      else if (panel.isMaximized()) panel.unmaximize()
      else panel.maximize()
    }
    if (action === 'fullscreen') panel.setFullScreen(!panel.isFullScreen())
    if (action === 'exit-fullscreen') panel.setFullScreen(false)
    return { maximized: panel.isMaximized(), fullscreen: panel.isFullScreen() }
  })
  const toggleVoiceInput = (): void => {
    if (panelState.voice === 'busy') {
      cancelVoice()
      return
    }
    setVoiceMode(true)
    openChatPanel()
    sendPanelMessage('toggle-voice')
  }
  ipcMain.handle('chat:toggle-voice', (event) => {
    checkSender(event)
    toggleVoiceInput()
  })
  ipcMain.handle('chat:panel-ready', (event) => {
    checkPanelSender(event)
    panelReady = true
    const pending = pendingPanelMessages
    pendingPanelMessages = []
    pending.forEach(sendPanelMessage)
  })
  ipcMain.handle('chat:panel-status', (event) => {
    checkSender(event)
    return { ...panelState }
  })
  ipcMain.handle('chat:panel-state', (event, value: unknown) => {
    checkPanelSender(event)
    panelState = validatePanelState(value)
    publishPanelState()
  })

  const chat = createChatService({ onMemoryChanged: () => publishMemories() })
  const publishMemories = (): void => {
    if (chatPanel && !chatPanel.isDestroyed()) chatPanel.webContents.send('memory:changed')
  }
  ipcMain.handle('memory:status', (event) => {
    checkPanelSender(event)
    return chat.memoryStatus()
  })
  ipcMain.handle('memory:save', (event, value: unknown) => {
    checkPanelSender(event)
    const result = chat.saveMemory(value)
    if (result.ok) publishMemories()
    return result
  })
  ipcMain.handle('memory:enable', (event, value: unknown) => {
    checkPanelSender(event)
    const result = chat.enableMemory(value)
    if (result.ok) publishMemories()
    return result
  })
  ipcMain.handle('memory:delete', (event, id: unknown) => {
    checkPanelSender(event)
    const result = chat.deleteMemory(id)
    if (result.ok) publishMemories()
    return result
  })
  ipcMain.handle('memory:clear', (event) => {
    checkPanelSender(event)
    const result = chat.clearMemories()
    if (result.ok) publishMemories()
    return result
  })
  ipcMain.handle('memory:propose', async (event) => {
    checkPanelSender(event)
    return chat.proposeMemories()
  })
  const publishConversations = (): void => {
    if (chatPanel && !chatPanel.isDestroyed())
      chatPanel.webContents.send('chat:conversations-changed')
  }
  ipcMain.handle('chat:conversations', (event) => {
    checkPanelSender(event)
    return chat.conversations()
  })
  ipcMain.handle('chat:history-page', (event, sessionId: unknown, beforeSequence: unknown) => {
    checkPanelSender(event)
    return chat.historyPage(sessionId, beforeSequence)
  })
  ipcMain.handle('chat:context-status', (event, text: unknown) => {
    checkPanelSender(event)
    return chat.contextStatus(text)
  })
  ipcMain.handle('chat:rebuild-context', (event) => {
    checkPanelSender(event)
    return chat.rebuildContext()
  })
  ipcMain.handle('chat:create-conversation', (event) => {
    checkPanelSender(event)
    const result = chat.createConversation()
    if (result.ok) publishConversations()
    return result
  })
  ipcMain.handle('chat:select-conversation', (event, id: unknown) => {
    checkPanelSender(event)
    const result = chat.selectConversation(id)
    if (result.ok) publishConversations()
    return result
  })
  ipcMain.handle('chat:delete-conversation', (event, id: unknown) => {
    checkPanelSender(event)
    const result = chat.deleteConversation(id)
    if (result.ok) publishConversations()
    return result
  })
  const localSpeech = createLocalSpeechService()
  const cancelLocal = (): void => localSpeech.cancel()
  app.on('before-quit', cancelLocal)
  ipcMain.handle('speech:local-transcribe', (event, clip: unknown) => {
    checkPanelSender(event)
    if (!voiceEnabled)
      return { ok: false, error: { code: 'CANCELLED', message: '语音模式已关闭。' } }
    return localSpeech.transcribe(clip)
  })
  ipcMain.handle('speech:local-cancel', (event) => {
    checkPanelSender(event)
    localSpeech.cancel()
  })
  let voiceEnabled = false
  const cancelVoice = (): void => {
    voiceEnabled = false
    pendingPanelMessages = []
    localSpeech.cancel()
    sendPanelMessage('cancel-voice')
    publishShortcuts()
  }
  powerMonitor.on('suspend', cancelVoice)
  powerMonitor.on('lock-screen', cancelVoice)
  const cancelBeforeReload = (): void => {
    cancelVoice()
  }
  mainWindow.webContents.on('did-start-loading', cancelBeforeReload)
  ipcMain.handle('chat:status', (event) => {
    checkSender(event)
    return chat.status()
  })
  ipcMain.handle('chat:configure', (event, value: unknown) => {
    checkSender(event)
    return chat.configure(value)
  })
  ipcMain.handle('chat:save-key', (event, value: unknown) => {
    checkSender(event)
    return chat.credential(value)
  })
  ipcMain.handle('chat:remove-key', (event) => {
    checkSender(event)
    return chat.removeCredential()
  })
  ipcMain.handle('chat:clear', (event) => {
    checkPanelSender(event)
    const result = chat.clear()
    if (result.ok) publishConversations()
    return result
  })
  ipcMain.handle('chat:send', async (event, text: unknown, searchQuery: unknown) => {
    checkPanelSender(event)
    const result = await chat.send(text, searchQuery)
    publishConversations()
    publishMemories()
    return result
  })
  ipcMain.handle(
    'chat:open-source',
    async (event, sessionId: unknown, messageId: unknown, sourceId: unknown) => {
      checkPanelSender(event)
      const target = chat.source(sessionId, messageId, sourceId)
      if (!target.ok) return target
      try {
        await shell.openExternal(target.value)
        return { ok: true, value: undefined }
      } catch {
        return {
          ok: false,
          error: { code: 'SEARCH', message: '无法打开来源网页，请检查系统默认浏览器后重试。' }
        }
      }
    }
  )

  // Small synchronous writes serialize preference updates; the pet stays on top.
  const updateSettings = (patch: unknown): typeof settings => {
    const next = { ...settings, ...validateSettingsPatch(patch), alwaysOnTop: true }
    saveSettings(next)
    mainWindow.setAlwaysOnTop(next.alwaysOnTop)
    if (next.size !== settings.size) {
      petDrag.stop()
      const dimensions = getPetWindowSize(next.size)
      // Windows fixes both constraints when resizable=false. Move them together.
      mainWindow.setMinimumSize(...dimensions)
      mainWindow.setMaximumSize(...dimensions)
      mainWindow.setSize(...dimensions)
    }
    settings = next
    for (const window of [mainWindow, chatPanel]) {
      if (window && !window.isDestroyed())
        window.webContents.send('pet:settings-changed', { ...settings })
    }
    return { ...settings }
  }
  ipcMain.handle('pet:get-settings', (event) => {
    checkSender(event)
    return { ...settings }
  })
  ipcMain.handle('pet:update-settings', (event, patch: unknown) => {
    checkSender(event)
    return updateSettings(patch)
  })

  ipcMain.handle('pet:get-always-on-top', (event) => {
    checkSender(event)
    return mainWindow.isAlwaysOnTop()
  })
  ipcMain.handle('pet:set-always-on-top', (event, enabled: unknown) => {
    checkSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Expected a boolean')
    return updateSettings({ alwaysOnTop: enabled }).alwaysOnTop
  })
  ipcMain.handle('pet:hide', (event) => {
    checkSender(event)
    mainWindow.hide()
  })
  ipcMain.handle('pet:quit', (event) => {
    checkSender(event)
    app.quit()
  })

  // Hiding must remain reversible without creating a second window.
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }))
  tray.setToolTip('DeepSeekPet · 双击显示桌宠')
  const bindings = new ShortcutBindings(
    loadShortcuts(),
    globalShortcut,
    {
      petToggle: () => {
        if (mainWindow.isDestroyed()) return
        if (mainWindow.isVisible()) mainWindow.hide()
        else showPet()
      },
      voiceToggle: toggleVoiceInput
    },
    saveShortcuts
  )
  const shortcutStatus = (): ShortcutStatus => ({
    ...bindings.getStatus(),
    voiceEnabled
  })
  const updateTray = (): void => {
    const status = shortcutStatus()
    tray?.setToolTip(
      `DeepSeekPet · ${status.registered.petToggle ? status.config.petToggle : '显隐快捷键注册失败'}`
    )
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示桌宠', click: showPet },
        { label: '隐藏桌宠', click: () => mainWindow.hide() },
        {
          label: status.registered.petToggle
            ? `${status.config.petToggle} 已启用`
            : '快捷键注册失败 · 点击重试',
          enabled: !status.registered.petToggle || !status.registered.voiceToggle,
          click: () => {
            bindings.configure(bindings.getStatus().config, false)
            publishShortcuts()
          }
        },
        {
          label: '开始 / 停止语音输入',
          click: toggleVoiceInput
        },
        { label: '取消录音', click: cancelVoice },
        { type: 'separator' },
        { label: '退出 DeepSeekPet', click: () => app.quit() }
      ])
    )
  }
  const publishShortcuts = (): void => {
    const status = shortcutStatus()
    for (const window of [mainWindow, chatPanel]) {
      if (window && !window.isDestroyed()) window.webContents.send('pet:shortcuts-changed', status)
    }
    updateTray()
  }
  const setVoiceMode = (enabled: boolean): ShortcutStatus => {
    if (!enabled) cancelVoice()
    else {
      voiceEnabled = true
      publishShortcuts()
    }
    return shortcutStatus()
  }
  ipcMain.handle('pet:shortcuts-status', (event) => {
    checkSender(event)
    return shortcutStatus()
  })
  ipcMain.handle('pet:shortcuts-configure', (event, config: unknown) => {
    checkPanelSender(event)
    bindings.configure(config)
    publishShortcuts()
    return shortcutStatus()
  })
  ipcMain.handle('speech:voice-mode', (event, enabled: unknown) => {
    checkSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid voice mode')
    return setVoiceMode(enabled)
  })
  tray.on('double-click', showPet)
  bindings.configure(bindings.getStatus().config, false)
  updateTray()
  mainWindow.on('closed', () => {
    localSpeech.cancel()
    app.removeListener('before-quit', cancelLocal)
    chat.dispose()
    petDrag.stop()
    clearInterval(hoverTimer)
    permissions.setPermissionCheckHandler(null)
    permissions.setPermissionRequestHandler(null)
    chatPanel?.destroy()
    bindings.dispose()
    petWindow = null
    powerMonitor.removeListener('suspend', cancelVoice)
    powerMonitor.removeListener('lock-screen', cancelVoice)
    ipcMain.removeListener('ping', ping)
    for (const channel of [
      'pet:begin-drag',
      'pet:interact',
      'pet:end-drag',
      'chat:begin-drag',
      'chat:end-drag',
      'chat:window-control',
      'chat:delete-conversation',
      'memory:status',
      'memory:save',
      'memory:enable',
      'memory:delete',
      'memory:clear',
      'memory:propose',
      'chat:open-panel',
      'chat:close-panel',
      'chat:toggle-voice',
      'chat:panel-ready',
      'chat:panel-status',
      'chat:panel-state',
      'pet:get-always-on-top',
      'pet:get-settings',
      'pet:update-settings',
      'pet:set-always-on-top',
      'pet:hide',
      'pet:quit',
      'chat:status',
      'chat:configure',
      'chat:save-key',
      'chat:remove-key',
      'chat:clear',
      'chat:send',
      'chat:open-source',
      'chat:conversations',
      'chat:history-page',
      'chat:context-status',
      'chat:rebuild-context',
      'chat:create-conversation',
      'chat:select-conversation',
      'speech:local-transcribe',
      'speech:local-cancel',
      'pet:shortcuts-status',
      'pet:shortcuts-configure',
      'speech:voice-mode'
    ]) {
      ipcMain.removeHandler(channel)
    }
    tray?.destroy()
    tray = null
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  debug(`loading renderer ${rendererURL}`)
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
debug(`electron ${process.versions.electron}, packaged=${app.isPackaged}`)
const hasInstanceLock = app.requestSingleInstanceLock()
if (!hasInstanceLock) {
  debug('another instance is already running; quitting this one')
  app.quit()
} else {
  app.on('second-instance', () => {
    debug('second instance requested')
    if (!petWindow || petWindow.isDestroyed()) createWindow()
    else showPet()
  })
  app
    .whenReady()
    .then(() => {
      debug(
        `app ready, userData=${typeof app.getPath === 'function' ? app.getPath('userData') : 'unknown'}`
      )
      // Set app user model id for windows
      electronApp.setAppUserModelId('com.electron')

      // Default open or close DevTools by F12 in development
      // and ignore CommandOrControl + R in production.
      // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
      app.on('browser-window-created', (_, window) => {
        optimizer.watchWindowShortcuts(window)
      })

      createWindow()
      debug('createWindow returned')

      app.on('activate', function () {
        // On macOS it's common to re-create a window in the app when the
        // dock icon is clicked and there are no other windows open.
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((error) => {
      console.error('[deepseek-pet] startup failed', error)
      app.quit()
    })
}

app.on('will-quit', () => globalShortcut.unregisterAll())

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
