import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_PTT, validatePtt } from '../../shared/push-to-talk'
import type { PttConfig } from '../../shared/push-to-talk'

export function loadPtt(): PttConfig {
  try {
    return validatePtt(
      JSON.parse(readFileSync(join(app.getPath('userData'), 'push-to-talk.json'), 'utf8'))
    )
  } catch {
    return { ...DEFAULT_PTT }
  }
}
export function savePtt(config: PttConfig): void {
  const directory = app.getPath('userData')
  mkdirSync(directory, { recursive: true })
  const target = join(directory, 'push-to-talk.json')
  writeFileSync(`${target}.tmp`, JSON.stringify(validatePtt(config)), 'utf8')
  renameSync(`${target}.tmp`, target)
}
