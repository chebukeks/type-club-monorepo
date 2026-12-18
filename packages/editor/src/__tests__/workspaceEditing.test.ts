import { handleSendKey } from '../sendKey'
import { clearInlineAction } from '../ContextPopup'
import type { EditorView } from 'prosemirror-view'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection } from 'prosemirror-state'
import { schema } from '../editor/schema'
import { formatSelection } from '../editor/keymap'
import { parseMarkdown, serializeMarkdown } from '../editor/markdownConfig'

test('selection becomes inline math or code and the caret exits the formatted range', () => {
  for (const kind of ['math', 'code'] as const) {
    const doc = parseMarkdown('a x+y b')
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, 3, 6) })
    assert.equal(formatSelection(kind)(state, tr => { state = state.apply(tr) }), true)
    assert.equal(state.selection.empty, true)
    assert.equal(state.selection.$from.parent.type.name, 'paragraph')
    assert.equal(state.selection.$from.nodeAfter?.text, ' b')
    assert.equal(state.doc.nodeAt(3)?.textContent, 'x+y')
    if (kind === 'math') assert.equal(state.doc.nodeAt(3)?.type.name, 'math_inline')
    else assert.equal(state.doc.nodeAt(3)?.marks[0].type.name, 'code')
    assert.equal(formatSelection(kind)(state), false)
  }
})

test('thread and multiline note survive markdown round trip', () => {
  const noteText = 'a > b & "quoted"\n\n<details> &quot;'
  const replies = encodeURIComponent(JSON.stringify([{ id: '1', user: 2, author: 'user', text: 'Ответ' }]))
  const note = schema.nodes.suggestion_note.create({ noteText, replies, noteId: 'n1' })
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text('test '), note]))
  const saved = parseMarkdown(serializeMarkdown(doc)).firstChild!.lastChild!
  assert.equal(saved.attrs.sugAuthorId, 0)
  assert.equal(saved.attrs.noteText, noteText)
  assert.equal(saved.attrs.replies, replies)
})

test('clear formatting uses the original click target and preserves suggestion marks', () => {
  const text = schema.text('word', [schema.marks.strong.create(), schema.marks.suggestion_insert.create()])
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, text))
  const state = EditorState.create({ doc })
  let result = doc
  const view = {
    state, editable: true, posAtCoords: () => ({ pos: 2 }),
    dispatch: (tr: typeof state.tr) => { result = tr.doc }, focus: () => {},
  } as unknown as EditorView
  const clear = clearInlineAction(view, { x: 20, y: 30 })
  assert.ok(clear)
  clear()
  assert.deepEqual(result.nodeAt(1)?.marks.map(m => m.type.name), ['suggestion_insert'])
})

test('Enter sends once, Shift+Enter and IME confirmation stay in the composer', () => {
  let sent = 0
  let prevented = 0
  const press = (options: Partial<KeyboardEvent>) => handleSendKey({
    key: 'Enter', preventDefault() { prevented++ }, stopPropagation() {}, ...options,
  } as KeyboardEvent, () => { sent++ })
  press({ shiftKey: true })
  press({ isComposing: true })
  press({ keyCode: 229 })
  press({ key: 'a' })
  assert.equal(prevented, 0)
  assert.equal(sent, 0)
  press({})
  press({ repeat: true })
  assert.equal(sent, 1)
  assert.equal(prevented, 2)
})
