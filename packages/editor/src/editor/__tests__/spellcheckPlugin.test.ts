import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { EditorState, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { schema } from '../schema'
import { spellcheckPlugin } from '../spellcheckPlugin'
import { spellcheckService } from '../spellcheckService'

function open() {
  const paragraph = schema.node('paragraph', null, schema.text('ошибкка ошибкка'))
  const doc = schema.node('doc', null, [paragraph])
  const view = {
    state: EditorState.create({ doc, plugins: [spellcheckPlugin] }),
    dispatch(tr: Transaction) { this.state = this.state.apply(tr) },
  }
  const plugin = spellcheckPlugin.spec.view!(view as EditorView)
  return {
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
