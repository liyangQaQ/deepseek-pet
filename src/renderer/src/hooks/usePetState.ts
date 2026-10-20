import { useState } from 'react'
import type { PetState } from '../../../shared/pet'

export function usePetState(): {
  state: PetState
  setState: (state: PetState) => void
} {
  const [state, setState] = useState<PetState>('idle')
  return {
    state,
    setState
  }
}
