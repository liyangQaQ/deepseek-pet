/* eslint @typescript-eslint/no-require-imports: "off" -- Launch an isolated Electron smoke process. */
/* eslint @typescript-eslint/explicit-function-return-type: "off" -- JavaScript smoke launcher. */
const { spawnSync } = require('node:child_process')
const { join } = require('node:path')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const restart = process.argv.includes('--sessions') || process.argv.includes('--memory')
if (restart) {
  env.DEEPSEEK_PET_TEST_PROFILE = mkdtempSync(join(tmpdir(), 'deepseek-pet-sessions-'))
}
const launch = (restore = false) =>
  spawnSync(
    require('electron'),
    [join(__dirname, 'pet-smoke.cjs'), ...process.argv.slice(2), ...(restore ? ['--restore'] : [])],
    {
      env,
      stdio: 'inherit',
      windowsHide: true,
      timeout: process.argv.includes('--idle')
        ? 180000
        : process.argv.includes('--appearance')
          ? 90000
          : restart
            ? 55000
            : 30000
    }
  )
let result = launch()
if (!result.error && result.status === 0 && restart) result = launch(true)
if (result.error) console.error(result.error.message)
process.exit(result.status ?? 1)
