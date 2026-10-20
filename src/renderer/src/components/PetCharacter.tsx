import normal from '../../../../resources/transparent/normal.png'
import happy from '../../../../resources/transparent/happy.png'
import tired from '../../../../resources/transparent/tired.png'
import sleep from '../../../../resources/transparent/sleep.png'
import angry from '../../../../resources/transparent/angry.png'
import type { PetAppearance } from '../pet/Appearance'
import { useEffect, useRef } from 'react'

const images = { normal, happy, angry, tired, sleep }

interface PetCharacterProps {
  hovered: boolean
  appearance: PetAppearance
  voiceBusy: boolean
  onBodyClick: () => void
  onInteract: () => void
  disabled: boolean
  onChat: () => void
  onVoice: () => void
}

export function PetCharacter({
  hovered,
  appearance,
  voiceBusy,
  onBodyClick,
  onInteract,
  disabled,
  onChat,
  onVoice
}: PetCharacterProps): React.JSX.Element {
  const dragging = useRef(false)
  const hitMasks = useRef(new Map<string, Uint8Array>())
  const isBodyPoint = (element: HTMLDivElement, x: number, y: number): boolean => {
    const image = element.querySelector<HTMLImageElement>('img:not([hidden])')
    if (!image?.complete || !image.naturalWidth) return false
    const rect = image.getBoundingClientRect()
    const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
    const width = image.naturalWidth * scale,
      height = image.naturalHeight * scale
    const u = (x - rect.left - (rect.width - width) / 2) / width
    const v = (y - rect.top - (rect.height - height) / 2) / height
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return false
    let mask = hitMasks.current.get(image.src)
    if (!mask) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return false
      context.drawImage(image, 0, 0, 256, 256)
      const rgba = context.getImageData(0, 0, 256, 256).data
      mask = Uint8Array.from({ length: 256 * 256 }, (_, index) => rgba[index * 4 + 3])
      hitMasks.current.set(image.src, mask)
    }
    return mask[Math.floor(v * 256) * 256 + Math.floor(u * 256)] >= 32
  }
  const press = useRef<{
    id: number
    x: number
    y: number
    clientX: number
    clientY: number
    at: number
    moved: boolean
  } | null>(null)
  const stopDrag = (): void => {
    press.current = null
    if (!dragging.current) return
    dragging.current = false
    void window.api.endPetDrag().catch(() => {})
  }
  useEffect(() => {
    const stop = (): void => {
      press.current = null
      if (dragging.current) {
        dragging.current = false
        void window.api.endPetDrag().catch(() => {})
      }
    }
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('blur', stop)
      stop()
    }
  }, [])
  return (
    <div
      className="pet-character"
      data-appearance={appearance}
      data-recording={voiceBusy}
      data-hovered={hovered}
    >
      <div
        className="pet-image-drag"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          if (!isBodyPoint(event.currentTarget, event.clientX, event.clientY)) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          press.current = {
            id: event.pointerId,
            x: event.screenX,
            y: event.screenY,
            clientX: event.clientX,
            clientY: event.clientY,
            at: performance.now(),
            moved: false
          }
          dragging.current = true
          void window.api.beginPetDrag().catch(stopDrag)
        }}
        onPointerMove={(event) => {
          const start = press.current
          if (!start || start.id !== event.pointerId) return
          if (
            Math.hypot(event.screenX - start.x, event.screenY - start.y) > 5 ||
            Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5
          )
            start.moved = true
          onInteract()
        }}
        onPointerUp={(event) => {
          const start = press.current
          if (start && start.id === event.pointerId) {
            onInteract()
            if (
              !start.moved &&
              Math.hypot(event.screenX - start.x, event.screenY - start.y) <= 5 &&
              Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) <= 5 &&
              performance.now() - start.at <= 600
            )
              onBodyClick()
          }
          stopDrag()
        }}
        onPointerCancel={stopDrag}
        onLostPointerCapture={stopDrag}
      >
        {Object.entries(images).map(([name, src]) => (
          <img
            key={name}
            className="pet-image"
            src={src}
            alt={name === appearance ? '桌宠角色' : ''}
            aria-hidden={name !== appearance}
            hidden={name !== appearance}
            draggable={false}
          />
        ))}
      </div>
      <nav className="pet-actions" aria-label="桌宠操作">
        <button
          type="button"
          aria-label="打开聊天"
          onPointerDown={(event) => {
            if (event.button === 0) {
              event.preventDefault()
              onChat()
            }
          }}
          onClick={(event) => {
            if (event.detail === 0) onChat()
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 11.5a8 8 0 0 1-8 8H5l-3 2v-10a9 9 0 0 1 18 0Z" />
            <path d="M7 10h8M7 14h5" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={voiceBusy ? '停止录音并识别' : '语音输入'}
          aria-pressed={voiceBusy}
          disabled={disabled && !voiceBusy}
          onClick={onVoice}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {voiceBusy ? (
              <path d="M7 7h10v10H7Z" />
            ) : (
              <>
                <rect x="9" y="2" width="6" height="13" rx="3" />
                <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
              </>
            )}
          </svg>
        </button>
      </nav>
    </div>
  )
}
