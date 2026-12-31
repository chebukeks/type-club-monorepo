import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import { calloutIcon } from './calloutIcons'
import { button, calloutDialog, translate } from './markdownActions'
import { schema } from './schema'

export function extendedBlock(node: PMNode, view: EditorView, getPos: () => number | undefined, canEdit: boolean): NodeView {
  const dom = document.createElement('aside')
  const header = document.createElement('header')
  const contentDOM = document.createElement('div')
  header.contentEditable = 'false'
  header.className = 'md-block-header'
  dom.append(header, contentDOM)
  function render() {
    header.replaceChildren()
    const { label, fold, title, kind } = node.attrs
    if (node.type === schema.nodes.footnote) {
      dom.className = 'md-note'
      dom.dataset.label = label
      const back = button('[' + label + '] ↩', () => {
        dom.dispatchEvent(new CustomEvent('md-back', { bubbles: true, detail: label }))
      })
      back.title = translate('md.back')
      header.append(back)
      if (canEdit) {
        const more = button('⋯', () => {
          dom.dispatchEvent(new CustomEvent('md-options', { bubbles: true, detail: label }))
        })
        more.setAttribute('aria-label', translate('md.more'))
        header.append(more)
      }
      return
    }
    dom.className = 'md-callout'
    dom.dataset.kind = kind
    dom.dataset.fold = fold
    dom.dataset.title = title
    const heading = document.createElement('span')
    heading.className = 'md-callout-title'
    heading.innerHTML = calloutIcon(kind)
    const labelText = document.createElement('span')
    labelText.textContent = title || kind
    heading.append(labelText)
    if (fold) {
      const toggle = button('', () => setOpen(dom.classList.contains('md-collapsed')))
      function setOpen(open: boolean) {
        dom.classList.toggle('md-collapsed', !open)
        toggle.setAttribute('aria-expanded', String(open))
      }
      toggle.innerHTML = calloutIcon('chevron')
      toggle.className = 'md-fold'
      toggle.setAttribute('aria-label', translate('md.fold'))
      setOpen(fold === '+')
      header.append(toggle)
      heading.onclick = () => toggle.click()
    }
    header.append(heading)
    if (canEdit) {
      const options = button('', () => {
        const pos = getPos()
        if (pos !== undefined) calloutDialog(view, pos)
      })
      options.innerHTML = calloutIcon('more')
      options.setAttribute('aria-label', translate('md.callouts'))
      header.append(options)
    }
  }
  render()
  return {
    dom, contentDOM,
    update(next) {
      if (next.type !== node.type) return false
      const changed = !node.sameMarkup(next)
      node = next
      if (changed) render()
      return true
    },
    stopEvent: event => header.contains(event.target as Node),
    ignoreMutation: mutation => mutation.type !== 'selection' && !contentDOM.contains(mutation.target),
  }
}
