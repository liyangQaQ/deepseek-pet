/* eslint @typescript-eslint/no-require-imports: "off" -- Isolated Electron launcher. */
const { spawnSync } = require('node:child_process')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const env = {
  ...process.env,
  DEEPSEEK_PET_MEMORY_PROFILE: mkdtempSync(join(tmpdir(), 'deepseek-auto-memory-'))
}
delete env.ELECTRON_RUN_AS_NODE
for (const args of [[], ['--restore']]) {
  const result = spawnSync(
    require('electron'),
    [
      join(
        __dirname,
        process.argv.includes('--semantic')
          ? 'semantic-smoke.cjs'
          : process.argv.includes('--context')
            ? 'context-smoke.cjs'
            : 'memory-smoke.cjs'
      ),
      ...args
    ],
    {
      env,
      stdio: 'inherit',
      windowsHide: true,
      timeout: 30000
    }
  )
  if (result.error || result.status !== 0) {
    if (result.error) console.error(result.error.message)
    process.exit(result.status ?? 1)
  }
}
