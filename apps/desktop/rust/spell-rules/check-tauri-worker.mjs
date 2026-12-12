// Exercise the actual Vite bundle with the worker messaging API and no Node globals.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const assets = new URL('../../dist-tauri/assets/', import.meta.url)
const bundle = readdirSync(assets).find(name => /^tauriSuggestions\.worker-.*\.js$/.test(name))
assert.ok(bundle, 'Build the Tauri UI first')
const expected = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
let response
const self = { postMessage(value) { response = structuredClone(value) } }
runInNewContext(readFileSync(new URL(bundle, assets), 'utf8'), { self })
function query(word, custom = [], languages = ['ru-RU', 'en-US']) {
  response = null
  self.onmessage({ data: { id: 1, word, languages, custom } })
  assert.equal(response.id, 1)
  return response.suggestions
}
for (const [i, word] of ['превет', 'helo', '   ', 'карова', 'wurld'].entries()) {
  assert.deepEqual(query(word), expected[i + 4])
}
assert.deepEqual(query('превет', ['Превет']), [])
assert.deepEqual(query('превет'), expected[4])
assert.deepEqual(query('helo', [], []), [])
console.log('Tauri worker matched Electron suggestions and restored its base dictionaries')
