export const PTT_KEYS = ['F6', 'F7', 'F8', 'F9', 'F10', 'F11'] as const
export type PttKey = (typeof PTT_KEYS)[number]
export interface PttConfig {
  enabled: boolean
  key: PttKey
  ctrl: boolean
  alt: boolean
  shift: boolean
}
export interface PttStatus {
  config: PttConfig
  registered: boolean
  error: string
}
export interface PttEvent {
  kind: 'press' | 'release' | 'cancel'
  id: number
}
export const DEFAULT_PTT: PttConfig = {
  enabled: true,
  key: 'F8',
  ctrl: true,
  alt: false,
  shift: true
}
export function validatePtt(value: unknown): PttConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('快捷键配置无效。')
  const v = value as Record<string, unknown>
  if (
    Object.keys(v).length !== 5 ||
    Object.keys(v).some((k) => !['enabled', 'key', 'ctrl', 'alt', 'shift'].includes(k)) ||
    !PTT_KEYS.includes(v.key as PttKey) ||
    ['enabled', 'ctrl', 'alt', 'shift'].some((k) => typeof v[k] !== 'boolean') ||
    !(v.ctrl || v.alt || v.shift)
  )
    throw new Error('请选择至少一个修饰键和 F6–F11。')
  return {
    enabled: v.enabled as boolean,
    key: v.key as PttKey,
    ctrl: v.ctrl as boolean,
    alt: v.alt as boolean,
    shift: v.shift as boolean
  }
}
export function pttAccelerator(config: PttConfig): string {
  return [config.ctrl && 'Control', config.alt && 'Alt', config.shift && 'Shift', config.key]
    .filter(Boolean)
    .join('+')
}
