export type SpeechPhase = 'idle' | 'starting' | 'recording' | 'transcribing' | 'error'
export type SpeechErrorCode =
  | 'UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'EMPTY_RECORDING'
  | 'CANCELLED'
  | 'INVALID_INPUT'
  | 'BUSY'
  | 'TIMEOUT'
export type SpeechResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: SpeechErrorCode; message: string } }

export interface SpeechRecording {
  bytes: Uint8Array
  mimeType: 'audio/wav' | 'audio/webm'
  durationMs: number
  source: 'microphone'
}
export interface SpeechOptions {
  signal: AbortSignal
}
export interface SpeechProvider {
  transcribe(recording: SpeechRecording, options: SpeechOptions): Promise<string>
}
export interface AudioController {
  startRecording(options: SpeechOptions): Promise<void>
  stopRecording(): Promise<SpeechRecording>
  cancelRecording(): void
}
export class SpeechError extends Error {
  constructor(
    public readonly code: SpeechErrorCode,
    message: string
  ) {
    super(message)
  }
}
export function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw new SpeechError('CANCELLED', '操作已取消。')
}
