import { forwardRef, useLayoutEffect, useRef, type HTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import type { EditorView } from 'prosemirror-view'

export const ContextPopup = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function ContextPopup({ style, ...props }, ref) {
    const element = useRef<HTMLDivElement | null>(null)
    useLayoutEffect(() => {
      const menu = element.current!
      const viewport = window.visualViewport
      const fit = () => {
        const width = (viewport?.width ?? window.innerWidth) - 16
        const height = (viewport?.height ?? window.innerHeight) - 16
        const x = (viewport?.offsetLeft ?? 0) + 8
        const y = (viewport?.offsetTop ?? 0) + 8
        menu.style.maxWidth = width + 'px'
        menu.style.maxHeight = height + 'px'
        menu.style.left = Math.max(x, Math.min(Number(style?.left), x + width - menu.offsetWidth)) + 'px'
        menu.style.top = Math.max(y, Math.min(Number(style?.top), y + height - menu.offsetHeight)) + 'px'
      }
      fit()
      const observer = new ResizeObserver(fit)
      observer.observe(menu)
      window.addEventListener('resize', fit)
      viewport?.addEventListener('resize', fit)
      viewport?.addEventListener('scroll', fit)
      return () => {
        observer.disconnect()
        window.removeEventListener('resize', fit)
        viewport?.removeEventListener('resize', fit)
        viewport?.removeEventListener('scroll', fit)
      }
    }, [style?.top, style?.left])
    return createPortal(<div {...props} ref={node => {
      element.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    }} style={{ ...style, minWidth: 'min(' + style?.minWidth + ', 90vw)', width: 'max-content',
      position: 'fixed', overflow: 'auto', zIndex: 100000 }} />, document.body)
  }
)

export function clearInlineAction(view: EditorView | null, point: { x: number, y: number } | null) {
  if (!view?.editable || !point || view.isDestroyed) return null
  const { doc, selection } = view.state
  const hit = view.posAtCoords({ left: point.x, top: point.y })
  if (!hit) return null
  let { from, to } = selection
  const marks = ['link', 'strong', 'em', 'code', 's', 'highlight', 'spoiler', 'sup', 'sub'].map(name => view.state.schema.marks[name])
  if (selection.empty || hit.pos < from || hit.pos > to) {
    const pos = doc.resolve(hit.pos)
    const child = pos.parent.childAfter(pos.parentOffset)
    const before = pos.parent.childBefore(pos.parentOffset)
    const formatted = (n: typeof child.node) => n?.isText && n.marks.some(m => marks.includes(m.type))
    const target = formatted(child.node) ? child : before
    if (!formatted(target.node)) return null
    from = pos.start() + target.offset
    to = from + target.node!.nodeSize
  }
  if (!marks.some(mark => doc.rangeHasMark(from, to, mark))) return null
  return () => {
    if (view.isDestroyed || !view.editable || view.state.doc !== doc) return
    const tr = view.state.tr
    for (const mark of marks) tr.removeMark(from, to, mark)
    view.dispatch(tr)
    view.focus()
  }
}
