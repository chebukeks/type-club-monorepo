import DOMPurify from 'dompurify'
import type { Node as PMNode } from 'prosemirror-model'
import { NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view'
import { button, translate } from './markdownActions'

type ResolveImage = (src: string) => string | Promise<string>
const editing = new PluginKey<boolean>('htmlSource')

function closeSource(view: EditorView) {
  const { state } = view
  if (!editing.getState(state)) return
  view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, state.selection.$from.before())))
}

function headerButton(label: string, path: string, action: () => void) {
  const control = button('', action)
  control.className = 'code-block-copy'
  control.title = label
  control.setAttribute('aria-label', label)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('width', '17')
  svg.setAttribute('height', '17')
  svg.setAttribute('viewBox', '0 0 24 24')
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  icon.setAttribute('d', path)
  icon.setAttribute('stroke', 'currentColor')
  icon.setAttribute('stroke-width', '2')
  icon.setAttribute('stroke-linecap', 'round')
  icon.setAttribute('stroke-linejoin', 'round')
  icon.setAttribute('fill', 'none')
  svg.append(icon)
  control.append(svg)
  return control
}

// The initial selection can already be in the first block on document load.
// Open only on interaction and keep all edits in ProseMirror's own history.
export const htmlSourcePlugin = new Plugin<boolean>({
  key: editing,
  state: {
    init: () => false,
    apply(tr, open, old, next) {
      const parent = next.selection.$from.parent
      return !!parent.attrs.rawHtml && (open || tr.selectionSet || parent !== old.selection.$from.parent)
    },
  },
  props: {
    decorations(state) {
      if (!editing.getState(state)) return null
      const { $from } = state.selection
      return DecorationSet.create(state.doc, [
        Decoration.node($from.before(), $from.after(), { class: 'html-editing' }),
      ])
    },
    handleKeyDown(view, event) {
      if (event.key !== 'Escape' || !editing.getState(view.state)) return false
      closeSource(view)
      return true
    },
  },
})

const tags = [
  'p', 'div', 'span', 'center', 'section', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'a', 'img', 'picture', 'source', 'figure', 'figcaption', 'sub', 'sup', 'br', 'hr',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'kbd', 'code', 'pre',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'details', 'summary',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
]

function safeUrl(value: string, image: boolean) {
  if (!value || /[\u0000-\u001f\\]/.test(value) || value.startsWith('//')) return false
  if (image && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value)) return true
  if (!image && /^mailto:/i.test(value)) return true
  return /^https?:\/\//i.test(value) || !/^[^/?#]*:/.test(value)
}

function render(source: string, preview: HTMLElement, resolve?: ResolveImage) {
  const fragment = DOMPurify.sanitize(source, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR: ['href', 'src', 'srcset', 'media', 'alt', 'title', 'align', 'valign',
      'width', 'height', 'rowspan', 'colspan', 'open', 'dir', 'lang', 'start'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
  if (!fragment) {
    preview.textContent = source
    return
  }
  for (const link of fragment.querySelectorAll('a')) {
    if (!safeUrl(link.getAttribute('href')?.trim() || '', false)) link.removeAttribute('href')
    link.rel = 'noopener noreferrer'
  }
  const dark = document.documentElement.matches('.dark, [data-theme="dark"]')
  for (const img of fragment.querySelectorAll('img')) {
    let src = img.getAttribute('src')?.trim() || ''
    // Use the app's color scheme and the same local-file resolver as Markdown images.
    const picture = img.closest('picture')
    for (const option of picture?.querySelectorAll('source') ?? []) {
      const media = option.getAttribute('media') || ''
      const scheme = /^\s*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)\s*$/i.exec(media)
      if (media && scheme?.[1].toLowerCase() !== (dark ? 'dark' : 'light')) continue
      const candidate = option.getAttribute('srcset')?.trim().split(/[\s,]/)[0]
      if (candidate && safeUrl(candidate, true)) { src = candidate; break }
    }
    img.removeAttribute('src')
    if (!safeUrl(src, true)) continue
    img.loading = 'lazy'
    img.referrerPolicy = 'no-referrer'
    const result = resolve?.(src) ?? src
    if (typeof result === 'string') img.src = result
    else void result.then(url => { if (url && preview.contains(img)) img.src = url }).catch(() => {})
  }
  // Never attach unprocessed source sets or media elements to the active document.
  for (const node of fragment.querySelectorAll('source')) node.remove()
  for (const node of fragment.querySelectorAll('[srcset]')) node.removeAttribute('srcset')
  for (const node of fragment.querySelectorAll('[src]:not(img)')) node.removeAttribute('src')
  preview.replaceChildren(fragment)
  if (!preview.textContent?.trim() && !preview.querySelector('img, br, hr, table')) {
    preview.textContent = 'HTML'
  }
}

export function htmlBlockView(node: PMNode, view: EditorView, getPos: () => number | undefined,
  editable: boolean, resolve?: ResolveImage): NodeView {
  const dom = document.createElement('div')
  dom.className = 'html-insertion'
  const pre = document.createElement('pre')
  const contentDOM = document.createElement('code')
  contentDOM.spellcheck = false
  contentDOM.className = 'code-block-content'
  contentDOM.setAttribute('autocapitalize', 'off')
  if (!editable) contentDOM.contentEditable = 'false'
  pre.append(contentDOM)
  const preview = document.createElement('div')
  preview.className = 'html-preview'
  preview.contentEditable = 'false'
  dom.append(pre, preview)
  let statusTimer: ReturnType<typeof setTimeout> | undefined
  const header = document.createElement('div')
  if (editable) {
    header.className = 'code-block-header'
    header.contentEditable = 'false'
    const label = document.createElement('span')
    label.className = 'code-block-lang'
    label.textContent = 'HTML'
    const status = document.createElement('span')
    status.className = 'html-copy-status'
    status.setAttribute('role', 'status')
    const copy = headerButton(translate('editor.html.copy'),
      'M9 9h12v12H9z M5 15H3V3h12v2', async () => {
        try {
          await navigator.clipboard.writeText(node.textContent)
          status.textContent = translate('common.copied')
        } catch {
          status.textContent = translate('editor.math.copyFailed')
        }
        clearTimeout(statusTimer)
        statusTimer = setTimeout(() => { status.textContent = '' }, 1800)
      })
    const done = headerButton(translate('editor.html.done'), 'M4 12l5 5L20 6', () => {
      closeSource(view)
      view.focus()
    })
    header.append(label, status, copy, done)
    dom.prepend(header)
    preview.classList.add('editable')
    preview.title = translate('editor.html.edit')
    preview.onmousedown = event => {
      if (!(event.target as Element).closest('summary')) event.preventDefault()
    }
    preview.onclick = event => {
      const target = event.target as Element
      if (target.closest('summary') || ((event.ctrlKey || event.metaKey) && target.closest('a'))) return
      event.preventDefault()
      const pos = getPos()
      if (pos == null || view.isDestroyed) return
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)).scrollIntoView())
      view.focus()
    }
  }
  if (!editable && view.editable) {
    preview.onclick = event => {
      if (!event.ctrlKey && !event.metaKey && (event.target as Element).closest('a')) event.preventDefault()
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const refresh = () => render(node.textContent, preview, resolve)
  const theme = new MutationObserver(refresh)
  const draw = () => {
    theme.disconnect()
    if (/<picture\b/i.test(node.textContent)) {
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    }
    refresh()
  }
  draw()
  if (resolve) window.addEventListener('sync-images-ready', refresh)
  return {
    dom, contentDOM,
    update(next) {
      if (next.type !== node.type || !next.attrs.rawHtml) return false
      if (node.textContent !== next.textContent) {
        clearTimeout(timer)
        timer = setTimeout(draw, 120)
      }
      node = next
      return true
    },
    ignoreMutation: mutation => !contentDOM.contains(mutation.target),
    stopEvent: event => header.contains(event.target as Node) ||
      (event.type !== 'click' && preview.contains(event.target as Node)),
    destroy() {
      clearTimeout(statusTimer)
      clearTimeout(timer)
      theme.disconnect()
      window.removeEventListener('sync-images-ready', refresh)
    },
  }
}
