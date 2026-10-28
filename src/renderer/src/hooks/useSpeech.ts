import { useEffect, useRef, useState } from 'react'
import type { PetState } from '../../../shared/pet'
import { SpeechSession } from '../audio/SpeechSession'
import type { SpeechSnapshot } from '../audio/SpeechSession'
import { MicrophoneAudioController } from '../audio/MicrophoneAudioController'
import { LocalSpeechProvider } from '../audio/LocalSpeechProvider'

// Input-only speech: recognition fills the draft; it never sends chat or speaks a reply.
export function useSpeech(
  setPetState: (state: PetState) => void,
  blocked: boolean,
  onTranscript: (text: string) => void
): {
  snapshot: SpeechSnapshot
  busy: boolean
  start: () => Promise<void>
  stopRecording: () => Promise<void>
  cancel: () => void
} {
  const [snapshot, setSnapshot] = useState<SpeechSnapshot>({
    phase: 'idle',
    transcript: '',
    error: ''
  })
  const blockedRef = useRef(blocked)
  useEffect(() => {
    blockedRef.current = blocked
  }, [blocked])
  const transcriptRef = useRef(onTranscript)
  useEffect(() => {
    transcriptRef.current = onTranscript
  }, [onTranscript])
  const session = useRef<SpeechSession | null>(null)
  const startGeneration = useRef(0)
  useEffect(() => {
    const current = new SpeechSession(
      new MicrophoneAudioController(),
      new LocalSpeechProvider(),
      setSnapshot,
      setPetState,
      (text) => transcriptRef.current(text)
    )
    session.current = current
    const command = window.api.onChatPanelCommand((value) => {
      if (value === 'cancel-voice') {
        ++startGeneration.current
        current.cancel()
        return
      }
      if (blockedRef.current) return
      if (['starting', 'recording'].includes(current.snapshot.phase)) void current.stopRecording()
      else if (!current.busy) void current.start()
    })
    const generation = startGeneration
    const mode = window.api.onShortcutsChanged((status) => {
      if (!status.voiceEnabled) {
        ++startGeneration.current
        current.cancel()
      }
    })
    return () => {
      ++generation.current
      mode()
      void window.api.cancelLocalSpeech().catch(() => {})
      command()
      current.cancel()
    }
  }, [setPetState])
  return {
    snapshot,
    busy: !['idle', 'error'].includes(snapshot.phase),
    start: async () => {
      if (blockedRef.current || session.current?.busy) return
      const ticket = ++startGeneration.current
      try {
        const status = await window.api.setVoiceMode(true)
        if (ticket === startGeneration.current && status.voiceEnabled && !blockedRef.current)
          await session.current?.start()
      } catch {
        if (ticket === startGeneration.current)
          setSnapshot((previous) => ({
            ...previous,
            phase: 'error',
            error: '语音启动失败，请重试。'
          }))
      }
    },
    stopRecording: () => session.current!.stopRecording(),
    cancel: () => {
      ++startGeneration.current
      void window.api.cancelLocalSpeech().catch(() => {})
      session.current!.cancel()
    }
  }
}
