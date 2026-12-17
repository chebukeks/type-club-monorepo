import { Plugin } from 'prosemirror-state'
import type { TocItem, SuggestionItem } from '../types'

/**
 * Плагин для извлечения оглавления (TOC) и предложений из документа.
 * При изменении документа сканирует заголовки и предложения и вызывает onUpdate.
 */
export function tocPlugin(onUpdate: (toc: TocItem[], suggestions: SuggestionItem[]) => void) {
  return new Plugin({
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null

      let frame = 0
      let headings: TocItem[] = []
      let suggestions: SuggestionItem[] = []
      let active = -1
      const measure = () => {
        frame = 0
        if (!headings.length || timer || editorView.isDestroyed) return
        let parent = editorView.dom.parentElement
        while (parent && (parent.scrollHeight <= parent.clientHeight ||
          !/(auto|scroll)/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement
        const scroller = parent ?? document.scrollingElement!
        const top = parent?.getBoundingClientRect().top ?? 0
        const threshold = Math.max(0, top) + Math.min(140, scroller.clientHeight * 0.25)
        const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
        let index = 0
        for (let i = 0; i < headings.length; i++) {
          const el = editorView.nodeDOM(headings[i].pos)
          if (!(el instanceof HTMLElement) || !el.getClientRects().length) continue
          if (!atEnd && el.getBoundingClientRect().top > threshold) break
          index = i
        }
        if (index === active) return
        active = index
        onUpdate(headings.map((item, i) => ({ ...item, active: i === active })), suggestions)
      }
      const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
      window.addEventListener('scroll', schedule, true)
      window.addEventListener('resize', schedule)
      const observer = new ResizeObserver(schedule)
      observer.observe(editorView.dom)

      const scanToc = (view: any) => {
        const tempToc: TocItem[] = []
        const tempSuggestions: SuggestionItem[] = []
        let index = 0
        let currentGroup: {
          id: string
          type: 'insert' | 'delete'
          authorName: string
          text: string
          pos: number
          toPos: number
        } | null = null

        const pushGroup = () => {
          if (currentGroup) {
            tempSuggestions.push(currentGroup)
            currentGroup = null
          }
        }

        view.state.doc.descendants((node: any, pos: number) => {
          if (node.type.name === 'heading') {
            const text = node.textContent
            const level = node.attrs.level as number
            const id = `toc-${level}-${index++}-${text.substring(0, 10).replace(/\s+/g, '-')}`
            tempToc.push({ id, text, level, pos })
          }

          if (node.type.name === 'suggestion_note') {
            pushGroup()
            tempSuggestions.push({
              id: node.attrs.noteId || `note-${pos}`,
              type: 'note',
              authorName: node.attrs.sugAuthorName || 'Советчик',
              text: node.attrs.noteText || '',
              pos,
              toPos: pos + node.nodeSize,
            })
            return false
          }

          if (node.isText) {
            const insertMark = node.marks.find((m: any) => m.type.name === 'suggestion_insert')
            const deleteMark = node.marks.find((m: any) => m.type.name === 'suggestion_delete')
            const sugMark = insertMark || deleteMark
            const sugType = insertMark ? 'insert' : deleteMark ? 'delete' : null

            if (sugMark && sugType) {
              const odId = sugMark.attrs.odId || `${sugType}-${pos}`
              const authorName = sugMark.attrs.sugAuthorName || 'Советчик'

              if (
                currentGroup &&
                currentGroup.type === sugType &&
                currentGroup.id === odId &&
                pos === currentGroup.toPos
              ) {
                currentGroup.text += node.text
                currentGroup.toPos = pos + node.nodeSize
              } else {
                pushGroup()
                currentGroup = {
                  id: odId,
                  type: sugType,
                  authorName,
                  text: node.text || '',
                  pos,
                  toPos: pos + node.nodeSize,
                }
              }
            } else {
              pushGroup()
            }
          } else {
            pushGroup()
          }

          return true
        })

        pushGroup()
        timer = null
        headings = tempToc
        suggestions = tempSuggestions
        active = -1
        if (headings.length) schedule()
        else onUpdate(headings, suggestions)
      }

      // Initial scan
      scanToc(editorView)

      return {
        update(view, prevState) {
          if (!view.state.doc.eq(prevState.doc)) {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
              scanToc(view)
            }, 300)
          }
        },
        destroy() {
          window.removeEventListener('scroll', schedule, true)
          window.removeEventListener('resize', schedule)
          observer.disconnect()
          cancelAnimationFrame(frame)
          if (timer) clearTimeout(timer)
        },
      }
    }
  })
}
