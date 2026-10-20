export const SPEECH_SCENARIOS = [
  'normal',
  'permission-denied',
  'empty',
  'stt-network',
  'tts-network',
  'playback-error'
] as const
export type SpeechScenario = (typeof SPEECH_SCENARIOS)[number]
export type SpeechPhase =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'transcribing'
  | 'chatting'
  | 'synthesizing'
  | 'playing'
  | 'error'
export type SpeechErrorCode =
  | 'UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'EMPTY_RECORDING'
  | 'NETWORK'
  | 'CANCELLED'
  | 'INVALID_INPUT'
  | 'BUSY'
  | 'PLAYBACK'
  | 'CHAT'
  | 'TIMEOUT'
export type SpeechResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: SpeechErrorCode; message: string } }

export interface AudioClip {
  bytes: Uint8Array
  mimeType: 'audio/wav'
  durationMs: number
}
export interface SpeechRecording extends Omit<AudioClip, 'mimeType'> {
  mimeType: 'audio/wav' | 'audio/webm'
  source: 'mock' | 'microphone'
}
export interface SpeechOptions {
  scenario: SpeechScenario
  signal: AbortSignal
}
export interface STT {
  transcribe(recording: SpeechRecording, options: SpeechOptions): Promise<string>
}
export interface TTS {
  synthesize(text: string, options: SpeechOptions): Promise<AudioClip>
}
export interface SpeechProvider extends STT, TTS {
  readonly id: string
}
export interface AudioController {
  startRecording(options: SpeechOptions): Promise<void>
  stopRecording(): Promise<SpeechRecording>
  cancelRecording(): void
  play(clip: AudioClip, signal: AbortSignal, onStarted: () => void): Promise<void>
  stopPlayback(): void
}
export class SpeechError extends Error {
  constructor(
    public readonly code: SpeechErrorCode,
    message: string
  ) {
    super(message)
  }
}
export function isSpeechScenario(value: unknown): value is SpeechScenario {
  return typeof value === 'string' && (SPEECH_SCENARIOS as readonly string[]).includes(value)
}
export function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw new SpeechError('CANCELLED', '操作已取消。')
}
export function speechDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  checkAbort(signal)
  return new Promise((resolve, reject) => {
    const cancel = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      reject(new SpeechError('CANCELLED', '操作已取消。'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, milliseconds)
    signal.addEventListener('abort', cancel, { once: true })
  })
}
