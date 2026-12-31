import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { DOMParser } from '@xmldom/xmldom'
import { EditorState, type Transaction } from 'prosemirror-state'
import type { Node as PMNode } from 'prosemirror-model'
import hljs from '../codeLanguages'
import { schema } from '../schema'
import { syntaxHighlightPlugin as plugin } from '../syntaxHighlightPlugin'

// Parse the real highlighter's nested spans in the Node test runner.
const original = globalThis.document
Object.defineProperty(globalThis, 'document', { configurable: true, value: {
  createElement: () => {
    const parser = new DOMParser()
    let root = parser.parseFromString('<div/>', 'text/html').documentElement!
    return {
      set innerHTML(html: string) {
        root = parser.parseFromString('<div>' + html + '</div>', 'text/html').documentElement!
      },
      get firstChild() { return root.firstChild },
    }
  },
} })
after(() => Object.defineProperty(globalThis, 'document', { configurable: true, value: original }))

const code = (params = 'js', text = 'const a = 1') => schema.node('code_block', { params }, schema.text(text))
const para = () => schema.node('paragraph', null, schema.text('abc'))
const create = (doc: PMNode) => EditorState.create({ doc, plugins: [plugin] })
const spans = (state: EditorState) => plugin.getState(state)!.find()

test('a single edit highlights only one of 100 code blocks and reuses unchanged tokens', t => {
  const calls = t.mock.method(hljs, 'highlight')
  const blocks = Array.from({ length: 100 }, () => code())
  let state = create(schema.node('doc', null, [para(), ...blocks]))
  assert.equal(calls.mock.callCount(), 100)
  assert.ok(spans(state).length >= 200)
  state = state.apply(state.tr.insertText('longer', 1))
  assert.equal(calls.mock.callCount(), 100)
  const pos = state.doc.firstChild!.nodeSize + 50 * blocks[0].nodeSize
  state = state.apply(state.tr.insertText('//', pos + 1))
  assert.equal(calls.mock.callCount(), 101)
  state = state.apply(state.tr.replaceWith(pos, pos + state.doc.child(51).nodeSize, blocks[50]))
  assert.equal(calls.mock.callCount(), 101)
  assert.deepEqual(spans(state), spans(create(state.doc)))
})

test('incremental spans match a fresh render through structural and language changes', () => {
  let state = create(schema.node('doc', null, [code(), para(), schema.node('blockquote', null, code('python', 'def f(): pass'))]))
  function apply(tr: Transaction) {
    state = state.apply(tr)
    const fresh = create(schema.nodeFromJSON(state.doc.toJSON()))
    assert.deepEqual(spans(state), spans(fresh))
  }
  apply(state.tr.setNodeAttribute(0, 'params', 'plain'))
  assert.equal(spans(state).some(d => d.from < state.doc.firstChild!.nodeSize), false)
  apply(state.tr.setNodeAttribute(0, 'params', 'javascript'))
  apply(state.tr.setNodeAttribute(0, 'params', 'unknown-language'))
  apply(state.tr.setNodeAttribute(0, 'params', 'js'))
  apply(state.tr.insertText('x', 2).insertText('y', state.doc.content.size - 1).insertText('/*', 1))
  apply(state.tr.split(5))
  apply(state.tr.join(state.doc.firstChild!.nodeSize))
  apply(state.tr.setNodeMarkup(0, schema.nodes.paragraph))
  apply(state.tr.setNodeMarkup(0, schema.nodes.code_block, { params: 'ts' }))
  apply(state.tr.delete(0, state.doc.firstChild!.nodeSize))
  apply(state.tr.replaceWith(0, state.doc.content.size, [code('js', 'const s = "😀 <&>"'), code('sql', 'SELECT 1')]))
  apply(state.tr.insertText('', 1, state.doc.firstChild!.nodeSize - 1))
  apply(state.tr.replaceWith(0, state.doc.content.size, para()))
  assert.equal(spans(state).length, 0)
})
