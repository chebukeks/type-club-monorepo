import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { EditorState, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { schema } from '../schema'
import { spellcheckPlugin } from '../spellcheckPlugin'
import { spellcheckService } from '../spellcheckService'

function open(words = ["ошибкка ошибкка"]) {
  const doc = schema.node('doc', null, words.map(word => schema.node('paragraph', null, schema.text(word))))
  const view = {
    state: EditorState.create({ doc, plugins: [spellcheckPlugin] }),
    dispatch(tr: Transaction) { this.state = this.state.apply(tr) },
  }
  const plugin = spellcheckPlugin.spec.view!(view as EditorView)
  return {
    view,
    apply(tr: Transaction) {
      const previous = view.state
      view.dispatch(tr)
      plugin?.update?.(view as EditorView, previous)
    },
    close: () => plugin?.destroy?.(),
    errors: () => spellcheckPlugin.getState(view.state)!.find().length,
  }
}

afterEach(() => spellcheckService.setProvider(null))

test('rapidly closed tabs do not start a dictionary lookup', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const checkWords = t.mock.fn(() => [])
  spellcheckService.setProvider({ initialDelayMs: 200, checkWords })
  const tab = open()
  t.mock.timers.tick(150)
  tab.close()
  t.mock.timers.tick(500)
  assert.equal(checkWords.mock.callCount(), 0)
})

test('a settled tab marks each occurrence and reuses the dictionary on reopening', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const checkWords = t.mock.fn((words: string[]) => words)
  spellcheckService.setProvider({ initialDelayMs: 200, checkWords })
  for (let i = 0; i < 2; i++) {
    const tab = open()
    try {
      assert.equal(tab.errors(), 0)
      t.mock.timers.tick(200)
      await setImmediate()
      assert.equal(tab.errors(), 2)
    } finally { tab.close() }
  }
  assert.equal(checkWords.mock.callCount(), 1)
  assert.deepEqual(checkWords.mock.calls[0].arguments[0], ['ошибкка'])
})

test('an in-flight result cannot update a destroyed view', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  spellcheckService.setProvider({ checkWords: async words => words })
  const tab = open()
  t.mock.timers.tick(40)
  tab.close()
  await setImmediate()
  assert.equal(tab.errors(), 0)
})

test('edits check only affected text blocks and preserve mapped errors and dictionary updates', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  spellcheckService.setProvider({ checkWords: words => words.filter(word => word !== 'correct') })
  const tab = open(['mistakke', ...Array(100).fill('unchanged'), 'incorrect'])
  try {
    t.mock.timers.tick(40)
    await setImmediate()
    assert.equal(tab.errors(), 102)
    const lookup = t.mock.method(spellcheckService, 'isWordMisspelledCached')
    tab.apply(tab.view.state.tr.insertText('correct', 1, 9))
    tab.apply(tab.view.state.tr.insertText('!', 8))
    t.mock.timers.tick(350)
    await setImmediate()
    assert.equal(tab.errors(), 101)
    assert.deepEqual(lookup.mock.calls.map(call => call.arguments[0]), ['correct', 'correct'])
    const state = tab.view.state
    const full = state.apply(state.tr.setMeta('spellcheckRefresh', true))
    assert.deepEqual(spellcheckPlugin.getState(state)!.find(), spellcheckPlugin.getState(full)!.find())
    spellcheckService.addCustomWord('unchanged')
    t.mock.timers.tick(40)
    await setImmediate()
    assert.equal(tab.errors(), 1)
  } finally {
    tab.close()
    spellcheckService.removeCustomWord('unchanged')
  }
})

test('an edit during a lookup retains pending words and skips math and code', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finish!: (words: string[]) => void
  const checkWords = t.mock.fn((words: string[]) =>
    words.includes('first') && !finish ? new Promise<string[]>(resolve => { finish = resolve }) : words)
  spellcheckService.setProvider({ checkWords })
  const tab = open(['first', 'second'])
  try {
    t.mock.timers.tick(40)
    tab.apply(tab.view.state.tr.insertText('new', 8, 14))
    finish(['first', 'second'])
    await setImmediate()
    assert.equal(tab.errors(), 0)
    t.mock.timers.tick(350)
    await setImmediate()
    assert.equal(tab.errors(), 2)
    const end = tab.view.state.doc.content.size
    tab.apply(tab.view.state.tr.insert(end, [
      schema.node('code_block', null, schema.text('literal')),
      schema.node('math_block', null, schema.text('formula')),
    ]))
    t.mock.timers.tick(350)
    await setImmediate()
    assert.equal(tab.errors(), 2)
    assert.equal(checkWords.mock.callCount(), 2)
  } finally { tab.close() }
})
