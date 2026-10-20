import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite } from './chat-storage'
import { DEFAULT_SHORTCUTS, validateShortcuts } from '../shared/shortcuts'
import type { ShortcutConfig } from '../shared/shortcuts'

export function loadShortcuts(): ShortcutConfig {
  try {
    return validateShortcuts(
      JSON.parse(readFileSync(join(app.getPath('userData'), 'shortcuts.json'), 'utf8'))
    )
  } catch {
    return { ...DEFAULT_SHORTCUTS }
  }
}
export function saveShortcuts(config: ShortcutConfig): void {
  atomicWrite('shortcuts.json', JSON.stringify(validateShortcuts(config)))
}

type Action = keyof ShortcutConfig
export class ShortcutBindings {
  private owned = new Set<string>()
  private config: ShortcutConfig
  private error = ''
  constructor(
    config: ShortcutConfig,
    private shortcuts: {
      register: (key: string, callback: () => void) => boolean
      unregister: (key: string) => void
    },
    private actions: Record<Action, () => void>,
    private save: (config: ShortcutConfig) => void,
    private reserved: () => string | undefined
  ) {
    this.config = config
  }
  getStatus(): {
    config: ShortcutConfig
    registered: Record<Action, boolean>
    error: string
  } {
    return {
      config: { ...this.config },
      registered: {
        petToggle: this.owned.has(this.config.petToggle),
        voiceToggle: this.owned.has(this.config.voiceToggle)
      },
      error: this.error
    }
  }
  private activate(config: ShortcutConfig): void {
    const failures: string[] = []
    for (const action of ['petToggle', 'voiceToggle'] as const) {
      const key = config[action]
      try {
        if (key === this.reserved() || !this.shortcuts.register(key, this.actions[action]))
          throw new Error('conflict')
        this.owned.add(key)
      } catch {
        failures.push(`${key} 被占用或注册失败`)
      }
    }
    if (failures.length) throw new Error(`${failures.join('；')}，请选择其他组合或重试。`)
  }
  configure(value: unknown, persist = true): ReturnType<ShortcutBindings['getStatus']> {
    const previous = this.config
    let config: ShortcutConfig
    try {
      config = validateShortcuts(value)
      if (persist && Object.values(config).includes(this.reserved() ?? ''))
        throw new Error('快捷键与按住说话冲突，请选择其他组合。')
    } catch (error) {
      this.error = error instanceof Error ? error.message : '快捷键配置无效。'
      return this.getStatus()
    }
    this.dispose()
    try {
      this.activate(config)
      if (persist) this.save(config)
      this.config = config
      this.error = ''
    } catch (error) {
      this.error = error instanceof Error ? error.message : '快捷键保存失败。'
      if (persist) {
        this.dispose()
        try {
          this.activate(previous)
        } catch {
          this.error += ' 原快捷键未能全部恢复，请在设置中重试。'
        }
      }
    }
    return this.getStatus()
  }
  dispose(): void {
    this.owned.forEach((key) => this.shortcuts.unregister(key))
    this.owned.clear()
  }
}
