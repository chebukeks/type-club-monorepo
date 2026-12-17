import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { GripVertical, X } from 'lucide-react'

export function GuidePanel({ title, hint, closeTitle, close, step, count, children }: {
  title: string; hint: string; closeTitle: string; close: () => void
  step: number; count: number; children: ReactNode
}) {
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  function place(x: number, y: number) {
    const el = panel.current!
    const viewport = window.visualViewport
    const left = viewport?.offsetLeft ?? 0
    const top = viewport?.offsetTop ?? 0
    const width = viewport?.width ?? window.innerWidth
    const height = viewport?.height ?? window.innerHeight
    el.style.left = Math.max(left + 8, Math.min(x, left + width - el.offsetWidth - 8)) + 'px'
    el.style.top = Math.max(top + 8, Math.min(y, top + height - el.offsetHeight - 8)) + 'px'
  }

  useLayoutEffect(() => {
    const el = panel.current!
    const fit = () => {
      if (el.style.left) place(el.offsetLeft, el.offsetTop)
    }
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    window.addEventListener('resize', fit)
    window.visualViewport?.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
      window.visualViewport?.removeEventListener('resize', fit)
    }
  }, [])

  return <aside ref={panel} role="dialog" aria-label={title} className="guide-panel"
    onPointerDown={e => { if ((e.target as Element).closest('button')) e.preventDefault() }}>
    <header title={hint} onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button')) return
      e.preventDefault()
      const rect = panel.current!.getBoundingClientRect()
      drag.current = { x: e.clientX - rect.left, y: e.clientY - rect.top, id: e.pointerId }
      e.currentTarget.setPointerCapture(e.pointerId)
    }} onPointerMove={e => {
      const start = drag.current
      if (start?.id === e.pointerId) place(e.clientX - start.x, e.clientY - start.y)
    }} onLostPointerCapture={() => { drag.current = null }}>
      <GripVertical size={16}/><strong>{title}</strong>
      {step > 0 && <small>{step} / {count}</small>}
      <button title={closeTitle} aria-label={closeTitle} onClick={close}><X size={16}/></button>
    </header>
    {children}
  </aside>
}
