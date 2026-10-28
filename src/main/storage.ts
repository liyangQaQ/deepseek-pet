import { app } from 'electron'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Replace a userData file atomically so an interrupted write cannot truncate it.
export function atomicWrite(name: string, data: string | Buffer): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const temporary = join(app.getPath('userData'), `${name}.tmp`)
  writeFileSync(temporary, data, { mode: 0o600, flush: true })
  renameSync(temporary, join(app.getPath('userData'), name))
}
