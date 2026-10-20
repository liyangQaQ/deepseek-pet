import { SpeechError, speechDelay } from '../../shared/speech'
import type { AudioClip, SpeechOptions, SpeechProvider, SpeechRecording } from '../../shared/speech'
import { createMockAudio } from '../../shared/mock-audio'

export class MockSpeechProvider implements SpeechProvider {
  readonly id = 'mock'
  async transcribe(_recording: SpeechRecording, options: SpeechOptions): Promise<string> {
    await speechDelay(350, options.signal)
    if (options.scenario === 'stt-network')
      throw new SpeechError('NETWORK', '模拟：语音识别网络失败，请重试。')
    return '你好，小鲸，请给我一个今天的小建议。'
  }
  async synthesize(_text: string, options: SpeechOptions): Promise<AudioClip> {
    await speechDelay(350, options.signal)
    if (options.scenario === 'tts-network')
      throw new SpeechError('NETWORK', '模拟：语音合成网络失败，文字回复已保留。')
    return createMockAudio()
  }
}
