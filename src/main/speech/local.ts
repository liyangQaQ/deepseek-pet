import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import type { SpeechResult } from '../../shared/speech'

// Only fixed executable/model/worker paths; no renderer paths or shell commands.
export function createLocalSpeechService(): {
  transcribe: (input: unknown) => Promise<SpeechResult<string>>
  cancel: () => void
} {
  let cancelActive: (() => void) | null = null
  return {
    cancel: () => cancelActive?.(),
    transcribe: async (input) => {
      const clip = input as {
        source?: unknown
        mimeType?: unknown
        bytes?: unknown
        durationMs?: unknown
      } | null
      if (
        !clip ||
        Object.keys(clip).some(
          (key) => !['source', 'mimeType', 'bytes', 'durationMs'].includes(key)
        ) ||
        clip.source !== 'microphone' ||
        !['audio/webm', 'audio/wav'].includes(clip.mimeType as string) ||
        !(clip.bytes instanceof Uint8Array) ||
        clip.bytes.length < 45 ||
        clip.bytes.length > 2_000_000 ||
        typeof clip.durationMs !== 'number' ||
        !Number.isFinite(clip.durationMs) ||
        clip.durationMs <= 0 ||
        clip.durationMs > 30_000
      )
        return {
          ok: false,
          error: { code: 'INVALID_INPUT', message: '请提交30秒以内、2MB以内的麦克风录音。' }
        }
      if (cancelActive)
        return { ok: false, error: { code: 'BUSY', message: '本地识别正在处理，请稍后重试。' } }
      const root =
        process.env.DEEPSEEK_PET_SPEECH_ROOT || join(app.getPath('userData'), 'speech-runtime')
      const python = join(
        root,
        'venv',
        process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
      )
      const model = join(root, 'model')
      const worker = app.isPackaged
        ? join(process.resourcesPath, 'speech/worker.py')
        : join(app.getAppPath(), 'resources/speech/worker.py')
      if (!existsSync(python) || !existsSync(join(model, 'model.bin')) || !existsSync(worker))
        return {
          ok: false,
          error: {
            code: 'UNAVAILABLE',
            message: '本地语音环境未就绪，请先运行 npm run speech:setup；也可暂用 Win+H。'
          }
        }
      const bytes = clip.bytes
      const webm = [0x1a, 0x45, 0xdf, 0xa3].every((value, i) => bytes[i] === value)
      const wav =
        Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF' &&
        Buffer.from(bytes.subarray(8, 12)).toString() === 'WAVE'
      if (!(clip.mimeType === 'audio/webm' ? webm : wav))
        return { ok: false, error: { code: 'INVALID_INPUT', message: '录音内容与格式不匹配。' } }
      return new Promise((resolve) => {
        const child = spawn(python, ['-I', worker, model], {
          windowsHide: true,
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONUTF8: '1' }
        })
        let output = '',
          finished = false
        const finish = (result: SpeechResult<string>): void => {
          if (finished) return
          finished = true
          clearTimeout(timer)
          cancelActive = null
          child.kill()
          resolve(result)
        }
        const timer = setTimeout(
          () =>
            finish({
              ok: false,
              error: { code: 'TIMEOUT', message: '本地识别超时，请缩短录音。' }
            }),
          120_000
        )
        cancelActive = () =>
          finish({ ok: false, error: { code: 'CANCELLED', message: '识别已取消。' } })
        child.stdout.on('data', (chunk: Buffer) => {
          output += chunk.toString('utf8')
          if (output.length > 16000)
            finish({ ok: false, error: { code: 'INVALID_INPUT', message: '本地识别结果过长。' } })
        })
        child.stderr.resume() // Never expose or persist audio, text or upstream diagnostics.
        child.on('error', () =>
          finish({
            ok: false,
            error: { code: 'UNAVAILABLE', message: '本地识别进程无法启动，请重新准备语音环境。' }
          })
        )
        child.stdin.on('error', () => {
          /* Process exit is handled below. */
        })
        child.on('close', (code) => {
          if (finished) return
          try {
            const result = JSON.parse(output) as { text?: unknown }
            if (code !== 0 || typeof result.text !== 'string' || result.text.length > 2000)
              throw new Error()
            const text = result.text.trim()
            finish(
              text
                ? { ok: true, value: text }
                : {
                    ok: false,
                    error: {
                      code: 'EMPTY_RECORDING',
                      message: '未识别到语音，请靠近麦克风重新录音。'
                    }
                  }
            )
          } catch {
            finish({
              ok: false,
              error: {
                code: 'UNAVAILABLE',
                message: '本地识别失败，请检查模型与运行环境；没有切换到在线服务。'
              }
            })
          }
        })
        child.stdin.end(bytes)
      })
    }
  }
}
