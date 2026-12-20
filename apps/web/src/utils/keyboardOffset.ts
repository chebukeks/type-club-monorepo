export function keyboardOffset(layoutHeight: number, viewport: Pick<VisualViewport, 'height' | 'offsetTop'>) {
  // Panning changes the visible bottom edge, never the origin of the document.
  return Math.max(0, layoutHeight - viewport.height - Math.max(0, viewport.offsetTop))
}

export function trackEditorViewport(frame: HTMLElement) {
  const viewport = window.visualViewport
  if (!viewport) return
  const mobile = window.matchMedia('(width < 48rem)')
  const isEditing = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea'))
  let editing = frame.contains(document.activeElement) && isEditing(document.activeElement)
  let raf = 0
  let until = 0
  let lastBottom = -1

  function measure() {
    // On dismissal WebKit may keep reporting the old keyboard height while
    // a selection remains. Don't let late scroll events reapply that inset.
    const bottom = mobile.matches && editing && viewport && viewport.height > 0
      ? keyboardOffset(frame.clientHeight, viewport) : 0
    if (bottom === lastBottom) return
    lastBottom = bottom
    frame.style.setProperty('--editor-bottom', bottom + 'px')
  }

  function tick() {
    raf = 0
    measure()
    if (performance.now() < until) raf = requestAnimationFrame(tick)
  }

  function settle() {
    measure()
    if (!editing || !mobile.matches) {
      cancelAnimationFrame(raf)
      raf = 0
      return
    }
    // Follow keyboard animation even if the last geometry change has no event.
    until = performance.now() + 600
    if (!raf) raf = requestAnimationFrame(tick)
  }

  function focusChanged(event: FocusEvent) {
    editing = event.type === 'focusin' && isEditing(event.target)
    settle()
  }

  settle()
  viewport.addEventListener('resize', settle)
  viewport.addEventListener('scroll', measure)
  window.addEventListener('resize', settle)
  frame.addEventListener('focusin', focusChanged)
  frame.addEventListener('focusout', focusChanged)
  frame.addEventListener('touchend', settle)
  return () => {
    cancelAnimationFrame(raf)
    viewport.removeEventListener('resize', settle)
    viewport.removeEventListener('scroll', measure)
    window.removeEventListener('resize', settle)
    frame.removeEventListener('focusin', focusChanged)
    frame.removeEventListener('focusout', focusChanged)
    frame.removeEventListener('touchend', settle)
  }
}
