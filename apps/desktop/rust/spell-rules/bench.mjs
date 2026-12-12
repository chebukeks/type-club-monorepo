// Run in a fresh Node process for each mode to isolate dictionary memory.
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'
import { loadSpellchecker } from '../../electron/spellchecker.ts'

const require = createRequire(import.meta.url)
const native = process.env.TYPE_CLUB_RUST_SPELL === '1'
if (native) require.resolve('./index.cjs')
const start = performance.now()
const engine = await loadSpellchecker()
engine.syncCustomWords([])
const startup = performance.now() - start
const english = require('an-array-of-english-words')
const words = []
for (let i = 0; i < 500; i++) {
  const part = String.fromCharCode(1072 + Math.floor(i / 32), 1072 + i % 32)
  words.push(english[i * 100], 'опечтка' + part, 'слово', 'file_' + i)
}
const languages = ['ru-RU', 'en-US']
const times = []
let errors
for (let i = 0; i < 35; i++) {
  const t = performance.now()
  errors = engine.checkWords(words, languages).length
  if (i >= 5) times.push(performance.now() - t)
}
times.sort((a, b) => a - b)
console.log(JSON.stringify({
  mode: native ? 'rust' : 'ts', words: words.length, errors,
  startupMs: Math.round(startup), medianMs: (times[14] + times[15]) / 2,
  peakRSSMiB: Math.round(process.resourceUsage().maxRSS / 1024),
}))
