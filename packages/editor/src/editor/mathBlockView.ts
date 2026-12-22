import { Node as PMNode } from 'prosemirror-model'
import { EditorView, NodeView } from 'prosemirror-view'
import { TextSelection } from 'prosemirror-state'
import katex from 'katex'
import { suggestionPluginKey } from './suggestionPlugin'
import { serializeMarkdown } from './markdownConfig'
import { getTranslation } from '../i18n'

export class MathBlockView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  renderDOM: HTMLElement
  previewWrapper: HTMLElement
  node: PMNode
  view: EditorView
  getPos: () => number | undefined
  private copyTimer?: ReturnType<typeof setTimeout>

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node
    this.view = view
    this.getPos = getPos

    this.dom = document.createElement('div')
    this.dom.className = 'math-block-wrapper'

    // Editor Area
    const editorWrapper = document.createElement('div')
    editorWrapper.className = 'math-block-editor-wrapper'
    
    this.contentDOM = document.createElement('div')
    this.contentDOM.className = 'math-block-editor'
    editorWrapper.appendChild(this.contentDOM)

    // Preview Area
    this.previewWrapper = document.createElement('div')
    this.previewWrapper.className = 'math-block-preview-wrapper'
    this.previewWrapper.contentEditable = 'false'

    const previewHeader = document.createElement('div')
    previewHeader.className = 'math-block-preview-header'
    previewHeader.innerHTML = `
      <span class="math-block-title">Preview <i>(math)</i></span>
      <div class="math-block-actions">
        <button type="button" class="math-btn-copy">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <rect x="8" y="8" width="13" height="13" rx="2"/>
            <path d="M16 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h1"/>
          </svg>
          <span role="status"></span>
        </button>
        <button type="button" class="math-btn-ok">✔ OK</button>
      </div>
    `
    const copy = previewHeader.querySelector<HTMLButtonElement>('.math-btn-copy')!
    const feedback = copy.querySelector('span')!
    const locale = document.documentElement.lang === 'ru' ? 'ru' : 'en'
    copy.title = getTranslation(locale, 'editor.math.copyBlock')
    copy.setAttribute('aria-label', copy.title)
    copy.addEventListener('pointerdown', event => event.preventDefault())
    copy.addEventListener('click', async () => {
      try {
        const doc = this.node.type.schema.topNodeType.createChecked(null, this.node)
        const markdown = serializeMarkdown(doc)
        if (!markdown) throw new Error('Empty Markdown')
        await navigator.clipboard.writeText(markdown)
        feedback.textContent = getTranslation(locale, 'common.copied')
      } catch {
        feedback.textContent = getTranslation(locale, 'editor.math.copyFailed')
      }
      clearTimeout(this.copyTimer)
      this.copyTimer = setTimeout(() => { feedback.textContent = '' }, 1800)
    })
    // Кнопка OK убирает фокус
    const okBtn = previewHeader.querySelector('.math-btn-ok')
    okBtn?.addEventListener('click', () => {
      const pos = this.getPos()
      if (pos !== undefined) {
        let { tr } = this.view.state
        const endPos = pos + this.node.nodeSize
        
        if (endPos === tr.doc.content.size) {
           const p = this.view.state.schema.nodes.paragraph.create()
           tr = tr.insert(endPos, p)
        }
        
        tr = tr.setSelection(TextSelection.near(tr.doc.resolve(endPos)))
        this.view.dispatch(tr)
      }
    })

    this.renderDOM = document.createElement('div')
    this.renderDOM.className = 'math-block-render'

    this.previewWrapper.appendChild(previewHeader)
    this.previewWrapper.appendChild(this.renderDOM)

    this.dom.appendChild(editorWrapper)
    this.dom.appendChild(this.previewWrapper)
    
    this.previewWrapper.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('.math-block-actions')) return
      if (suggestionPluginKey.getState(this.view.state)?.active) return
      
      const pos = this.getPos()
      console.log('[mathBlockView] Mousedown on preview. Node pos:', pos)
      
      if (pos !== undefined) {
        const { tr } = this.view.state
        const targetPos = pos + 1
        console.log('[mathBlockView] Putting selection inside block at pos:', targetPos)
        
        // Если выделение УЖЕ там, форсируем обновление, чтобы вернуть класс (если он пропал)
        if (tr.selection.from === targetPos) {
           console.log('[mathBlockView] Selection already at target Pos. Forcing meta update.')
           tr.setMeta('forceUpdate', true)
        } else {
           tr.setSelection(TextSelection.create(tr.doc, targetPos))
        }
        this.view.dispatch(tr)
        e.preventDefault()
      }
    })

    this.renderMath()
  }

  destroy() {
    clearTimeout(this.copyTimer)
  }

  renderMath() {
    const text = this.node.textContent
    if (!text) {
      this.renderDOM.innerHTML = '<div style="color: grey; opacity: 0.5;">Empty Math Block</div>'
      return
    }

    try {
      this.renderDOM.innerHTML = ''
      katex.render(text, this.renderDOM, {
        throwOnError: false,
        displayMode: true
      })
    } catch (e) {
      this.renderDOM.textContent = text
    }
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false
    this.node = node
    this.renderMath()
    return true
  }

  ignoreMutation(mutation: any): boolean {
    if (!this.contentDOM.contains(mutation.target)) {
      return true
    }
    return false
  }
}
