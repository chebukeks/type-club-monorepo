import { serializeMarkdown } from './markdownConfig'
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, TextSelection, type Command, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { toggleMark } from 'prosemirror-commands'
import { en, ru, type TranslationKey } from '../i18n'
import { schema } from './schema'
import { enabled, setOption } from './autoformat'
import { callouts, emojis } from './extendedMarkdown'
import { button, footnotes, noteDialog, sourceDialog, translate } from './markdownActions'
import { createEmptyTable, listAndQuoteActions } from './blockActions'
import { isInTable, setHeadingLevel } from './keymap'

type Choice = { text: string, run: () => void, keywords?: string, shortcut?: string }
type Binding = (id: string, event?: KeyboardEvent) => string | undefined
type Trigger = { mode: 'slash' | 'note' | 'emoji', query: string, from: number, to: number }

export function triggerAt(state: EditorState, allowLeadingSpace = false): Trigger | undefined {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.inlineContent || $from.parent.type.spec.code || $from.parent.type === schema.nodes.math_inline ||
      schema.marks.code.isInSet(state.storedMarks || $from.marks())) return
  const start = Math.max(0, $from.parentOffset - 256)
  const prefix = $from.parent.textBetween(start, $from.parentOffset, '', '\ufffc')
  // Start at a word boundary. Ignore dates, paths, URLs and escaped slashes.
  const slash = /(?:^|[\s([{«“„"'—\ufffc])(\/([^/\n\ufffc]*))$/.exec(prefix)
  if (slash && (allowLeadingSpace || !/^\s/.test(slash[2])) && (!start || slash[1].length < prefix.length) &&
      !schema.marks.link.isInSet(state.storedMarks || $from.marks())) {
    return { mode: 'slash', query: slash[2], from: $from.pos - slash[1].length, to: $from.pos }
  }
  const note = /(?<!\\)\[\^([^\s\[\]]*)$/.exec(prefix)
  if (note && enabled('notes')) return { mode: 'note', query: note[1], from: $from.pos - note[0].length, to: $from.pos }
  const emoji = /(?<!\\):([\w+-]{2,})$/.exec(prefix)
  if (emoji && enabled('emoji')) return { mode: 'emoji', query: emoji[1], from: $from.pos - emoji[0].length, to: $from.pos }
}

export function openInsertMenu(view: EditorView | null) {
  if (view?.editable && !view.isDestroyed) view.dom.dispatchEvent(new Event('md-insert'))
}

function choices(view: EditorView, trigger: Trigger, openEmoji: () => void, binding?: Binding): Choice[] {
  const { from, to, mode } = trigger
  const query = trigger.query.trim().toLowerCase()
  if (mode === 'emoji') {
    return Object.keys(emojis).filter(name => name.includes(query)).sort((a, b) =>
      Number(b.startsWith(query)) - Number(a.startsWith(query))).slice(0, 40).map(name => ({
        text: emojis[name] + '  :' + name + ':',
        run() { view.dispatch(view.state.tr.insertText(emojis[name], from, to).scrollIntoView()) },
      }))
  }
  if (mode === 'note') {
    const { definitions } = footnotes(view.state.doc)
    const result = Array.from(definitions, ([label, note]) => ({
      text: '[' + label + ']  ' + note.text.slice(0, 90),
      run() { view.dispatch(view.state.tr.replaceWith(from, to, schema.nodes.footnote_ref.create({ label })).scrollIntoView()) },
    })).filter(item => item.text.toLowerCase().includes(query))
    result.push({ text: '+ ' + translate('md.newNote'), run: () => noteDialog(view, from, to, undefined, trigger.query) })
    return result
  }

  const items: Choice[] = []
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  function add(key: TranslationKey, run: (() => void) | undefined, suffix = '', shortcut?: string) {
    if (!run) return
    items.push({ text: translate(key) + suffix, keywords: [en[key] + suffix, ru[key] + suffix].join(' '), run, shortcut })
  }
  function apply(command: Command) {
    if (!command(view.state)) return
    return () => {
      if (from !== to && trigger.mode === 'slash' && view.state.selection.empty) {
        view.dispatch(view.state.tr.delete(from, to))
      }
      command(view.state, view.dispatch, view)
    }
  }
  const { $from, $to } = view.state.selection
  const nodes = schema.nodes
  const parent = $from.parent
  const container = $from.depth ? $from.node(-1) : null
  const inlineOnly = isInTable(view.state) || parent.type === nodes.term
  function fits(type: PMNode['type']) {
    if (inlineOnly || !container || !$from.sameParent($to)) return false
    const index = $from.index(-1)
    return container.canReplaceWith(index, index + 1, type)
  }
  function block(node: PMNode) {
    if (!fits(node.type)) return
    return () => {
      const tr = view.state.tr
      const $from = tr.doc.resolve(from)
      const replaceParagraph = $from.parent.type === schema.nodes.paragraph && $from.start() === from && $from.end() === to
      const start = replaceParagraph ? $from.before() : from
      tr.replaceRangeWith(start, replaceParagraph ? $from.after() : to, node)
      const pos = tr.mapping.map(start, -1)
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size))))
      view.dispatch(tr.scrollIntoView())
    }
  }

  const inNote = Array.from({ length: $from.depth }, (_, i) => $from.node(i + 1)).some(n => n.type === nodes.footnote)
  if (!inNote) add('md.newNote', () => noteDialog(view, from, to))
  add('md.definition', block(nodes.definition_list.createAndFill()!))
  add('md.emoji', openEmoji)
  add('md.sup', apply(toggleMark(schema.marks.sup)), '', binding ? binding('sup') : mod + '+Shift+/')
  add('md.sub', apply(toggleMark(schema.marks.sub)), '', binding ? binding('sub') : mod + '+Shift+,')
  if (!inlineOnly) for (const action of listAndQuoteActions) {
    const shortcut = action.label === 'toolbar.quote' ? (binding ? binding('quote') : mod + '+Shift+.') : undefined
    add(action.label, apply(action.command), '', shortcut)
  }
  add('md.table', block(createEmptyTable(3, 3)))
  add('md.code', block(nodes.code_block.create()))
  add('md.html', block(nodes.code_block.create({ params: 'html', rawHtml: true },
    schema.text('<p align="center">HTML</p>'))))
  add('md.math', block(nodes.math_block.create()))
  add('md.diagram', block(nodes.code_block.create({ params: 'mermaid' }, schema.text('graph TD\n  A --> B'))))
  add('md.rule', block(nodes.horizontal_rule.create()))
  if (fits(nodes.image)) add('md.image', () => sourceDialog(view, from, to, '![](https://)'))
  add('md.link', () => sourceDialog(view, from, to, '[' + translate('md.link') + '](https://)'))
  if (fits(nodes.heading)) for (let level = 1; level <= 6; level++) {
    add('md.heading', apply(setHeadingLevel(level)), ' ' + level,
      binding ? binding('heading' + level) : mod + '+' + level)
  }
  for (const kind of Object.keys(callouts)) add('md.callouts', block(nodes.callout.createAndFill({ kind })!), ' · ' + kind)
  const words = query.split(/\s+/)
  return items.filter(item => words.every(word => item.keywords?.toLowerCase().includes(word)))
}

function position(menu: HTMLElement, rect: { left: number, top: number, bottom: number }) {
  const viewport = window.visualViewport
  const x = viewport?.offsetLeft || 0
  const y = viewport?.offsetTop || 0
  const bottom = y + (viewport?.height || innerHeight)
  const right = x + (viewport?.width || innerWidth)
  const below = bottom - rect.bottom
  const above = rect.top - y
  const up = below < 240 && above > below
  menu.style.maxHeight = Math.max(70, Math.min(320, (up ? above : below) - 16)) + 'px'
  menu.style.top = Math.max(y + 6, Math.min(bottom - menu.offsetHeight - 6, up ? rect.top - menu.offsetHeight - 5 : rect.bottom + 5)) + 'px'
  menu.style.left = Math.max(x + 6, Math.min(rect.left, right - menu.offsetWidth - 6)) + 'px'
}

function picker(view: EditorView, binding?: Binding) {
  const menu = document.createElement('div')
  menu.className = 'md-choices'
  const list = document.createElement('div')
  list.setAttribute('role', 'listbox')
  const search = document.createElement('input')
  search.placeholder = translate('md.search')
  search.setAttribute('aria-label', search.placeholder)
  let slash: Trigger | undefined
  let dismissed: number | undefined
  const hints = document.createElement('footer')
  function renderHints() {
    const label = (id: string, fallback: string) => binding?.(id) ?? fallback
    const move = [label('slashUp', '↑'), label('slashDown', '↓')].filter(Boolean).join(' ')
    const pick = [label('slashPick', 'Enter'), label('slashComplete', 'Tab')].filter(Boolean).join(' / ')
    hints.replaceChildren()
    for (const [keys, description] of [[move, 'md.move'], [pick, 'md.choose'], [label('slashClose', 'Esc'), 'md.cancel']] as const) {
      if (!keys) continue
      const hint = document.createElement('span')
      const kbd = document.createElement('kbd')
      kbd.textContent = keys
      hint.append(kbd, ' ' + translate(description))
      hints.append(hint)
    }
  }
  let selected = 0
  let items: Choice[] = []
  let anchor: () => { left: number, top: number, bottom: number }
  const place = () => { if (menu.isConnected) position(menu, anchor()) }
  const close = () => {
    slash = undefined
    menu.remove()
    items = []
    window.removeEventListener('scroll', place, true)
    window.visualViewport?.removeEventListener('resize', place)
    document.removeEventListener('pointerdown', outside, true)
  }
  const outside = (event: PointerEvent) => {
    if (!menu.contains(event.target as Node)) close()
  }
  function run(item: Choice) {
    close()
    view.focus()
    item.run()
  }
  function select(index: number) {
    if (!items.length) return
    selected = (index + items.length) % items.length
    Array.from(list.children).forEach((el, i) => el.setAttribute('aria-selected', String(i === selected)))
    const row = list.children[selected] as HTMLElement
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
    }
  }
  function key(event: KeyboardEvent) {
    if (!menu.isConnected || event.isComposing) return false
    const matches = (id: string, key: string) => {
      const match = slash ? binding?.(id, event) : undefined
      return match === undefined ? event.key === key && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey : !!match
    }
    if (slash?.query === '' && search.parentNode !== menu && matches('slashSpace', ' ')) {
      dismissed = slash.from
      close()
      view.focus()
      if (event.key === ' ' && !event.ctrlKey && !event.altKey && !event.metaKey) return false
    } else if (matches('slashClose', 'Escape')) {
      dismissed = slash?.from
      close()
      view.focus()
    } else if (items.length && matches('slashDown', 'ArrowDown')) select(selected + 1)
    else if (items.length && matches('slashUp', 'ArrowUp')) select(selected - 1)
    else if (items.length && (matches('slashPick', 'Enter') || (slash && matches('slashComplete', 'Tab')))) run(items[selected])
    else return false
    event.preventDefault()
    return true
  }
  search.onkeydown = event => {
    event.stopPropagation()
    key(event)
  }
  function render(options: Choice[], input = false) {
    items = options
    list.replaceChildren()
    if (!items.length && !input) return close()
    if (!items.length) list.textContent = translate('md.noResults')
    for (const item of items) {
      const row = button(item.text, () => run(item))
      row.setAttribute('role', 'option')
      if (item.shortcut) {
        const kbd = document.createElement('kbd')
        kbd.textContent = item.shortcut
        row.append(kbd)
      }
      list.append(row)
    }
    if (!input) menu.replaceChildren(list)
    else if (search.parentNode !== menu) menu.replaceChildren(search, list)
    if (slash) {
      renderHints()
      menu.append(hints)
    }
    else hints.remove()
    if (!menu.isConnected) document.body.append(menu)
    window.addEventListener('scroll', place, true)
    window.visualViewport?.addEventListener('resize', place)
    document.addEventListener('pointerdown', outside, true)
    list.scrollTop = 0
    place()
    select(0)
  }
  function show(trigger: Trigger, input = false) {
    slash = trigger.mode === 'slash' ? trigger : undefined
    anchor = () => view.coordsAtPos(trigger.to)
    const update = () => render(choices(view, trigger, () => show({ ...trigger, mode: 'emoji', query: '' }, true), binding), input)
    if (input) {
      search.value = ''
      search.oninput = () => {
        trigger.query = search.value
        update()
        search.focus({ preventScroll: true })
      }
    }
    update()
    if (input) search.focus({ preventScroll: true })
  }
  function options(label: string, target: HTMLElement, jump: () => void) {
    anchor = () => target.getBoundingClientRect()
    const definition = footnotes(view.state.doc).definitions.get(label)
    const actions: Choice[] = []
    if (definition) {
      actions.push({ text: translate('md.jump'), run: jump })
      actions.push({ text: translate('md.edit'), run() {
        const { pos } = definition
        const node = view.state.doc.nodeAt(pos)!
        sourceDialog(view, pos, pos + node.nodeSize, serializeMarkdown(schema.nodes.doc.create(null, node)))
      } })
    }
    render([
      ...actions,
      { text: translate('md.rename'), run: () => noteDialog(view, 0, 0, label) },
      { text: (enabled('number') ? '✓ ' : '') + translate('md.number'), run: () => setOption('number', !enabled('number')) },
    ])
  }
  function suggest(trigger?: Trigger) {
    if (trigger?.mode === 'slash' && dismissed === trigger.from) return
    dismissed = undefined
    if (trigger) show(trigger)
  }
  return { close, key, show, suggest, options }
}

function indexDocument(doc: PMNode) {
  const index = footnotes(doc)
  const decorations: Decoration[] = []
  index.references.forEach((positions, label) => {
    const title = index.definitions.get(label)?.text
    if (title) for (const pos of positions) decorations.push(Decoration.node(pos, pos + 1, { title }))
  })
  return { ...index, decorations: DecorationSet.create(doc, decorations) }
}

export function markdownMenu(canEdit: boolean, binding?: Binding) {
  let menu: ReturnType<typeof picker> | undefined
  let origin: number | undefined
  function navigate(view: EditorView, label: string, back: boolean) {
    const index = plugin.getState(view.state)!
    const refs = index.references.get(label)
    const pos = back ? (origin !== undefined && refs?.includes(origin) ? origin : refs?.[0]) : index.definitions.get(label)?.pos
    if (pos === undefined) return false
    const target = view.nodeDOM(pos) as HTMLElement | null
    if (!target) return false
    let folded = target.closest('.md-collapsed')
    while (folded) {
      folded.querySelector<HTMLButtonElement>(':scope > header .md-fold')?.click()
      folded = folded.parentElement?.closest('.md-collapsed') ?? null
    }
    if (canEdit) {
      const cursor = TextSelection.near(view.state.doc.resolve(pos + 1))
      view.dispatch(view.state.tr.setSelection(cursor))
      view.focus()
    }
    target.scrollIntoView({ block: 'center' })
    if (!canEdit) target.focus({ preventScroll: true })
    return true
  }
  const plugin: Plugin<ReturnType<typeof indexDocument>> = new Plugin({
    state: {
      init: (_, state) => indexDocument(state.doc),
      apply(tr, previous) {
        if (!tr.docChanged) return previous
        if (origin !== undefined) origin = tr.mapping.map(origin)
        return indexDocument(tr.doc)
      },
    },
    props: {
      decorations: state => plugin.getState(state)?.decorations,
      handleKeyDown(view, event) {
        if (menu?.key(event)) return true
        if (!canEdit || event.isComposing) return false
        const back = binding?.('noteBack', event) ?? (event.key === 'Enter' && event.shiftKey)
        if (!back && event.key !== 'Enter') return false
        const { $from, empty } = view.state.selection
        if (!empty) return false
        for (let d = $from.depth; d > 0; d--) {
          const node = $from.node(d)
          if (node.type === schema.nodes.footnote && back) return navigate(view, node.attrs.label, true)
          if (node.type === schema.nodes.term && event.key === 'Enter') {
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve($from.after(d)))).scrollIntoView())
            return true
          }
          if (node.type === schema.nodes.definition && event.key === 'Enter' && event.shiftKey) {
            const pos = $from.after(d)
            const tr = view.state.tr.insert(pos, schema.nodes.definition.createAndFill()!)
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 2)).scrollIntoView())
            return true
          }
        }
        return false
      },
      handleDOMEvents: {
        click(view, event) {
          const ref = (event.target as Element).closest<HTMLElement>('.md-ref')
          if (!ref) return false
          origin = view.posAtDOM(ref, 0)
          return navigate(view, ref.dataset.label!, false)
        },
        contextmenu(view, event) {
          const ref = (event.target as Element).closest<HTMLElement>('.md-ref, .md-note')
          if (!canEdit || !ref) return false
          event.preventDefault()
          event.stopPropagation()
          const label = ref.dataset.label!
          if (ref.classList.contains('md-ref')) origin = view.posAtDOM(ref, 0)
          menu?.options(label, ref, () => navigate(view, label, false))
          return true
        },
        keydown(view, event) {
          const target = event.target as HTMLElement
          if (target.classList.contains('md-ref') && event.key === 'Enter') {
            origin = view.posAtDOM(target, 0)
            return navigate(view, target.dataset.label!, false)
          }
          return false
        },
      },
    },
    view(view) {
      if (canEdit) menu = picker(view, binding)
      const insert = () => {
        const { from, to } = view.state.selection
        menu?.show({ mode: 'slash', query: '', from, to }, true)
      }
      const back = (event: Event) => navigate(view, (event as CustomEvent).detail, true)
      const options = (event: Event) => {
        const label = (event as CustomEvent).detail
        menu?.options(label, event.target as HTMLElement, () => navigate(view, label, false))
      }
      view.dom.addEventListener('md-insert', insert)
      view.dom.addEventListener('md-back', back)
      view.dom.addEventListener('md-options', options)
      return {
        update(current, previous) {
          if (!menu || (current.state.doc === previous.doc && current.state.selection.eq(previous.selection))) return
          menu.close()
          if (!current.hasFocus() || current.composing || current.state.doc === previous.doc) return
          const space = binding?.('slashSpace')
          menu.suggest(triggerAt(current.state, space !== undefined && space !== 'Space'))
        },
        destroy() {
          view.dom.dispatchEvent(new Event('md-destroy'))
          menu?.close()
          view.dom.removeEventListener('md-insert', insert)
          view.dom.removeEventListener('md-back', back)
          view.dom.removeEventListener('md-options', options)
        },
      }
    },
  })
  return plugin
}
