import type { BrowserWindow, Point, Rectangle } from 'electron'

// Keep the pet a client surface: native app-region hit testing must not intercept buttons.
export class PetDrag {
  private timer: ReturnType<typeof setInterval> | undefined
  constructor(
    private window: BrowserWindow,
    private screen: {
      getCursorScreenPoint: () => Point
      getDisplayNearestPoint: (point: Point) => { workArea: Rectangle }
    }
  ) {}
  start(): void {
    this.stop()
    if (this.window.isDestroyed() || !this.window.isVisible()) return
    const cursor = this.screen.getCursorScreenPoint(),
      bounds = this.window.getBounds(),
      content = this.window.getContentBounds(),
      started = Date.now()
    let previous = cursor
    const correction = { width: 0, height: 0 }
    this.timer = setInterval(() => {
      if (this.window.isDestroyed() || !this.window.isVisible() || Date.now() - started > 30000) {
        this.stop()
        return
      }
      const point = this.screen.getCursorScreenPoint(),
        area = this.screen.getDisplayNearestPoint(point).workArea
      if (point.x === previous.x && point.y === previous.y) return
      previous = point
      const x = Math.max(
        area.x - bounds.width + 32,
        Math.min(area.x + area.width - 32, bounds.x + point.x - cursor.x)
      )
      const y = Math.max(area.y, Math.min(area.y + area.height - 32, bounds.y + point.y - cursor.y))
      // Position-only updates can accumulate native frame/DPI rounding on Windows.
      const target = {
        ...content,
        x: Math.round(x + content.x - bounds.x),
        y: Math.round(y + content.y - bounds.y),
        width: content.width - correction.width,
        height: content.height - correction.height
      }
      this.window.setContentBounds(target)
      const actual = this.window.getBounds()
      const widthDelta = actual.width - bounds.width,
        heightDelta = actual.height - bounds.height
      if (widthDelta || heightDelta) {
        correction.width += widthDelta
        correction.height += heightDelta
        this.window.setContentBounds({
          ...target,
          width: content.width - correction.width,
          height: content.height - correction.height
        })
      }
    }, 16)
    this.timer.unref()
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }
}
