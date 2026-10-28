/* eslint @typescript-eslint/no-require-imports: "off" -- Small CLI wrapper. */
/* eslint @typescript-eslint/explicit-function-return-type: "off" -- JavaScript wrapper. */
const { spawn } = require('node:child_process')
const { join } = require('node:path')

// Some terminals/IDE extensions export this for `electron` CLI tooling. It makes
// Electron run as Node, so `app` is undefined and the main process cannot start.
const env = { ...process.env }
if (env.ELECTRON_RUN_AS_NODE) {
  console.warn('[electron-vite] Ignoring ELECTRON_RUN_AS_NODE for the Electron app.')
  delete env.ELECTRON_RUN_AS_NODE
}

const command = process.argv[2] || 'dev'
if (!['dev', 'preview'].includes(command)) {
  console.error(`Unsupported electron-vite command: ${command}`)
  process.exit(1)
}

const cli = join(__dirname, '..', 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const child = spawn(process.execPath, [cli, command, ...process.argv.slice(3)], {
  env,
  stdio: 'inherit',
  windowsHide: false
})
child.on('error', (error) => {
  console.error(error.message)
  process.exit(1)
})
child.on('exit', (code, signal) => {
  console.log(`[electron-vite] exited (code=${code}, signal=${signal ?? 'none'})`)
  process.exit(code ?? 1)
})
