import assert from 'node:assert/strict'
import { it } from 'node:test'
import { EditorState, TextSelection } from 'prosemirror-state'
import { createEmptyTable, listAndQuoteActions, wrapInTaskList } from '../editor/blockActions'
import { parseMarkdown, serializeMarkdown } from '../editor/markdownConfig'
import { schema } from '../editor/schema'

it('keeps empty header and body cells through a Markdown round trip', () => {
  const table = createEmptyTable(3, 4)
  const doc = schema.nodes.doc.createChecked(null, table)
  doc.check()
  assert.equal(table.childCount, 3)
  table.forEach((row, _, index) => {
    assert.equal(row.childCount, 4)
    row.forEach(cell => {
      assert.equal(cell.type.name, index ? 'table_cell' : 'table_header')
      assert.equal(cell.firstChild?.type.name, 'paragraph')
      assert.equal(cell.firstChild?.content.size, 0)
    })
  })
  assert.ok(parseMarkdown(serializeMarkdown(doc)).eq(doc))
})

it('keeps the parent bullet unchanged when nesting a task', () => {
  const doc = parseMarkdown('- first\n- second')
  let state = EditorState.create({ doc, selection: TextSelection.atEnd(doc) })
  assert.ok(wrapInTaskList(state, tr => { state = state.apply(tr) }))
  const parent = state.doc.firstChild!.firstChild!
  assert.equal(parent.attrs.checked, null)
  assert.equal(parent.lastChild!.firstChild!.attrs.checked, false)
})

for (const { label, command } of listAndQuoteActions) {
  it(label + ' wraps an empty paragraph and selected paragraphs in one transaction', () => {
    for (const input of ['', 'first\n\nsecond']) {
      const doc = parseMarkdown(input)
      const selection = TextSelection.create(doc, 1, doc.content.size - 1)
      let state = EditorState.create({ doc, selection })
      let steps = 0
      assert.ok(command(state, tr => {
        state = state.apply(tr)
        steps++
      }))
      assert.equal(steps, 1)
      state.doc.check()
      assert.equal(state.doc.textContent, doc.textContent)
      const block = state.doc.firstChild!
      assert.equal(block.type.name, label === 'toolbar.quote' ? 'blockquote'
        : label === 'toolbar.orderedList' ? 'ordered_list' : 'bullet_list')
      assert.equal(block.childCount, doc.childCount)
      if (label !== 'toolbar.quote') {
        block.forEach(item => assert.equal(item.attrs.checked, label === 'toolbar.taskList' ? false : null))
      }
    }
  })
}
