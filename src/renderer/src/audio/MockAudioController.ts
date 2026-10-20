import { SpeechError, checkAbort, speechDelay } from '../../../shared/speech'
import type {
  AudioClip,
  AudioController,
  SpeechOptions,
  SpeechRecording
} from '../../../shared/speech'
import { createMockAudio } from '../../../shared/mock-audio'

export class MockAudioController implements AudioController {
  private recording: { start: number; empty: boolean } | null = null
  private stopAudio: (() => void) | null = null

  async startRecording(options: SpeechOptions): Promise<void> {
    checkAbort(options.signal)
    if (options.scenario === 'permission-denied')
      throw new SpeechError(
        'PERMISSION_DENIED',
        '模拟：麦克风权限被拒绝。真实接入时请检查 Windows 麦克风隐私设置。'
      )
    await speechDelay(50, options.signal)
    this.recording = { start: Date.now(), empty: options.scenario === 'empty' }
  }
  async stopRecording(): Promise<SpeechRecording> {
    const current = this.recording
    this.recording = null
    if (!current) throw new SpeechError('EMPTY_RECORDING', '没有正在进行的录音。')
    if (current.empty)
      return { source: 'mock', bytes: new Uint8Array(), mimeType: 'audio/wav', durationMs: 0 }
    return {
      ...createMockAudio(Math.min(60000, Math.max(1, Date.now() - current.start)), 0),
      source: 'mock'
    }
  }
  cancelRecording(): void {
    this.recording = null
  }
  stopPlayback(): void {
    this.stopAudio?.()
  }
  play(clip: AudioClip, signal: AbortSignal, onStarted: () => void): Promise<void> {
    checkAbort(signal)
    this.stopPlayback()
    const bytes = new Uint8Array(clip.bytes)
    const url = URL.createObjectURL(new Blob([bytes.buffer], { type: clip.mimeType }))
    const audio = new Audio(url)
    audio.volume = 0.25
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (error?: SpeechError): void => {
        if (settled) return
        settled = true
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
        URL.revokeObjectURL(url)
        signal.removeEventListener('abort', cancel)
        audio.onended = null
        audio.onerror = null
        this.stopAudio = null
        if (error) reject(error)
        else resolve()
      }
      const cancel = (): void => finish(new SpeechError('CANCELLED', '播放已停止。'))
      this.stopAudio = cancel
      signal.addEventListener('abort', cancel, { once: true })
      audio.onended = () => finish()
      audio.onerror = () => finish(new SpeechError('PLAYBACK', '音频播放失败，请检查输出设备。'))
      audio
        .play()
        .then(() => {
          if (!settled) onStarted()
        })
        .catch(() => finish(new SpeechError('PLAYBACK', '播放被阻止，请点击重试并检查输出设备。')))
    })
  }
}
