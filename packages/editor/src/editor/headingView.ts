import { Node } from 'prosemirror-model'
import { EditorView, NodeView } from 'prosemirror-view'
import { getTranslation } from '../i18n'

const linkSvg = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>'
const copiedSvg = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12 5 5L20 6"/></svg>'

const chevronSvg = `<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
  <path d="M4 2l4 4-4 4z" transform="rotate(90, 6, 6)"></path>
</svg>`

export function headingToSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-_]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export class HeadingView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  node: Node
  view: EditorView
  getPos: () => number | undefined
  prefixSpan: HTMLElement

  private feedbackTimer?: ReturnType<typeof setTimeout>

  constructor(node: Node, view: EditorView, getPos: () => number | undefined, articleUrl?: string) {
    this.node = node
    this.view = view
    this.getPos = getPos

    const level = node.attrs.level
    this.dom = document.createElement(`h${level}`)
    this.dom.classList.add('editor-heading')

    // The TOC plugin assigns unique IDs, including when a preceding heading changes.
    this.dom.dataset.headingSlug = headingToSlug(node.textContent)
    const locale = document.documentElement.lang.startsWith('ru') ? 'ru' : 'en'
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'heading-anchor-btn'
    copy.contentEditable = 'false'
    copy.innerHTML = linkSvg
    const label = getTranslation(locale, 'heading.copyLink')
    copy.title = label
    copy.setAttribute('aria-label', label)
    copy.onpointerdown = event => {
      event.preventDefault()
      event.stopPropagation()
    }
    copy.onclick = async event => {
      event.preventDefault()
      event.stopPropagation()
      if (!this.dom.id) return
      try {
        await navigator.clipboard.writeText((articleUrl ?? '') + '#' + this.dom.id)
      } catch {
        window.alert(getTranslation(locale, 'editor.math.copyFailed'))
        return
      }
      if (!this.dom.isConnected) return
      clearTimeout(this.feedbackTimer)
      copy.innerHTML = copiedSvg
      copy.classList.add('has-feedback')
      copy.title = getTranslation(locale, 'common.copied')
      this.feedbackTimer = setTimeout(() => {
        copy.innerHTML = linkSvg
        copy.title = label
        copy.classList.remove('has-feedback')
      }, 1500)
    }

    const foldBtn = document.createElement('button')
    foldBtn.className = 'heading-fold-btn'
    foldBtn.contentEditable = 'false'
    foldBtn.innerHTML = chevronSvg
    foldBtn.onmousedown = (e) => {
      e.preventDefault()
      e.stopPropagation()
      const pos = this.getPos()
      if (typeof pos === 'number') {
        view.dispatch(view.state.tr.setMeta('toggleFold', pos))
      }
    }

    // Префикс (# / ## / ###...) — рендерится напрямую в DOM, а не через декорацию.
    // Это предотвращает проблему layout'а, когда пустой заголовок ломает строку.
    this.prefixSpan = document.createElement('span')
    this.prefixSpan.className = 'pm-heading-prefix'
    this.prefixSpan.textContent = '#'.repeat(level) + ' '
    this.prefixSpan.contentEditable = 'false'

    const contentSpan = document.createElement('span')
    contentSpan.className = 'heading-content'
    this.contentDOM = contentSpan

    this.dom.appendChild(foldBtn)
    this.dom.appendChild(this.prefixSpan)
    this.dom.appendChild(this.contentDOM)
    this.dom.appendChild(copy)
  }

  update(node: Node) {
    if (node.type.name !== 'heading' || node.attrs.level !== this.node.attrs.level) return false
    this.node = node

    this.dom.dataset.headingSlug = headingToSlug(node.textContent)

    return true
  }

  destroy() {
    clearTimeout(this.feedbackTimer)
  }

  ignoreMutation(mutation: any) {
    // Игнорируем мутации на кнопке сворачивания и префиксе
    if (mutation.type !== 'selection' && mutation.target && mutation.target.nodeType === 1) {
      const el = mutation.target as Element
      if (el.closest('.heading-fold-btn, .heading-anchor-btn, .pm-heading-prefix')) {
        return true
      }
    }
    return false
  }
}
