import { SpeechError, checkAbort } from '../../../shared/speech'
import type {
  SpeechProvider,
  SpeechOptions,
  SpeechRecording,
  AudioClip
} from '../../../shared/speech'

export class LocalSpeechProvider implements SpeechProvider {
  readonly id = 'faster-whisper-local'
  async transcribe(clip: SpeechRecording, { signal }: SpeechOptions): Promise<string> {
    checkAbort(signal)
    const cancel = (): void => {
      void window.api.cancelLocalSpeech().catch(() => {})
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const result = await window.api.transcribeLocalSpeech(clip)
      checkAbort(signal)
      if (!result.ok) throw new SpeechError(result.error.code, result.error.message)
      return result.value
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  synthesize(): Promise<AudioClip> {
    return Promise.reject(new SpeechError('UNAVAILABLE', '本地语音输入不提供朗读。'))
  }
}
