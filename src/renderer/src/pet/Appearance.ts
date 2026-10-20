export type PetAppearance = 'normal' | 'happy' | 'angry' | 'tired' | 'sleep'
export const TIRED_AFTER_MS = 60000
export const SLEEP_AFTER_MS = 120000
const ANGRY_MS = 4000
const CLICK_WINDOW_MS = 3000
const CLICK_COOLDOWN_MS = 15000

interface Clock {
  now: () => number
  schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  cancel: (timer: ReturnType<typeof setTimeout>) => void
}
const clock: Clock = {
  now: () => performance.now(),
  schedule: (callback, delay) => setTimeout(callback, delay),
  cancel: (timer) => clearTimeout(timer)
}

// Image timing is independent of PetState, speech and personality prompts.
export class Appearance {
  private value: PetAppearance = 'normal'
  private lastInteraction: number
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private reactionTimer: ReturnType<typeof setTimeout> | null = null
  private busy = false
  private hiddenAt: number | null = null
  private angryUntil = 0
  private happyUntil = 0
  private cooldownUntil = 0
  private clicks: number[] = []
  private generation = 0
  private disposed = false

  constructor(
    private idleMs: number,
    private notify: (value: PetAppearance) => void,
    private time: Clock = clock
  ) {
    this.lastInteraction = time.now()
    this.refresh()
  }
  private cancelTimers(): void {
    ++this.generation
    if (this.idleTimer !== null) this.time.cancel(this.idleTimer)
    if (this.reactionTimer !== null) this.time.cancel(this.reactionTimer)
    this.idleTimer = this.reactionTimer = null
  }
  private refresh(): void {
    this.cancelTimers()
    if (this.disposed || this.hiddenAt !== null) return
    const now = this.time.now()
    const value: PetAppearance =
      this.angryUntil > now
        ? 'angry'
        : !this.busy && now - this.lastInteraction >= this.idleMs
          ? 'sleep'
          : !this.busy && now - this.lastInteraction >= TIRED_AFTER_MS
            ? 'tired'
            : this.happyUntil > now
              ? 'happy'
              : 'normal'
    if (value !== this.value) {
      this.value = value
      this.notify(value)
    }
    const generation = this.generation
    const update = (): void => {
      if (generation === this.generation && !this.disposed) this.refresh()
    }
    const tiredAt = this.lastInteraction + TIRED_AFTER_MS
    const sleepAt = this.lastInteraction + this.idleMs
    const idleAt = tiredAt > now ? Math.min(tiredAt, sleepAt) : sleepAt
    if (!this.busy && idleAt > now) this.idleTimer = this.time.schedule(update, idleAt - now)
    const reactionAt = this.angryUntil > now ? this.angryUntil : this.happyUntil
    if (reactionAt > now) this.reactionTimer = this.time.schedule(update, reactionAt - now)
  }
  configure(idleMs: number, busy: boolean): void {
    if (this.disposed) return
    if (this.busy !== busy) this.lastInteraction = this.time.now()
    this.idleMs = idleMs
    this.busy = busy
    this.refresh()
  }
  interact(): void {
    if (this.disposed) return
    this.lastInteraction = this.time.now()
    this.refresh()
  }
  clickBody(): void {
    if (this.disposed || this.hiddenAt !== null) return
    this.interact()
    const now = this.time.now()
    if (now < this.cooldownUntil) {
      this.clicks = []
      return
    }
    this.clicks = this.clicks.filter((at) => now - at <= CLICK_WINDOW_MS)
    this.clicks.push(now)
    if (this.clicks.length < 5) return
    this.clicks = []
    this.angryUntil = now + ANGRY_MS
    this.cooldownUntil = now + CLICK_COOLDOWN_MS
    this.happyUntil = 0
    this.refresh()
  }
  celebrate(): void {
    this.interact()
    if (this.disposed || this.angryUntil > this.time.now()) return
    this.happyUntil = this.time.now() + 3000
    this.refresh()
  }
  setVisible(visible: boolean): void {
    if (this.disposed || visible === (this.hiddenAt === null)) return
    const now = this.time.now()
    this.clicks = []
    if (!visible) this.hiddenAt = now
    else {
      // Pause idle accounting while hidden; angry/cooldown deadlines still expire in real time.
      this.lastInteraction += now - Math.max(this.hiddenAt!, this.lastInteraction)
      this.hiddenAt = null
    }
    this.refresh()
  }
  dispose(): void {
    this.disposed = true
    this.clicks = []
    this.cancelTimers()
  }
}
