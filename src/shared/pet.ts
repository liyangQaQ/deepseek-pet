export type PetState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy' | 'confused'

export type PetSize = number

export const PET_SIZE_MIN = 20
export const PET_SIZE_MAX = 140
export const PET_SIZE_STEP = 1

// Ordinary preferences only. Credentials must never be added to this model.
export interface PetSettings {
  size: PetSize
  alwaysOnTop: boolean
  animationsEnabled: boolean
  // Legacy preference retained for disk/IPC compatibility; image sleep now uses a fixed two minutes.
  idleMinutes: number
}

export const DEFAULT_SETTINGS: Readonly<PetSettings> = {
  size: 70,
  alwaysOnTop: true,
  animationsEnabled: true,
  idleMinutes: 5
}

export function getPetWindowSize(size: PetSize): [number, number] {
  return [Math.round((280 * size) / 100), Math.round((340 * size) / 100)]
}
