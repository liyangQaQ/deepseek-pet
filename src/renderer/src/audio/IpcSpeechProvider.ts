import { SpeechError, checkAbort } from '../../../shared/speech'
import type {
  AudioClip,
  SpeechOptions,
  SpeechProvider,
  SpeechRecording,
  SpeechResult
} from '../../../shared/speech'

function value<T>(result: SpeechResult<T>, signal: AbortSignal): T {
  checkAbort(signal)
  if (!result.ok) throw new SpeechError(result.error.code, result.error.message)
  return result.value
}

export class IpcSpeechProvider implements SpeechProvider {
  readonly id = 'mock-ipc'
  async transcribe(clip: SpeechRecording, options: SpeechOptions): Promise<string> {
    checkAbort(options.signal)
    return value(await window.api.transcribeSpeech(clip, options.scenario), options.signal)
  }
  async synthesize(text: string, options: SpeechOptions): Promise<AudioClip> {
    checkAbort(options.signal)
    return value(await window.api.synthesizeSpeech(text, options.scenario), options.signal)
  }
}
