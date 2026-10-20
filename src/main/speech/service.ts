import { SpeechError, isSpeechScenario } from '../../shared/speech'
import type {
  AudioClip,
  SpeechProvider,
  SpeechRecording,
  SpeechResult,
  SpeechScenario
} from '../../shared/speech'
import { MockSpeechProvider } from './MockSpeechProvider'

function scenario(value: unknown): SpeechScenario {
  if (!isSpeechScenario(value)) throw new SpeechError('INVALID_INPUT', '未知的语音测试场景。')
  return value
}
function recording(value: unknown): SpeechRecording {
  const clip = value as Partial<SpeechRecording> | null
  if (
    !clip ||
    clip.source !== 'mock' ||
    clip.mimeType !== 'audio/wav' ||
    !(clip.bytes instanceof Uint8Array) ||
    clip.bytes.length > 2000000 ||
    typeof clip.durationMs !== 'number' ||
    !Number.isFinite(clip.durationMs) ||
    clip.durationMs > 60000 ||
    clip.durationMs < 0
  ) {
    throw new SpeechError('INVALID_INPUT', '录音格式不正确，本阶段仅接受模拟音频。')
  }
  if (clip.bytes.length <= 44 || clip.durationMs === 0)
    throw new SpeechError('EMPTY_RECORDING', '录音为空，请重新开始。')
  return clip as SpeechRecording
}

export function createSpeechService(provider: SpeechProvider = new MockSpeechProvider()): {
  transcribe: (clip: unknown, mode: unknown) => Promise<SpeechResult<string>>
  synthesize: (text: unknown, mode: unknown) => Promise<SpeechResult<AudioClip>>
  cancel: () => void
} {
  let active: AbortController | null = null
  const request = async <T>(
    operation: (signal: AbortSignal) => Promise<T>
  ): Promise<SpeechResult<T>> => {
    if (active)
      return { ok: false, error: { code: 'BUSY', message: '语音服务正在处理，请稍后重试。' } }
    const controller = new AbortController()
    active = controller
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 15000)
    try {
      return { ok: true, value: await operation(controller.signal) }
    } catch (error) {
      return {
        ok: false,
        error: timedOut
          ? { code: 'TIMEOUT', message: '语音服务超时，请重试。' }
          : error instanceof SpeechError
            ? { code: error.code, message: error.message }
            : { code: 'NETWORK', message: '语音服务暂时不可用，请重试。' }
      }
    } finally {
      clearTimeout(timeout)
      if (active === controller) active = null
    }
  }
  return {
    transcribe: (clip, mode) =>
      request(async (signal) => {
        const result = (
          await provider.transcribe(recording(clip), { scenario: scenario(mode), signal })
        ).trim()
        if (!result) throw new SpeechError('EMPTY_RECORDING', '未识别到文字，请重新录音。')
        if (result.length > 2000)
          throw new SpeechError('INVALID_INPUT', '识别文字过长，请缩短录音。')
        return result
      }),
    synthesize: (text, mode) =>
      request((signal) => {
        if (typeof text !== 'string' || !text.trim() || text.length > 8000)
          throw new SpeechError('INVALID_INPUT', '朗读文字不能为空或过长。')
        return provider.synthesize(text, { scenario: scenario(mode), signal })
      }),
    cancel: () => {
      active?.abort()
    }
  }
}
