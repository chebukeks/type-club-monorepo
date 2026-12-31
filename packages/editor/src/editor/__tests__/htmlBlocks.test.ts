import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { Slice } from 'prosemirror-model'
import * as Y from 'yjs'
import { parseMarkdown, serializeMarkdown } from '../markdownConfig'
import { seedYFragmentFromMarkdown, yFragmentToMarkdown } from '../collabSync'
import { pastePlugin } from '../pastePlugin'
import { htmlSourcePlugin } from '../htmlBlockView'

const logo = `<p align="center">
  <a href="https://example.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="dark.svg">
      <img alt="Logo" src="logo.svg" width="200">
    </picture>
  </a>
</p>`
const table = '<table>\n  <tr><td width="50%">A</td>\n\n  <td><h3>B</h3></td></tr>\n</table>'

test('README fragments survive Markdown and shared editing without code fences', () => {
  const source = [logo, '<h1 align="center">Title</h1>', '<br>', table,
    '<details><summary>More</summary>\n\n<div><div>Text</div></div>\n</details>',
    '<img\n  src="a.png"\n  alt="a">', '# Next'].join('\n\n')
  const doc = parseMarkdown(source)
  doc.check()
  assert.equal(doc.childCount, 7)
  for (let i = 0; i < 6; i++) assert.equal(doc.child(i).attrs.rawHtml, true)
  assert.equal(doc.lastChild?.type.name, 'heading')
  assert.equal(serializeMarkdown(doc), source)
  const shared = new Y.Doc().getXmlFragment('document')
  seedYFragmentFromMarkdown(source, shared)
  assert.equal(yFragmentToMarkdown(shared), source)
})

test('adjacent HTML blocks do not consume following Markdown or fenced examples', () => {
  const doc = parseMarkdown(logo + '\n' + table + '\n# Next\n\n```html\n' + logo + '\n```')
  assert.equal(doc.childCount, 4)
  assert.equal(doc.child(1).textContent, table)
  assert.equal(doc.child(2).type.name, 'heading')
  assert.equal(doc.child(3).attrs.rawHtml, false)
  assert.ok(serializeMarkdown(doc).endsWith('```html\n' + logo + '\n```'))
  assert.equal(parseMarkdown('Use <kbd>Ctrl</kbd> here').firstChild?.type.name, 'paragraph')
})

test('HTML starts collapsed and inline source edits persist', () => {
  let state = EditorState.create({ doc: parseMarkdown(logo + '\n\nNext'), plugins: [htmlSourcePlugin] })
  assert.equal(htmlSourcePlugin.getState(state), false)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)))
  assert.equal(htmlSourcePlugin.getState(state), true)
  const at = logo.indexOf('Logo') + 1
  state = state.apply(state.tr.insertText('New', at, at + 4))
  assert.equal(serializeMarkdown(state.doc), logo.replace('Logo', 'New') + '\n\nNext')
  state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)))
  assert.equal(htmlSourcePlugin.getState(state), false)
})

test('pasting literal HTML from a highlighted code viewer uses the plain source', () => {
  const paste = pastePlugin()
  let state = EditorState.create({ doc: parseMarkdown('') })
  const view = { get state() { return state }, dispatch(tr) { state = state.apply(tr) }, editable: true } as EditorView
  const event = { clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? logo : '<pre>highlighted</pre>' }, preventDefault() {} } as unknown as ClipboardEvent
  assert.ok(paste.props.handlePaste!.call(paste, view, event, Slice.empty))
  assert.ok(view.state.doc.firstChild?.attrs.rawHtml)
  assert.ok(serializeMarkdown(view.state.doc).startsWith(logo))
})
