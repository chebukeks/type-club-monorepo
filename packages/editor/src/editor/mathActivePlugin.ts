import { changedRange, type BlockRange } from './changedRange'
import { Plugin, PluginKey, NodeSelection, TextSelection, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import type { EditorView } from 'prosemirror-view'
import katex from 'katex'
import { suggestionPluginKey } from './suggestionPlugin'

const mathActiveKey = new PluginKey('mathActive')

/**
 * Плагин добавляет `is-active` / `is-inactive` и рендерит виджеты KaTeX для math_inline.
 */
export const mathActivePlugin = new Plugin<DecorationSet>({
  key: mathActiveKey,
  state: {
    init(_, state) {
      return buildDecorations(state)
    },
    apply(tr, oldDecos, oldState, newState) {
      if (tr.getMeta('forceUpdate')) return buildDecorations(newState)
      const before = activeFormula(oldState)
      const after = activeFormula(newState)
      if (!tr.docChanged && before === after) return oldDecos
      if (before < 0 && after < 0) {
        return buildDecorations(newState, changedRange(tr), oldDecos.map(tr.mapping, tr.doc))
      }
      return buildDecorations(newState)
    }
  },
  props: {
    decorations(state) {
      return mathActiveKey.getState(state)
    },
    handleClick(view, _pos, event) {
      const isSuggestion = suggestionPluginKey.getState(view.state)?.active
      if (isSuggestion || !view.editable || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false

      const target = event.target as HTMLElement
      const renderEl = target.closest('.math-inline-render')
      if (renderEl) {
        const source = renderEl.previousElementSibling
        if (!source) return false
        return placeCaret(view, view.posAtDOM(source, 0))
      }

      // The browser can map a click beyond an uneditable KaTeX span to
      // another line. Use the clicked text block's document position.
      const paragraph = target.closest('p, h1, h2, h3, h4, h5, h6')
      if (!paragraph || !view.dom.contains(paragraph) || target.closest('[contenteditable="false"]')) return false
      const { doc } = view.state
      const end = view.posAtDOM(paragraph, paragraph.childNodes.length)
      const $end = doc.resolve(end)
      const formula = $end.nodeBefore
      if (!$end.parent.isTextblock || end !== $end.end() || formula?.type.name !== 'math_inline') return false
      const formulaDOM = view.nodeDOM(end - formula.nodeSize)
      if (!(formulaDOM instanceof HTMLElement)) return false
      const bounds = formulaDOM.getBoundingClientRect()
      if (event.clientX < bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return false
      return placeCaret(view, end)
    }
  }
})

function placeCaret(view: EditorView, pos: number): true {
  const { tr, doc } = view.state
  view.dispatch(tr.setSelection(TextSelection.create(doc, pos)))
  view.focus()
  return true
}

function activeFormula(state: EditorState) {
  const isSuggestion = suggestionPluginKey.getState(state)?.active
  const { selection } = state

  let activePos = -1
  if (!isSuggestion) {
    if (selection instanceof NodeSelection) {
      if (selection.node.type.name.startsWith('math_')) {
        activePos = selection.from
      }
    } else {
      for (let d = selection.$from.depth; d > 0; d--) {
        const node = selection.$from.node(d)
        if (node.type.name.startsWith('math_')) {
          activePos = selection.$from.before(d)
          break
        }
      }
    }
  }

  return activePos
}

function buildDecorations(state: EditorState, range?: BlockRange, previous = DecorationSet.empty): DecorationSet {
  const activePos = activeFormula(state)
  const decos: Decoration[] = []
  const { from, to } = range ?? { from: 0, to: state.doc.content.size }
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'math_inline') {
      const isActive = pos === activePos
      
      if (isActive) {
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-active' }))
        
        // Tooltip Widget
        const renderTooltip = () => {
          const anchor = document.createElement('span')
          anchor.className = 'math-inline-tooltip-anchor'

          const tooltip = document.createElement('div')
          tooltip.className = 'math-inline-tooltip'
          const text = node.textContent?.trim() || ''
          
          if (!text) {
             tooltip.innerHTML = '<span style="color: grey; opacity: 0.5;">Empty Math</span>'
          } else {
             try {
                katex.render(text, tooltip, { throwOnError: false, displayMode: false })
             } catch (e) {
                tooltip.textContent = text
             }
          }
          
          anchor.appendChild(tooltip)
          return anchor
        }
        
        decos.push(Decoration.widget(pos + node.nodeSize, renderTooltip, { side: 1, ignoreSelection: true }))
      } else {
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-inactive' }))
      }
    }
    
    // Поддержка math_block
    if (node.type.name === 'math_block' && pos === activePos) {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-active' }))
    }
  })

  if (!range) return DecorationSet.create(state.doc, decos)
  return previous.remove(previous.find(from, to)).add(state.doc, decos)
}
