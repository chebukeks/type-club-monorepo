import { useEffect, useRef, type PointerEvent } from 'react'

type Options = {
  viewport: HTMLElement
  axis: 'x' | 'y'
  destination: (el: Element) => string | undefined
  highlight: (target?: string) => void
  drop: (target: string) => void
  onDragging?: (active: boolean) => void
}

// Keep internal gestures in WebView2 without disabling native file drops.
export function usePointerDrag() {
  const cancel = useRef<() => void>()
  useEffect(() => () => cancel.current?.(), [])

  return function start(event: PointerEvent<HTMLElement>, title: string, options: Options) {
    if (!event.isPrimary || event.button !== 0) return
    const card = event.currentTarget
    const { viewport, axis, highlight, onDragging } = options
    cancel.current?.()
    const { clientX: x, clientY: y, pointerId } = event
    let preview: HTMLDivElement | undefined
    let frame = 0
    let px = x, py = y

    function destination() {
      const el = document.elementFromPoint(px, py)
      return el ? options.destination(el) : undefined
    }

    const pan = () => {
      const bounds = viewport.getBoundingClientRect()
      if (py >= bounds.top && py <= bounds.bottom && px >= bounds.left && px <= bounds.right) {
        if (axis === 'x') {
          if (px > bounds.right - 36) viewport.scrollLeft += 10
          if (px < bounds.left + 36) viewport.scrollLeft -= 10
        } else {
          if (py > bounds.bottom - 30) viewport.scrollTop += 8
          if (py < bounds.top + 30) viewport.scrollTop -= 8
        }
      }
      highlight(destination())
      frame = requestAnimationFrame(pan)
    }
    const update = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return
      px = e.clientX
      py = e.clientY
      if (!preview) {
        if (Math.hypot(px - x, py - y) < 5) return
        // Capture only after crossing the threshold so a click opens the article.
        if (!card.isConnected) { reset(); return }
        card.setPointerCapture(pointerId)
        onDragging?.(true)
        card.dataset.dragging = 'true'
        preview = document.createElement('div')
        preview.className = 'tc-drag-preview'
        preview.textContent = title
        document.body.append(preview)
        pan()
      }
      preview.style.transform = `translate(${px + 12}px,${py + 12}px)`
    }
    const finish = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return
      px = e.clientX
      py = e.clientY
      const target = preview && destination()
      reset()
      if (target) options.drop(target)
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') reset() }
    const reset = () => {
      cancel.current = undefined
      window.removeEventListener('pointermove', update)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', reset)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', reset)
      card.removeEventListener('lostpointercapture', reset)
      cancelAnimationFrame(frame)
      if (card.hasPointerCapture(pointerId)) card.releasePointerCapture(pointerId)
      preview?.remove()
      if (preview) onDragging?.(false)
      delete card.dataset.dragging
      highlight()
    }
    cancel.current = reset
    window.addEventListener('pointermove', update)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', reset)
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', reset)
    card.addEventListener('lostpointercapture', reset)
  }
}
