import type { PttConfig, PttEvent, PttStatus } from '../../shared/push-to-talk'
import { pttAccelerator, validatePtt } from '../../shared/push-to-talk'

export interface KeyboardEvent {
  keycode: number
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}
export interface KeyboardHook {
  on(event: 'keydown' | 'keyup', listener: (event: KeyboardEvent) => void): unknown
  removeListener(event: 'keydown' | 'keyup', listener: (event: KeyboardEvent) => void): unknown
  start(): void
  stop(): void
}
interface Shortcuts {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
}
const codes = { F6: 64, F7: 65, F8: 66, F9: 67, F10: 68, F11: 87 }
const modifiers = [29, 3613, 56, 3640, 42, 54, 3675, 3676]

// Observe only the selected combination. Never store, log or send arbitrary keystrokes.
export class PushToTalk {
  private hook: KeyboardHook | null = null
  private running = false
  private listening = true
  private held = false
  private primaryDown = false
  private id = 0
  private accelerator = ''
  private status: PttStatus
  constructor(
    config: PttConfig,
    private shortcuts: Shortcuts,
    private loadHook: () => KeyboardHook,
    private emit: (event: PttEvent) => void,
    private save: (config: PttConfig) => void,
    private supported = process.platform === 'win32'
  ) {
    this.status = { config, registered: false, error: '' }
  }
  getStatus(): PttStatus {
    return { ...this.status, config: { ...this.status.config } }
  }
  configure(value: unknown, persist = true): PttStatus {
    let config: PttConfig
    try {
      config = validatePtt(value)
    } catch {
      return { ...this.getStatus(), error: '快捷键配置无效，请选择修饰键和 F6–F11。' }
    }
    const previous = this.status.config
    this.dispose()
    try {
      this.activate(config)
      if (persist) this.save(config)
      this.status = { config, registered: config.enabled, error: '' }
    } catch (error) {
      this.dispose()
      // Restore the working binding if registration or saving fails.
      let restored = false
      try {
        this.activate(previous)
        restored = previous.enabled
      } catch {
        this.dispose()
      }
      this.status = {
        config: previous,
        registered: restored,
        error: error instanceof Error ? error.message : '全局快捷键初始化失败。'
      }
    }
    return this.getStatus()
  }
  private activate(config: PttConfig): void {
    this.status.config = config
    if (!config.enabled) return
    if (!this.supported) throw new Error('全局按住说话目前仅支持 Windows。')
    this.accelerator = pttAccelerator(config)
    if (!this.shortcuts.register(this.accelerator, () => {})) {
      this.accelerator = ''
      throw new Error('快捷键被占用或注册失败，请选择其他组合。')
    }
    if (this.listening) this.startHook()
  }
  private startHook(): void {
    if (this.hook || !this.status.config.enabled) return
    try {
      this.hook = this.loadHook()
      this.hook.on('keydown', this.down)
      this.hook.on('keyup', this.up)
      this.hook.start()
      this.running = true
    } catch {
      this.stopHook()
      throw new Error('全局键盘监听加载失败，请检查原生模块与安装包架构。')
    }
  }
  setListening(enabled: boolean): PttStatus {
    this.listening = enabled
    this.cancel()
    this.stopHook()
    if (enabled && this.status.registered) {
      try {
        this.startHook()
        this.status.error = ''
      } catch (error) {
        this.status.error = error instanceof Error ? error.message : '全局键盘监听加载失败。'
      }
    }
    return this.getStatus()
  }
  private matches(event: KeyboardEvent): boolean {
    const c = this.status.config
    return (
      event.ctrlKey === c.ctrl &&
      event.altKey === c.alt &&
      event.shiftKey === c.shift &&
      !event.metaKey
    )
  }
  private down = (event: KeyboardEvent): void => {
    if (event.keycode === 1 && this.held) {
      this.cancel()
      return
    }
    if (event.keycode !== codes[this.status.config.key]) return
    if (this.primaryDown) return
    this.primaryDown = true
    if (!this.matches(event)) return
    this.held = true
    this.emit({ kind: 'press', id: ++this.id })
  }
  private up = (event: KeyboardEvent): void => {
    if (event.keycode === codes[this.status.config.key]) this.primaryDown = false
    if (
      this.held &&
      (event.keycode === codes[this.status.config.key] ||
        (modifiers.includes(event.keycode) && !this.matches(event)))
    ) {
      this.held = false
      this.emit({ kind: 'release', id: this.id })
    }
  }
  cancel(): void {
    if (this.held) {
      this.held = false
      this.emit({ kind: 'cancel', id: this.id })
    }
  }
  reset(): void {
    this.cancel()
  }
  private stopHook(): void {
    if (this.hook) {
      this.hook.removeListener('keydown', this.down)
      this.hook.removeListener('keyup', this.up)
      try {
        if (this.running) this.hook.stop()
      } catch {
        /* Continue releasing the shortcut. */
      }
      this.hook = null
      this.running = false
    }
    this.primaryDown = false
  }
  dispose(): void {
    this.cancel()
    this.stopHook()
    if (this.accelerator) this.shortcuts.unregister(this.accelerator)
    this.accelerator = ''
    this.primaryDown = false
    this.status.registered = false
  }
}
