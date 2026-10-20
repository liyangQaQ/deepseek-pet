import { checkAbort, SpeechError } from '../../../shared/speech'
import type { AudioController, SpeechOptions, SpeechRecording } from '../../../shared/speech'

// Browser owns device permission/capture; main process only receives bounded audio.
export class MicrophoneAudioController implements AudioController {
  private generation = 0
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private started = 0
  private removeAbort: (() => void) | null = null
  private settle: ((recording: SpeechRecording | null) => void) | null = null
  async startRecording({ signal }: SpeechOptions): Promise<void> {
    checkAbort(signal)
    this.cancelRecording()
    const generation = this.generation
    if (
      !navigator.mediaDevices?.getUserMedia ||
      !MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    )
      throw new SpeechError('UNAVAILABLE', '当前环境不支持本地录音。')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        video: false
      })
    } catch (error) {
      throw new SpeechError(
        'PERMISSION_DENIED',
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? '麦克风权限被拒绝，请检查 Windows 麦克风隐私设置。'
          : '无法打开麦克风，请检查设备是否可用或被占用。'
      )
    }
    if (signal.aborted || generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop())
      throw new SpeechError('CANCELLED', '录音已取消。')
    }
    this.stream = stream
    this.chunks = []
    try {
      const recorder = new MediaRecorder(stream, {
        mimeType: 'audio/webm;codecs=opus',
        audioBitsPerSecond: 32000
      })
      this.recorder = recorder
      const abort = (): void => this.cancelRecording()
      signal.addEventListener('abort', abort, { once: true })
      this.removeAbort = () => signal.removeEventListener('abort', abort)
      recorder.ondataavailable = (event) => {
        if (this.recorder === recorder && event.data.size) this.chunks.push(event.data)
      }
      recorder.onstop = () => {
        if (this.recorder !== recorder) return
        const chunks = this.chunks,
          durationMs = Math.min(30000, Math.max(1, Date.now() - this.started)),
          resolve = this.settle
        this.release()
        if (resolve) {
          const buffer = new Blob(chunks, { type: 'audio/webm' }).arrayBuffer()
          void buffer.then((bytes) =>
            resolve({
              source: 'microphone',
              mimeType: 'audio/webm',
              bytes: new Uint8Array(bytes),
              durationMs
            })
          )
        }
      }
      recorder.onerror = () => {
        const settle = this.settle
        this.cancelRecording()
        settle?.(null)
      }
      recorder.start(250)
      this.started = Date.now()
    } catch {
      this.cancelRecording()
      throw new SpeechError('UNAVAILABLE', '录音启动失败，请重试。')
    }
  }
  private release(): void {
    this.removeAbort?.()
    this.removeAbort = null
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.recorder = null
    this.chunks = []
    this.settle = null
  }
  async stopRecording(): Promise<SpeechRecording> {
    const recorder = this.recorder
    if (!recorder || recorder.state === 'inactive')
      throw new SpeechError('EMPTY_RECORDING', '没有正在进行的录音。')
    const clip = await new Promise<SpeechRecording | null>((resolve) => {
      this.settle = resolve
      recorder.stop()
    })
    if (!clip) throw new SpeechError('CANCELLED', '录音已取消。')
    return clip
  }
  cancelRecording(): void {
    ++this.generation
    const recorder = this.recorder,
      settle = this.settle
    this.release()
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null
      recorder.stop()
    }
    settle?.(null)
  }
  play(): Promise<void> {
    return Promise.reject(new SpeechError('UNAVAILABLE', '语音输入不自动朗读。'))
  }
  stopPlayback(): void {
    /* Input-only capture has no playback resources. */
  }
}
