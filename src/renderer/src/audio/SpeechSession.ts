import { SpeechError } from '../../../shared/speech'
import type {
  AudioController,
  SpeechOptions,
  SpeechPhase,
  SpeechProvider,
  SpeechScenario
} from '../../../shared/speech'
import type { PetState } from '../../../shared/pet'

export interface SpeechSnapshot {
  phase: SpeechPhase
  transcript: string
  error: string
  scenario: SpeechScenario
}

// The state machine depends on interfaces only, so real recording/STT/TTS can replace mocks.
export class SpeechSession {
  snapshot: SpeechSnapshot = { phase: 'idle', transcript: '', error: '', scenario: 'normal' }
  private generation = 0
  private operation: AbortController | null = null
  private recordingTimer: ReturnType<typeof setTimeout> | null = null
  private stopAfterStart = false

  constructor(
    private audio: AudioController | null,
    private provider: SpeechProvider,
    private sendChat: (text: string, signal: AbortSignal) => Promise<string | null>,
    private notify: (snapshot: SpeechSnapshot) => void,
    private setPetState: (state: PetState) => void,
    private onTranscript?: (text: string) => void
  ) {}

  get busy(): boolean {
    return !['idle', 'error'].includes(this.snapshot.phase)
  }
  setScenario(scenario: SpeechScenario): void {
    if (!this.busy) {
      this.snapshot = { ...this.snapshot, scenario, error: '' }
      this.notify(this.snapshot)
    }
  }
  private phase(phase: SpeechPhase, pet: PetState): void {
    this.snapshot = { ...this.snapshot, phase }
    this.notify(this.snapshot)
    this.setPetState(pet)
  }
  private begin(): number {
    this.operation = new AbortController()
    this.snapshot = { ...this.snapshot, error: '', transcript: '' }
    return ++this.generation
  }
  private current(id: number): boolean {
    return id === this.generation && !this.operation?.signal.aborted
  }
  private options(): SpeechOptions {
    return { scenario: this.snapshot.scenario, signal: this.operation!.signal }
  }
  private fail(error: unknown, id: number): void {
    if (!this.current(id)) return
    this.audio?.cancelRecording()
    this.audio?.stopPlayback()
    this.snapshot = {
      ...this.snapshot,
      error: error instanceof SpeechError ? error.message : '语音操作失败，请重试。'
    }
    this.phase('error', 'confused')
  }

  async start(): Promise<void> {
    if (this.busy) return
    this.stopAfterStart = false
    const id = this.begin()
    this.phase('starting', 'listening')
    try {
      if (!this.audio)
        throw new SpeechError('UNAVAILABLE', '在线语音识别尚未接入，请先使用文字输入。')
      await this.audio.startRecording(this.options())
      if (!this.current(id)) return
      this.phase('recording', 'listening')
      this.recordingTimer = setTimeout(() => {
        if (this.current(id)) {
          if (this.onTranscript) {
            void this.stopRecording()
            return
          }
          this.cancel()
          this.snapshot = { ...this.snapshot, error: '录音已达 30 秒，已自动取消。' }
          this.notify(this.snapshot)
        }
      }, 30000)
      if (this.stopAfterStart) await this.stopRecording()
    } catch (error) {
      this.fail(error, id)
    }
  }

  async stopRecording(): Promise<void> {
    if (this.snapshot.phase === 'starting') {
      this.stopAfterStart = true
      return
    }
    if (this.snapshot.phase !== 'recording') return
    if (this.recordingTimer) clearTimeout(this.recordingTimer)
    this.recordingTimer = null
    const id = this.generation
    this.phase('transcribing', 'thinking')
    try {
      const clip = await this.audio!.stopRecording()
      if (!this.current(id)) return
      if (clip.bytes.length <= 44)
        throw new SpeechError('EMPTY_RECORDING', '录音为空，请重新开始。')
      const text = (await this.provider.transcribe(clip, this.options())).trim()
      if (!this.current(id)) return
      if (!text) throw new SpeechError('EMPTY_RECORDING', '未识别到文字，请重新录音。')
      this.snapshot = { ...this.snapshot, transcript: text }
      if (this.onTranscript) {
        this.onTranscript(text)
        this.operation = null
        this.phase('idle', 'idle')
        return
      }
      this.phase('chatting', 'thinking')
      const reply = await this.sendChat(text, this.operation!.signal)
      if (!this.current(id)) return
      if (!reply) throw new SpeechError('CHAT', '演示聊天失败，请查看聊天错误后重试。')
      await this.playReply(reply, id)
    } catch (error) {
      this.fail(error, id)
    }
  }

  private async playReply(text: string, id: number): Promise<void> {
    this.phase('synthesizing', 'thinking')
    const clip = await this.provider.synthesize(text, this.options())
    if (!this.current(id)) return
    if (this.snapshot.scenario === 'playback-error')
      throw new SpeechError('PLAYBACK', '模拟：播放设备不可用，请检查扬声器。')
    await this.audio!.play(clip, this.operation!.signal, () => {
      if (this.current(id)) this.phase('playing', 'speaking')
    })
    if (this.current(id)) {
      this.operation = null
      this.phase('idle', 'idle')
    }
  }
  async speak(text: string): Promise<void> {
    if (this.onTranscript || !this.audio || this.busy || !text.trim()) return
    const id = this.begin()
    try {
      await this.playReply(text, id)
    } catch (error) {
      this.fail(error, id)
    }
  }
  cancel(): void {
    if (!this.busy) return
    ++this.generation
    this.operation?.abort()
    this.operation = null
    if (this.recordingTimer) clearTimeout(this.recordingTimer)
    this.recordingTimer = null
    this.stopAfterStart = false
    this.audio?.cancelRecording()
    this.audio?.stopPlayback()
    this.snapshot = { ...this.snapshot, error: '' }
    this.phase('idle', 'idle')
  }
}
