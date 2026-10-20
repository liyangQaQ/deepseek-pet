export interface ShortcutConfig {
  petToggle: string
  voiceToggle: string
}
export interface ShortcutStatus {
  config: ShortcutConfig
  registered: Record<keyof ShortcutConfig, boolean>
  error: string
  voiceEnabled: boolean
  voiceError: string
}
export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  petToggle: 'Control+Shift+Space',
  voiceToggle: 'Control+Shift+F9'
}

// Accept a small, canonical subset of Electron accelerators, never arbitrary commands.
export function normalizeShortcut(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64) throw new Error('快捷键格式无效。')
  const parts = value.replace(/\s/g, '').split('+')
  const rawKey = parts.pop()!.toUpperCase()
  const key = rawKey === 'SPACE' ? 'Space' : rawKey
  const aliases: Record<string, string> = {
    ctrl: 'Control',
    control: 'Control',
    alt: 'Alt',
    shift: 'Shift'
  }
  const modifiers = parts.map((part) => aliases[part.toLowerCase()] ?? part)
  if (
    !/^(Space|[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(key) ||
    modifiers.length === 0 ||
    new Set(modifiers).size !== modifiers.length ||
    modifiers.some((part) => !['Control', 'Alt', 'Shift'].includes(part)) ||
    !modifiers.some((part) => part === 'Control' || part === 'Alt')
  )
    throw new Error('请使用 Ctrl 或 Alt，搭配字母、数字、Space 或 F1–F12；可加 Shift。')
  return [...['Control', 'Alt', 'Shift'].filter((part) => modifiers.includes(part)), key].join('+')
}
export function validateShortcuts(value: unknown): ShortcutConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('快捷键配置无效。')
  const v = value as Record<string, unknown>
  if (
    Object.keys(v).length !== 2 ||
    Object.keys(v).some((k) => !['petToggle', 'voiceToggle'].includes(k))
  )
    throw new Error('快捷键配置无效。')
  const config = {
    petToggle: normalizeShortcut(v.petToggle),
    voiceToggle: normalizeShortcut(v.voiceToggle)
  }
  if (config.petToggle === config.voiceToggle)
    throw new Error('显示桌宠与语音模式不能使用相同快捷键。')
  return config
}
