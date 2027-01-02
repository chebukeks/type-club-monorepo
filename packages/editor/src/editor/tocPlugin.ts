import { Plugin } from 'prosemirror-state'
import { actionButton } from './actionButton'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { outlineNodes, contentsEntries, contentsTitle, documentEdit, markdownContents } from './documentTools'
import { openBlockMenu, type BlockAction } from './blockMenu'
import { suggestionPluginKey } from './suggestionPlugin'
import { expandHeadingAncestors } from './foldingPlugin'
import { getTranslation } from '../i18n'
import type { TocItem, SuggestionItem } from '../types'

/**
 * Плагин для извлечения оглавления (TOC) и предложений из документа.
 * При изменении документа сканирует заголовки и предложения и вызывает onUpdate.
 */
export function tocPlugin(onUpdate: (toc: TocItem[], suggestions: SuggestionItem[]) => void, articleUrl?: string) {
  const widgets = new WeakMap<object, DecorationSet>()
  let closeMenu: (() => void) | undefined
  return new Plugin({
    props: {
      decorations({ doc }) {
        const cached = widgets.get(doc)
        if (cached) return cached
        const first = doc.firstChild
        const title = contentsTitle(first)
        const entries = contentsEntries(doc)
        const decorations = entries.map(({ pos, anchor }) =>
          Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, { id: anchor }))
        if (!first || !title) {
          const set = DecorationSet.create(doc, decorations)
          widgets.set(doc, set)
          return set
        }
        const widget = Decoration.widget(0, view => {
          const nav = document.createElement('nav')
          nav.style.cssText = 'position:relative;padding:1em 0;border-bottom:1px solid currentColor;margin-bottom:1em'
          const label = document.createElement('strong')
          label.textContent = title
          const locale = document.documentElement.lang.startsWith('ru') ? 'ru' : 'en'
          const trigger = actionButton(getTranslation(locale, 'toc.menu'))
          trigger.classList.add('toc-menu-trigger')
          trigger.title = getTranslation(locale, 'toc.menu')
          trigger.setAttribute('aria-haspopup', 'menu')
          nav.append(label)
          if (view.editable) nav.append(trigger)
          const canEdit = () => !view.isDestroyed && view.editable && !suggestionPluginKey.getState(view.state)?.active
          const showMenu = (event: MouseEvent, entry?: { pos: number, button: HTMLButtonElement }) => {
            closeMenu?.()
            const restore = () => (entry?.button ?? (view.editable ? trigger : view.dom)).focus({ preventScroll: true })
            const copy = async (text: string) => {
              restore()
              try {
                await navigator.clipboard.writeText(text)
              } catch {
                window.alert(getTranslation(locale, 'editor.math.copyFailed'))
              }
            }
            const actions: BlockAction[] = []
            if (entry) {
              actions.push({ key: 'toc.goToHeading', run: () => entry.button.click() })
              const item = entries.find(item => item.pos === entry.pos)
              if (item) actions.push(articleUrl
                ? { key: 'heading.copyLink', run: () => copy(articleUrl + '#' + item.anchor) }
                : { key: 'toc.copyLink', run: () => copy(item.link) })
            }
            actions.push({ key: 'toc.copyMarkdown', run: () => copy(markdownContents(doc, title)) })
            if (canEdit()) actions.push({
              key: 'menu.edit.removeToc', destructive: true,
              run: () => {
                if (!canEdit() || view.state.doc !== doc) return
                view.dispatch(documentEdit(view.state, 'removeToc', locale))
                view.focus()
              },
            })
            closeMenu = openBlockMenu(event, actions, restore)
          }
          nav.oncontextmenu = event => showMenu(event)
          trigger.onclick = event => showMenu(event)
          outlineNodes(doc).forEach(({ node, pos }) => {
            if (node.type.name !== 'heading' || !node.textContent.trim()) return
            const button = document.createElement('button')
            button.type = 'button'
            button.textContent = node.textContent
            button.style.cssText = 'display:block;text-align:start;cursor:pointer;text-decoration:underline;padding:4px 0 4px ' + (node.attrs.level - 1) + 'em'
            button.onpointerdown = e => e.preventDefault()
            button.oncontextmenu = event => showMenu(event, { pos, button })
            button.onclick = () => {
              expandHeadingAncestors(view, pos)
              ;(view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView({ block: 'center' })
            }
            nav.append(button)
          })
          if (!entries.length) nav.append(' · ' + getTranslation(locale, 'menu.edit.addHeadings'))
          return nav
        }, { side: -1, stopEvent: () => true })
        const set = DecorationSet.create(doc, [...decorations, widget, Decoration.node(0, first.nodeSize, { style: 'display:none' })])
        widgets.set(doc, set)
        return set
      },
    },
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
        // Match the web scroll padding, allowing for fractional pixel rounding.
        const offset = parseFloat(getComputedStyle(editorView.dom).getPropertyValue('--article-anchor-offset'))
        const threshold = Math.max(0, top) + (offset || Math.min(140, scroller.clientHeight * 0.25)) + 1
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

        outlineNodes(view.state.doc).forEach(({ node, pos }) => {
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
            return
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
                currentGroup.text += node.text ?? ''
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
            closeMenu?.()
            closeMenu = undefined
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => {
              scanToc(view)
            }, 300)
          }
        },
        destroy() {
          closeMenu?.()
          closeMenu = undefined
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
