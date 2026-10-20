import type { AudioClip } from './speech'

// Synthetic PCM WAV only: never microphone data and never purported to be spoken language.
export function createMockAudio(durationMs = 1200, frequency = 440): AudioClip {
  const sampleRate = 16000
  const samples = Math.round((sampleRate * durationMs) / 1000)
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const text = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++) {
    const envelope = Math.min(1, i / 320, (samples - i) / 320)
    view.setInt16(
      44 + i * 2,
      frequency
        ? Math.round(Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 1800 * envelope)
        : 0,
      true
    )
  }
  return { bytes, mimeType: 'audio/wav', durationMs }
}
