// Run with node --import tsx from apps/desktop after npm run tauri:ui.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { schema } from 'prosemirror-schema-basic'
import { EditorState } from 'prosemirror-state'
import { spellcheckPlugin } from '../../../../packages/editor/src/editor/spellcheckPlugin.ts'
import { spellcheckService } from '../../../../packages/editor/src/editor/spellcheckService.ts'

const output = execFileSync('cargo', [
  'test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
  'spelling::tests::editor_batch', '--', '--nocapture',
], { encoding: 'utf8' })
const { words, errors } = JSON.parse(output.match(/EDITOR_BATCH=(.+)/)[1])
const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text(words.join(' ')))])
const state = EditorState.create({ doc, plugins: [spellcheckPlugin] })
spellcheckService.setProvider({ checkWords(batch) {
  assert.deepEqual(batch, words)
  return errors
} })
await spellcheckService.checkWords(words)
function marked() {
  const next = state.apply(state.tr.setMeta('spellcheckRefresh', true))
  return spellcheckPlugin.getState(next).find().map(({ from, to }) => doc.textBetween(from, to))
}
assert.deepEqual(marked(), errors)
spellcheckService.addCustomWord('Превет')
assert.deepEqual(marked(), errors.slice(1))
spellcheckService.setEnabled(false)
assert.deepEqual(marked(), [])
console.log('ProseMirror marked only the Rust errors, respected custom words and cleared marks when disabled')
