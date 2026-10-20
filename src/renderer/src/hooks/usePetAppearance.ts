import { useCallback, useEffect, useRef, useState } from 'react'
import { Appearance, SLEEP_AFTER_MS } from '../pet/Appearance'
import type { PetAppearance } from '../pet/Appearance'

export function usePetAppearance(busy: boolean): {
  appearance: PetAppearance
  interact: () => void
  celebrate: () => void
  clickBody: () => void
} {
  const [appearance, setAppearance] = useState<PetAppearance>('normal')
  const controller = useRef<Appearance | null>(null)
  useEffect(() => {
    const current = new Appearance(SLEEP_AFTER_MS, setAppearance)
    controller.current = current
    const visibility = (): void => current.setVisible(document.visibilityState === 'visible')
    visibility()
    document.addEventListener('visibilitychange', visibility)
    const unsubscribe = window.api.onPetActivity(() => current.interact())
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      unsubscribe()
      current.dispose()
      controller.current = null
    }
  }, [])
  useEffect(() => {
    controller.current?.configure(SLEEP_AFTER_MS, busy)
  }, [busy])
  const interact = useCallback(() => controller.current?.interact(), [])
  const celebrate = useCallback(() => controller.current?.celebrate(), [])
  const clickBody = useCallback(() => controller.current?.clickBody(), [])
  return { appearance, interact, celebrate, clickBody }
}
