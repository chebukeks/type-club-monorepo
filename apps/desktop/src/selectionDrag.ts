import { Plugin, TextSelection } from 'prosemirror-state'

// Tauri owns native drops for filesystem paths. Keep selected text inside the
// WebView, letting ProseMirror handle slice fitting, history and drop cursors.
export const selectionDrag = new Plugin({
  view(view) {
    let cancel: (() => void) | undefined
    function down(start: MouseEvent) {
      cancel?.()
      const { selection, doc } = view.state
      if (!view.editable || !(selection instanceof TextSelection) || selection.empty ||
          start.button || start.shiftKey || start.detail > 1 || start.defaultPrevented ||
          (start.target as Element).closest('button,input,textarea,[contenteditable=false]')) return
      const range = window.getSelection()
      if (!range?.rangeCount || !Array.from(range.getRangeAt(0).getClientRects()).some(r =>
        start.clientX >= r.left && start.clientX <= r.right && start.clientY >= r.top && start.clientY <= r.bottom)) return
      const origin = view.posAtCoords({ left: start.clientX, top: start.clientY })
      if (!origin || origin.pos < selection.from || origin.pos > selection.to) return
      start.preventDefault()
      start.stopImmediatePropagation()
      const events = new AbortController()
      const options = { signal: events.signal, capture: true }
      const previous = view.dom.style.cursor
      let active = false
      const finish = () => {
        events.abort()
        cancel = undefined
        view.dom.style.cursor = previous
        if (active) {
          view.dragging = null
          view.dom.dispatchEvent(new DragEvent('dragend'))
        }
      }
      cancel = finish
      const valid = () => view.editable && doc === view.state.doc && selection.eq(view.state.selection)
      const dispatch = (name: string, e: MouseEvent) => view.dom.dispatchEvent(new DragEvent(name, {
        clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, altKey: e.altKey,
        bubbles: true, cancelable: true, dataTransfer: new DataTransfer(),
      }))
      window.addEventListener('blur', finish, options)
      window.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish() }
      }, options)
      window.addEventListener('mousemove', e => {
        if (!(e.buttons & 1) || !valid()) return finish()
        if (!active && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 4) return
        if (!active) {
          active = true
          view.dragging = { slice: selection.content(), move: true }
          view.dom.style.cursor = 'grabbing'
        }
        dispatch('dragover', e)
      }, options)
      window.addEventListener('mouseup', e => {
        try {
          if (!valid()) return
          if (!active) {
            view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(origin.pos))))
            return
          }
          const dest = view.posAtCoords({ left: e.clientX, top: e.clientY })
          if (dest && (dest.pos < selection.from || dest.pos > selection.to) &&
              view.dom.contains(document.elementFromPoint(e.clientX, e.clientY))) dispatch('drop', e)
        } finally { finish() }
      }, options)
    }
    view.dom.addEventListener('mousedown', down, true)
    return { destroy() {
      view.dom.removeEventListener('mousedown', down, true)
      cancel?.()
    } }
  },
})
