import type { PttEvent } from '../../../shared/push-to-talk'
import type { SpeechSession } from './SpeechSession'

// Latch ownership before awaiting capture. A quick release is queued, not lost.
export class HoldToTalk {
  private active: { id: number; released: boolean } | null = null
  constructor(
    private session: Pick<
      SpeechSession,
      'snapshot' | 'busy' | 'start' | 'stopRecording' | 'cancel'
    >,
    private blocked: () => boolean
  ) {}
  async handle(event: PttEvent): Promise<void> {
    if (event.kind === 'press') {
      if (this.active || this.session.busy || this.blocked()) return
      const hold = { id: event.id, released: false }
      this.active = hold
      await this.session.start()
      if (this.active !== hold) return
      if (hold.released) {
        this.active = null
        await this.session.stopRecording()
      }
    } else if (this.active?.id === event.id) {
      if (event.kind === 'cancel') {
        this.cancel()
        return
      }
      if (this.active.released) return
      this.active.released = true
      if (this.session.snapshot.phase !== 'starting') {
        this.active = null
        await this.session.stopRecording()
      }
    }
  }
  cancel(): void {
    if (!this.active) return
    this.active = null
    this.session.cancel()
  }
}
