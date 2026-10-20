/* eslint @typescript-eslint/no-require-imports: "off" -- Opt-in real model test; synthetic audio only. */
const { spawnSync } = require('node:child_process')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
if (process.platform !== 'win32') {
  console.error('This fixture requires Windows SAPI Chinese voice.')
  process.exit(1)
}
const fixture = join(mkdtempSync(join(tmpdir(), 'deepseek-speech-fixture-')), 'voice.wav')
const env = { ...process.env, DEEPSEEK_PET_TEST_WAV: fixture }
delete env.ELECTRON_RUN_AS_NODE
const generated = spawnSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice('Microsoft Huihui Desktop'); $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile($env:DEEPSEEK_PET_TEST_WAV, $f); $s.Speak('你好小鲸，今天我们一起学习中文语音识别。'); $s.Dispose()"
  ],
  { env, windowsHide: true, stdio: 'inherit', timeout: 15000 }
)
if (generated.error || generated.status !== 0) {
  console.error('Unable to generate synthetic Chinese fixture.')
  process.exit(1)
}
const result = spawnSync(
  require('electron'),
  [join(__dirname, 'local-speech-smoke.cjs'), fixture],
  { env, windowsHide: true, stdio: 'inherit', timeout: 115000 }
)
if (result.error) console.error(result.error.message)
process.exit(result.status ?? 1)
