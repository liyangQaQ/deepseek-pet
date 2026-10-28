import { SpeechError } from '../../../shared/speech'
import type {
  AudioController,
  SpeechOptions,
  SpeechPhase,
  SpeechProvider
} from '../../../shared/speech'
import type { PetState } from '../../../shared/pet'

export interface SpeechSnapshot {
  phase: SpeechPhase
  transcript: string
  error: string
}

// Input-only state machine: capture locally, transcribe, and hand the draft back to the caller.
export class SpeechSession {
  snapshot: SpeechSnapshot = { phase: 'idle', transcript: '', error: '' }
  private generation = 0
  private operation: AbortController | null = null
  private recordingTimer: ReturnType<typeof setTimeout> | null = null
  private stopAfterStart = false

  constructor(
    private audio: AudioController,
    private provider: SpeechProvider,
    private notify: (snapshot: SpeechSnapshot) => void,
    private setPetState: (state: PetState) => void,
    private onTranscript: (text: string) => void
  ) {}

  get busy(): boolean {
    return !['idle', 'error'].includes(this.snapshot.phase)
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
    return { signal: this.operation!.signal }
  }
  private fail(error: unknown, id: number): void {
    if (!this.current(id)) return
    this.audio.cancelRecording()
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
      await this.audio.startRecording(this.options())
      if (!this.current(id)) return
      this.phase('recording', 'listening')
      this.recordingTimer = setTimeout(() => {
        if (this.current(id)) void this.stopRecording()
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
      const clip = await this.audio.stopRecording()
      if (!this.current(id)) return
      if (clip.bytes.length <= 44)
        throw new SpeechError('EMPTY_RECORDING', '录音为空，请重新开始。')
      const text = (await this.provider.transcribe(clip, this.options())).trim()
      if (!this.current(id)) return
      if (!text) throw new SpeechError('EMPTY_RECORDING', '未识别到文字，请重新录音。')
      this.snapshot = { ...this.snapshot, transcript: text }
      this.onTranscript(text)
      this.operation = null
      this.phase('idle', 'idle')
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
    this.audio.cancelRecording()
    this.snapshot = { ...this.snapshot, error: '' }
    this.phase('idle', 'idle')
  }
}
