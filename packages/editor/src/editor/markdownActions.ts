import { closeHistory } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { TextSelection, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { getTranslation, type TranslationKey } from '../i18n'
import { validLabel, callouts } from './extendedMarkdown'
import { parseMarkdown, serializeMarkdown } from './markdownConfig'
import { schema } from './schema'
import { enabled } from './autoformat'

export function translate(key: TranslationKey) {
  return getTranslation(document.documentElement.lang.startsWith('ru') ? 'ru' : 'en', key)
}

export function button(text: string, action: () => void) {
  const element = document.createElement('button')
  element.type = 'button'
  element.textContent = text
  element.onpointerdown = event => event.preventDefault()
  element.onclick = event => {
    event.stopPropagation()
    action()
  }
  return element
}

export function footnotes(doc: PMNode) {
  const definitions = new Map<string, { pos: number, text: string }>()
  const references = new Map<string, number[]>()
  let max = 0n
  doc.descendants((node, pos) => {
    if (node.type !== schema.nodes.footnote && node.type !== schema.nodes.footnote_ref) return
    const { label } = node.attrs
    if (node.type === schema.nodes.footnote) definitions.set(label, { pos, text: node.textBetween(0, node.content.size, ' ') })
    else {
      const positions = references.get(label) ?? []
      positions.push(pos)
      references.set(label, positions)
    }
    if (/^\d+$/.test(label)) {
      const current = BigInt(label)
      if (current > max) max = current
    }
  })
  return { definitions, references, next: String(max + 1n) }
}

export function insertFootnote(tr: Transaction, label: string) {
  const { definitions } = footnotes(tr.doc)
  if (!validLabel.test(label)) return false
  tr.replaceSelectionWith(schema.nodes.footnote_ref.create({ label }), false)
  if (definitions.has(label)) return true
  const pos = tr.doc.content.size
  tr.insert(pos, schema.nodes.footnote.create({ label }, schema.nodes.paragraph.create()))
  tr.setSelection(TextSelection.create(tr.doc, pos + 2))
  return true
}

export function renameFootnote(tr: Transaction, old: string, label: string) {
  const { definitions, references } = footnotes(tr.doc)
  if (!validLabel.test(label) || definitions.has(label) || references.has(label)) return false
  tr.doc.descendants((node, pos) => {
    if ((node.type === schema.nodes.footnote || node.type === schema.nodes.footnote_ref) && node.attrs.label === old) {
      tr.setNodeMarkup(pos, undefined, { label })
    }
  })
  return tr.docChanged
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

function dialog(view: EditorView, title: TranslationKey, fields: [TranslationKey, Field][], apply: () => string | void) {
  const modal = document.createElement('dialog')
  modal.className = 'md-dialog'
  const form = document.createElement('form')
  const heading = document.createElement('h3')
  heading.textContent = translate(title)
  form.append(heading)
  for (const [key, input] of fields) {
    const label = document.createElement('label')
    label.append(translate(key), input)
    form.append(label)
  }
  const error = document.createElement('div')
  error.setAttribute('role', 'alert')
  const footer = document.createElement('footer')
  const submit = button(translate('md.save'), () => form.requestSubmit())
  footer.append(button(translate('md.cancel'), () => modal.close()), submit)
  form.append(error, footer)
  modal.append(form)
  const initial = view.state.doc
  form.onsubmit = event => {
    event.preventDefault()
    if (view.isDestroyed || view.state.doc !== initial) {
      error.textContent = translate('md.conflict')
      return
    }
    const message = apply()
    if (message) error.textContent = message
    else modal.close()
  }
  modal.onkeydown = event => {
    event.stopPropagation()
    if (event.key === 'Enter' && (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      form.requestSubmit()
    }
  }
  const dismiss = () => modal.close()
  view.dom.addEventListener('md-destroy', dismiss)
  modal.onclose = () => {
    view.dom.removeEventListener('md-destroy', dismiss)
    modal.remove()
    if (!view.isDestroyed) view.focus()
  }
  document.body.append(modal)
  modal.showModal()
  fields[0][1].focus()
  if (fields[0][1] instanceof HTMLInputElement) fields[0][1].select()
  return { form, error, submit }
}

export function noteDialog(view: EditorView, from: number, to: number, old?: string, typed = '') {
  const input = document.createElement('input')
  const { definitions, next } = footnotes(view.state.doc)
  input.value = old || typed || (enabled('number') ? next : '')
  let selected = ''
  const { form, error, submit } = dialog(view, old ? 'md.rename' : 'md.newNote',
    [[old || !definitions.size ? 'md.label' : 'md.findNote', input]], () => {
      const tr = view.state.tr
      const label = selected || input.value.trim()
      if (label === old) return
      if (old) {
        if (!renameFootnote(tr, old, label)) return translate('md.invalid')
      } else {
        tr.setSelection(TextSelection.create(tr.doc, from, to))
        if (!insertFootnote(tr, label)) return translate('md.noNote')
      }
      view.dispatch(closeHistory(tr).scrollIntoView())
    })
  if (old || !definitions.size) return

  const list = document.createElement('div')
  list.className = 'md-note-results'
  error.before(list)
  let rows: HTMLButtonElement[] = []
  let active = -1
  function select(index: number) {
    active = index
    selected = rows[index]?.value || ''
    rows.forEach((row, i) => row.setAttribute('aria-pressed', String(i === index)))
    submit.textContent = translate(definitions.has(selected) ? 'md.reuse' : 'md.newNote')
    rows[index]?.scrollIntoView({ block: 'nearest' })
  }
  function search(query: string) {
    error.textContent = ''
    const term = query.toLowerCase()
    const matches = [...definitions].filter(([id, note]) =>
      id.toLowerCase().includes(term) || note.text.toLowerCase().includes(term))
    const exact = matches.findIndex(([id]) => id === query)
    function choice(id: string, text: string) {
      const row = button('', () => {
        selected = id
        form.requestSubmit()
      })
      row.value = id
      const mark = document.createElement('strong')
      mark.textContent = '[' + id + ']'
      const preview = document.createElement('span')
      preview.textContent = text
      row.append(mark, preview)
      return row
    }
    rows = matches.map(([id, note]) => choice(id, note.text))
    if (exact < 0 && validLabel.test(input.value.trim())) {
      const create = choice(input.value.trim(), translate('md.newNote'))
      if (!query || /^\d+$/.test(query)) rows.unshift(create)
      else rows.push(create)
    }
    list.replaceChildren(...rows)
    if (query && !rows.length) error.textContent = translate('md.noNote')
    select(exact >= 0 ? exact : input.value.trim() && rows.length ? 0 : -1)
  }
  input.oninput = () => search(input.value.trim())
  input.onkeydown = event => {
    if (!rows.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    select(event.key === 'ArrowDown' ? (active + 1) % rows.length : active <= 0 ? rows.length - 1 : active - 1)
  }
  search(typed)
}

export function calloutDialog(view: EditorView, pos: number) {
  const node = view.state.doc.nodeAt(pos)
  if (node?.type !== schema.nodes.callout) return
  const kind = document.createElement('select')
  for (const name of Object.keys(callouts)) kind.add(new Option(name, name))
  kind.value = node.attrs.kind
  const title = document.createElement('input')
  title.value = node.attrs.title
  const fold = document.createElement('select')
  fold.add(new Option(translate('md.fixed'), ''))
  fold.add(new Option(translate('md.open'), '+'))
  fold.add(new Option(translate('md.closed'), '-'))
  fold.value = node.attrs.fold
  dialog(view, 'md.callouts', [['md.type', kind], ['md.title', title], ['md.fold', fold]], () => {
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { kind: kind.value, title: title.value, fold: fold.value }))
  })
}

export function editMarkdown(view: EditorView, point?: { x: number, y: number } | null) {
  if (!view.editable || view.isDestroyed) return
  const found = point && view.posAtCoords({ left: point.x, top: point.y })
  const { doc, selection } = view.state
  const cursor = found ? doc.resolve(found.pos) : selection.$from
  let depth = cursor.depth
  for (let d = depth; d > 0; d--) {
    if (['callout', 'footnote', 'definition_list', 'table', 'bullet_list', 'ordered_list'].includes(cursor.node(d).type.name)) {
      depth = d
      break
    }
  }
  const from = depth ? cursor.before(depth) : found && found.inside >= 0 ? found.inside : cursor.pos
  const node = doc.nodeAt(from)
  if (!node?.isBlock) return
  sourceDialog(view, from, from + node.nodeSize, serializeMarkdown(schema.nodes.doc.create(null, node)))
}

export function sourceDialog(view: EditorView, from: number, to: number, source: string) {
  const input = document.createElement('textarea')
  input.rows = Math.min(16, Math.max(4, source.split('\n').length + 1))
  input.value = source
  input.spellcheck = false
  dialog(view, 'md.edit', [['md.source', input]], () => {
    if (!input.value.trim()) return translate('md.empty')
    if (input.value === source && from !== to && view.state.doc.nodeAt(from)?.isBlock) return
    const doc = parseMarkdown(input.value)
    if (doc.firstChild?.textContent.startsWith('CRITICAL PARSE ERROR:')) return translate('md.parseError')
    const tr = view.state.tr
    if (tr.doc.resolve(from).parent.inlineContent && doc.childCount === 1 && doc.firstChild?.type === schema.nodes.paragraph) {
      tr.replaceWith(from, to, doc.firstChild.content)
    } else {
      tr.replaceWith(from, to, doc.content)
    }
    view.dispatch(tr.scrollIntoView())
  })
}
