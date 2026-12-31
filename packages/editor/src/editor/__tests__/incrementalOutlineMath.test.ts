import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState, TextSelection } from 'prosemirror-state'
import { contentsEntries, outlineNodes } from '../documentTools'
import { mathActivePlugin } from '../mathActivePlugin'
import { schema } from '../schema'

test('cached headings and suggestions keep document positions after preceding edits', () => {
  const heading = schema.node('heading', { level: 2 }, schema.text('Title'))
  const inserted = schema.text('added', [schema.mark('suggestion_insert')])
  const paragraph = schema.node('paragraph', null, [inserted, schema.text(' gap '), inserted])
  const doc = schema.node('doc', null, [schema.node('paragraph'), heading, paragraph, heading])
  const nodes = outlineNodes(doc)
  assert.equal(outlineNodes(doc), nodes)
  assert.deepEqual(nodes.map(item => item.node), [heading, inserted, inserted, heading])
  const next = EditorState.create({ doc }).tr.insertText('abc', 1).doc
  assert.deepEqual(contentsEntries(next).map(item => item.anchor), ['title', 'title-1'])
  outlineNodes(next).forEach(({ node, pos }, index) => {
    assert.equal(pos, nodes[index].pos + 3)
    assert.equal(next.nodeAt(pos), node)
  })
})

test('cursor moves reuse math decorations and local edits match a full rebuild', () => {
  const formula = schema.node('math_inline', null, schema.text('ab'))
  const row = schema.node('paragraph', null, [schema.text('text'), formula])
  const doc = schema.node('doc', null, [row, row])
  let state = EditorState.create({ doc, plugins: [mathActivePlugin] })
  const decos = () => mathActivePlugin.getState(state)!
  const initial = decos()
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, 2)))
  assert.equal(decos(), initial)
  const positions = () => decos().find().map(d => [d.from, d.to, d.spec.key])
  const check = () => {
    const mapped = positions()
    state = state.apply(state.tr.setMeta('forceUpdate', true))
    assert.deepEqual(mapped, positions())
  }
  state = state.apply(state.tr.insertText('++', 2))
  check()
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 8)))
  check()
  state = state.apply(state.tr.delete(1, 11))
  check()
})
