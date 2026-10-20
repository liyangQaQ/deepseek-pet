/* eslint @typescript-eslint/explicit-function-return-type: "off", @typescript-eslint/no-require-imports: "off" -- Explicit, opt-in local speech setup. */
const { spawnSync } = require('node:child_process')
const { join } = require('node:path')
const { mkdirSync, existsSync } = require('node:fs')
const root =
  process.env.DEEPSEEK_PET_SPEECH_ROOT ||
  join(
    process.env.APPDATA || join(require('node:os').homedir(), '.config'),
    'deepseek-pet',
    'speech-runtime'
  )
mkdirSync(root, { recursive: true })
const python = join(
  root,
  'venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
)
const run = (exe, args) => {
  const result = spawnSync(exe, args, { stdio: 'inherit', windowsHide: true, shell: false })
  if (result.error || result.status !== 0) {
    console.error('Local speech setup failed; no online fallback is enabled.')
    process.exit(result.status || 1)
  }
}
if (!existsSync(python)) run('python', ['-m', 'venv', join(root, 'venv')])
run(python, [
  '-m',
  'pip',
  'install',
  '--only-binary=:all:',
  'faster-whisper==1.2.1',
  'huggingface-hub<1',
  // PyAV 19 removed metadata_errors, still used by faster-whisper 1.2.1.
  'av==16.1.0'
])
// Download only during this explicit setup, never during transcription.
run(python, [
  '-c',
  "import sys; from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-base', local_dir=sys.argv[1], allow_patterns=['model.bin','config.json','tokenizer.json','vocabulary.*'])",
  join(root, 'model')
])
console.log('Local CPU/int8 Chinese speech ready. Restart the pet after setup.')
