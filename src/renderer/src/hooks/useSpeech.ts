import { useEffect, useRef, useState } from 'react'
import type { PetState } from '../../../shared/pet'
import type { SpeechScenario } from '../../../shared/speech'
import { MockAudioController } from '../audio/MockAudioController'
import { IpcSpeechProvider } from '../audio/IpcSpeechProvider'
import { SpeechSession } from '../audio/SpeechSession'
import type { SpeechSnapshot } from '../audio/SpeechSession'
import { HoldToTalk } from '../audio/HoldToTalk'
import { MicrophoneAudioController } from '../audio/MicrophoneAudioController'
import { LocalSpeechProvider } from '../audio/LocalSpeechProvider'

export function useSpeech(
  sendChat: (text: string, signal: AbortSignal) => Promise<string | null>,
  setPetState: (state: PetState) => void,
  blocked = false,
  onTranscript?: (text: string) => void
): {
  snapshot: SpeechSnapshot
  busy: boolean
  start: () => Promise<void>
  stopRecording: () => Promise<void>
  cancel: () => void
  speak: (text: string) => Promise<void>
  setScenario: (scenario: SpeechScenario) => void
} {
  const [snapshot, setSnapshot] = useState<SpeechSnapshot>({
    phase: 'idle',
    transcript: '',
    error: '',
    scenario: 'normal'
  })
  const chatRef = useRef(sendChat)
  const transcriptRef = useRef(onTranscript)
  useEffect(() => {
    transcriptRef.current = onTranscript
  }, [onTranscript])
  const inputOnly = !!onTranscript
  const blockedRef = useRef(blocked)
  useEffect(() => {
    blockedRef.current = blocked
  }, [blocked])
  const holdRef = useRef<HoldToTalk | null>(null)
  const startGeneration = useRef(0)
  useEffect(() => {
    chatRef.current = sendChat
  }, [sendChat])
  const session = useRef<SpeechSession | null>(null)
  useEffect(() => {
    const current = inputOnly
      ? new SpeechSession(
          new MicrophoneAudioController(),
          new LocalSpeechProvider(),
          (text, signal) => chatRef.current(text, signal),
          setSnapshot,
          setPetState,
          (text) => transcriptRef.current?.(text)
        )
      : new SpeechSession(
          new MockAudioController(),
          new IpcSpeechProvider(),
          (text, signal) => chatRef.current(text, signal),
          setSnapshot,
          setPetState,
          inputOnly ? (text) => transcriptRef.current?.(text) : undefined
        )
    session.current = current
    const hold = new HoldToTalk(current, () => blockedRef.current)
    holdRef.current = hold
    const unsubscribe = window.api.onPushToTalk((event) => {
      void hold.handle(event)
    })
    const command = window.api.onChatPanelCommand((value) => {
      if (value === 'cancel-voice') {
        ++startGeneration.current
        hold.cancel()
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
        hold.cancel()
        current.cancel()
      }
    })
    return () => {
      ++generation.current
      mode()
      void window.api.cancelLocalSpeech().catch(() => {})
      command()
      unsubscribe()
      hold.cancel()
      current.cancel()
      void window.api.cancelSpeech().catch(() => {})
    }
  }, [setPetState, inputOnly])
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
      holdRef.current?.cancel()
      session.current!.cancel()
      void window.api.cancelSpeech().catch(() => {})
    },
    speak: (text) =>
      session.current instanceof SpeechSession ? session.current.speak(text) : Promise.resolve(),
    setScenario: (scenario) => {
      if (session.current instanceof SpeechSession) session.current.setScenario(scenario)
    }
  }
}
