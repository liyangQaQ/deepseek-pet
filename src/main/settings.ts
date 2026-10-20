import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_SETTINGS, PET_SIZE_MIN, PET_SIZE_MAX } from '../shared/pet'
import type { PetSettings } from '../shared/pet'

const allowedKeys = ['size', 'alwaysOnTop', 'animationsEnabled', 'idleMinutes']

export function validateSettingsPatch(value: unknown): Partial<PetSettings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid settings')
  }
  const patch = value as Record<string, unknown>
  if (Object.keys(patch).some((key) => !allowedKeys.includes(key))) {
    throw new Error('Unsupported settings field')
  }
  if (
    'size' in patch &&
    (typeof patch.size !== 'number' ||
      !Number.isInteger(patch.size) ||
      patch.size < PET_SIZE_MIN ||
      patch.size > PET_SIZE_MAX)
  ) {
    throw new Error('Invalid pet size')
  }
  for (const key of ['alwaysOnTop', 'animationsEnabled']) {
    if (key in patch && typeof patch[key] !== 'boolean') {
      throw new Error('Expected a boolean setting')
    }
  }
  if (
    'idleMinutes' in patch &&
    (typeof patch.idleMinutes !== 'number' ||
      !Number.isInteger(patch.idleMinutes) ||
      patch.idleMinutes < 1 ||
      patch.idleMinutes > 120)
  ) {
    throw new Error('Expected idle minutes between 1 and 120')
  }
  return patch as Partial<PetSettings>
}

export function loadSettings(): PetSettings {
  try {
    const saved: unknown = JSON.parse(
      readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')
    )
    // Only disk loading accepts legacy labels; IPC and saving remain strict.
    let migrated = saved
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const legacy = { small: 85, medium: 100, large: 120 }
      const size = (saved as Record<string, unknown>).size
      if (typeof size === 'string' && Object.hasOwn(legacy, size)) {
        migrated = { ...saved, size: legacy[size as keyof typeof legacy] }
      }
    }
    return { ...DEFAULT_SETTINGS, ...validateSettingsPatch(migrated), alwaysOnTop: true }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Do not log file contents: a manually edited file might contain secrets.
      console.warn('Unable to load ordinary pet settings; using defaults.')
    }
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: PetSettings): void {
  validateSettingsPatch(settings)
  const directory = app.getPath('userData')
  mkdirSync(directory, { recursive: true })
  const target = join(directory, 'settings.json')
  // Replace atomically so an interrupted write cannot truncate the saved JSON.
  const temporary = join(directory, 'settings.json.tmp')
  writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  })
  renameSync(temporary, target)
}
