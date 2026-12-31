import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { footnotes, insertFootnote, renameFootnote } from '../markdownActions'
import { getInputRulesPlugin } from '../inputRules'
import { triggerAt } from '../markdownMenu'
import { undoCommand } from '../keymap'
import { pastePlugin } from '../pastePlugin'
import { Slice } from 'prosemirror-model'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as Y from 'yjs'
import { seedYFragmentFromMarkdown, yFragmentToMarkdown } from '../collabSync'
import { generateExportHtml, parseMarkdown, serializeMarkdown } from '../markdownConfig'
import { callouts } from '../extendedMarkdown'

const sample = readFileSync(new URL('../../__tests__/markdown-editor-examples.md', import.meta.url), 'utf8')

test('extended document survives Markdown and Yjs round trips', () => {
  const doc = parseMarkdown(sample)
  doc.check()
  const output = serializeMarkdown(doc)
  const copy = parseMarkdown(output)
  assert.deepEqual(copy.toJSON(), doc.toJSON())
  const fragment = new Y.Doc().getXmlFragment('document')
  seedYFragmentFromMarkdown(sample, fragment)
  assert.equal(yFragmentToMarkdown(fragment), output)
  assert.match(output, /H~2~O :rocket: \[\^7\]/)
  assert.match(output, /- \[x\] Проверить/)
  assert.match(output, /!\[Значок Type Club\]\(data:image\/png/)
  assert.doesNotMatch(output, /CRITICAL PARSE ERROR/)
})

test('export contains every callout kind, links, literal code and inline formatting', () => {
  for (const theme of ['dark', 'light'] as const) {
    const html = generateExportHtml(sample, theme)
    assert.equal(html.match(/<svg class="md-icon md-icon-kind"/g)?.length, 12)
    assert.equal(html.match(/<svg class="md-icon md-icon-chevron"/g)?.length, 2)
    assert.match(html, /stroke="currentColor"/)
    for (const kind of Object.keys(callouts)) assert.ok(html.includes('data-kind="' + kind + '"'))
    assert.match(html, /<details [^>]+ open>/)
    assert.match(html, /<dt>Markdown<\/dt>/)
    assert.match(html, /H<sub>2<\/sub>O/)
    assert.match(html, /X<sup>2<\/sup>/)
    assert.match(html, /🚀/)
    assert.match(html, /href="#fn-1"/)
    assert.match(html, /<code>\[\^7\] :rocket: X\^2\^<\/code>/)
    assert.match(html, /id="1-стилизация-текста-и-инлайны"/)
  }
})

test('escaped and incomplete syntax stays literal after save', () => {
  const source = '\\[^1\\] \\:rocket: X\\^2^ H\\~2~O [^broken :unknown: ~~gone~~'
  const doc = parseMarkdown(source)
  assert.equal(doc.textContent, '[^1] :rocket: X^2^ H~2~O [^broken :unknown: gone')
  assert.ok(parseMarkdown(serializeMarkdown(doc)).eq(doc))
})

function inputView(source = '') {
  const rules = getInputRulesPlugin()
  const paste = pastePlugin()
  const doc = parseMarkdown(source)
  let state = EditorState.create({ doc, plugins: [rules, paste], selection: TextSelection.atEnd(doc) })
  const dispatch = (tr: Transaction) => { state = state.apply(tr) }
  const view = { get state() { return state }, dispatch, editable: true, composing: false } as EditorView
  function type(text: string) {
    for (const char of text) {
      const { from, to } = state.selection
      const direct = () => state.tr.insertText(char)
      if (!rules.props.handleTextInput!.call(rules, view, from, to, char, direct)) dispatch(direct())
    }
  }
  return { view, type, paste }
}

test('numbers only suggest the next unused numeric label and never renumber earlier notes', () => {
  const doc = parseMarkdown('A[^1] B[^7] C[^книга] D[^1] :100:\n\n[^1]: One\n\n[^7]: Seven\n\n[^книга]: Title')
  const state = EditorState.create({ doc })
  assert.equal(footnotes(doc).next, '8')
  const tr = state.tr
  assert.ok(insertFootnote(tr, '8'))
  assert.equal(tr.selection.$from.node(-1).type.name, 'footnote')
  tr.insertText('New')
  assert.equal(footnotes(tr.doc).definitions.get('8')?.text, 'New')
  tr.setSelection(state.selection.map(tr.doc, tr.mapping))
  const before = tr.selection.from
  assert.ok(insertFootnote(tr, '7'))
  assert.equal(tr.selection.from, before + 1)
  assert.equal(footnotes(tr.doc).references.get('7')?.length, 2)
  assert.equal(footnotes(tr.doc).definitions.get('7')?.text, 'Seven')
  assert.ok(!renameFootnote(tr, '1', '7'))
  assert.ok(renameFootnote(tr, '1', 'источник'))
  assert.equal(footnotes(tr.doc).references.get('источник')?.length, 2)
  assert.equal(footnotes(tr.doc).definitions.get('источник')?.text, 'One')
  assert.match(serializeMarkdown(tr.doc), /\[\^7\]: Seven/)
  assert.match(serializeMarkdown(tr.doc), /\[\^книга\]: Title/)
  assert.ok(parseMarkdown(serializeMarkdown(tr.doc)).eq(tr.doc))
})

test('autocomplete is scoped to the current token and suppressed inside code', () => {
  for (const [prefix, mode] of [['/табл', 'slash'], ['text :ro', 'emoji'], ['text [^', 'note']]) {
    const { view, type } = inputView()
    type(prefix)
    assert.equal(triggerAt(view.state)?.mode, mode)
  }
  const { view, type } = inputView('\x60\x60\x60js\nx\n\x60\x60\x60')
  type(' :rocket: [^')
  assert.equal(triggerAt(view.state), undefined)
  assert.equal(view.state.doc.textContent, 'x :rocket: [^')
})

test('one undo restores the input that triggered automatic formatting', () => {
  for (const text of ['# ', '- ', '**bold**', ':rocket:', 'H~2~', 'X^2^', '[^abc]', '==text==', '$']) {
    const { view, type } = inputView()
    type(text)
    assert.ok(undoCommand(view.state, view.dispatch), text)
    assert.equal(view.state.doc.textContent, text)
  }
})

test('typed callouts and definitions use structural nodes', () => {
  const { view, type } = inputView()
  type('> [!TIP]+ message')
  assert.equal(view.state.doc.firstChild?.attrs.fold, '+')
  assert.equal(serializeMarkdown(view.state.doc), '> [!TIP]+\n> message')
  const note = inputView()
  note.type('[^source]: Details')
  assert.equal(note.view.state.doc.firstChild?.type.name, 'footnote')
  assert.equal(serializeMarkdown(note.view.state.doc), '[^source]: Details')
})

test('multiple paragraphs in a note, nested lists, table alignment and cell line breaks survive', () => {
  for (const source of [
    '[^name]: First\n\n    Second\n\n    - A\n    - B',
    '> [!WARNING]- Title\n> - **A**\n> - B\n>\n> > [!TIP]+\n> > Detail',
    '| A | B |\n|:---|---:|\n| H~2~O<br>Text | [^one] :rocket: |',
    'Name\n: first\n: second\n\nOther\n: more',
    'X^two\\ words^ and H~two\\ words~',
  ]) {
    const doc = parseMarkdown(source)
    doc.check()
    const result = serializeMarkdown(doc)
    assert.ok(!result.includes('CRITICAL PARSE ERROR'))
    assert.deepEqual(parseMarkdown(result).toJSON(), doc.toJSON(), result)
  }
})

test('paste shortcut bypasses Markdown without affecting the next ordinary paste', () => {
  const { view, paste } = inputView()
  const source = '**text** H~2~O :rocket:'
  const event = { clipboardData: { files: [], items: [], getData: (type: string) => type === 'text/plain' ? source : '' } } as unknown as ClipboardEvent
  paste.props.handleDOMEvents!.keydown!.call(paste, view, { code: 'KeyV', ctrlKey: true, shiftKey: true } as KeyboardEvent)
  assert.ok(paste.props.handlePaste!.call(paste, view, event, Slice.empty))
  assert.equal(view.state.doc.textContent, source)
  assert.ok(paste.props.handlePaste!.call(paste, view, event, Slice.empty))
  assert.ok(view.state.doc.lastChild!.lastChild!.type.name === 'shortcode')
})

test('two Yjs clients preserve concurrent edits to different definitions', () => {
  const first = new Y.Doc()
  const second = new Y.Doc()
  const root = first.getXmlFragment('document')
  seedYFragmentFromMarkdown('A[^1] B[^7]\n\n[^1]: One\n\n[^7]: Seven', root)
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first))
  const other = second.getXmlFragment('document')
  function edit(fragment: Y.XmlFragment, index: number, suffix: string) {
    const note = fragment.get(index) as Y.XmlElement
    const paragraph = note.get(0) as Y.XmlElement
    const text = paragraph.get(0) as Y.XmlText
    text.insert(text.length, suffix)
  }
  edit(root, 1, ' first')
  edit(other, 2, ' second')
  Y.applyUpdate(first, Y.encodeStateAsUpdate(second))
  Y.applyUpdate(second, Y.encodeStateAsUpdate(first))
  assert.equal(yFragmentToMarkdown(root), yFragmentToMarkdown(other))
  assert.equal(yFragmentToMarkdown(root), 'A[^1] B[^7]\n\n[^1]: One first\n\n[^7]: Seven second')
})

test('pasting the whole example keeps escaped references literal and includes every block', () => {
  const { view, paste } = inputView()
  const event = { clipboardData: { files: [], items: [], getData: (type: string) => type === 'text/plain' ? sample : '' } } as unknown as ClipboardEvent
  assert.ok(paste.props.handlePaste!.call(paste, view, event, Slice.empty))
  assert.ok(view.state.doc.eq(parseMarkdown(sample)))
})

test('links and footnotes coexist in HTML without shadowing Markdown reference data', () => {
  const html = generateExportHtml('[Docs][url] [^first]\n\n[url]: https://example.com\n\n[^first]: Source')
  assert.match(html, /href="https:\/\/example.com"/)
  assert.match(html, /title="Source"/)
})

test('data URI examples remain intact inside code and image titles survive', () => {
  const source = '\x60data:image/png;base64,AAAA\x60\n\n![alt](data:image/png;base64,BBBB "title")'
  assert.equal(serializeMarkdown(parseMarkdown(source)), source)
})

test('slash commands only replace their own token inside prose', () => {
  for (const prefix of ['Внутри абзаца /табл', 'Text (/heading 2', 'Long '.repeat(65) + '/']) {
    const { view, type } = inputView()
    type(prefix)
    const trigger = triggerAt(view.state)!
    assert.equal(trigger.mode, 'slash')
    assert.equal(trigger.from, prefix.lastIndexOf('/') + 1)
    assert.equal(trigger.query, prefix.slice(prefix.lastIndexOf('/') + 1))
  }
  const remapped = inputView()
  remapped.type('/ ')
  assert.equal(triggerAt(remapped.view.state, true)?.mode, 'slash')
  for (const text of ['/ ', 'Text / abc', 'https://host/path', '12/03', 'C:/test', 'word\\/']) {
    const { view, type } = inputView()
    type(text)
    assert.equal(triggerAt(view.state), undefined)
  }
})
