import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { loadSpellchecker } from '../../electron/spellchecker.ts'
import { RUSSIAN_PRODUCTIVE_PREFIXES, RUSSIAN_NOUN_SUFFIXES } from '../../electron/modernWords.ts'
import * as shadow from './shadow/spell-rules.shadow.ts'

const words = ["","ё","ёж","ёлка","телефон","слово","превет","привет","превет","  превет  ","карова","красивость","неизвестностью","нейросеть","микромир","видеотекст","церковнославянский","вычислительность","кое-что","какой-то","скажи-ка","по-русски","по-моему","всё-таки","из-за","тест-слово","-ошипка","API","ФСБ","GitHub","user_name","x/y","1abc","UP","hello","helo","wurld","world","dictionary","type-club","Markdown","проверрка","мегаззз","палиндрром","  неизвестно  ","зззтест","йцукк","fooBar","word123","😀","по-прежнему","подъём","съёмка","интернет","во-первых"]
const both = ['ru-RU','en-US']
function exercise(engine) {
  const snapshot = []
  for (const languages of [both, ['RU'], ['en-GB'], []]) {
    snapshot.push(engine.checkWords(words, languages))
  }
  for(const word of ['превет','helo','   ','карова','wurld']) snapshot.push(engine.suggestions(word,both))
  for (const custom of [[' ЗЗЗтест ', 'зззтест', 'слово', 'hello'], []]) {
    engine.syncCustomWords(custom)
    snapshot.push(engine.checkWords(['зззтест', 'Зззтест', 'слово', 'hello'], both))
  }
  return snapshot
}

// Captured from the original IPC word checks and suggestion functions at 208c84c.
const expected = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))

test('ru/en checks, custom words and ordered suggestions match the original', async t => {
  const previous = process.env.TYPE_CLUB_RUST_SPELL
  t.after(() => {
    if (previous === undefined) delete process.env.TYPE_CLUB_RUST_SPELL
    else process.env.TYPE_CLUB_RUST_SPELL = previous
  })
  const binding = createRequire(import.meta.url)('./index.cjs')
  const methods = ['candidateIndexes', 'normalizeWords', 'russianForms', 'suggestionLanguages', 'uniqueSuggestions']
  const mocks = methods.map(name => t.mock.method(binding, name))
  for (const mode of ['0', '1']) {
    process.env.TYPE_CLUB_RUST_SPELL = mode
    const engine = await loadSpellchecker()
    assert.deepEqual(exercise(engine), expected)
    for (const mock of mocks) {
      assert.equal(mock.mock.callCount() > 0, mode === '1')
      assert.ok(mock.mock.calls.every(call => !call.error))
    }
    // The Rust binding rejects an unpaired surrogate. The whole batch must still be checked.
    assert.deepEqual(engine.checkWords(['API', 'x\ud800', ' привет '], []), ['x\ud800', ' привет '])
  }
})

test('all productive prefixes and noun endings agree with the source tables', () => {
  for (const prefix of RUSSIAN_PRODUCTIVE_PREFIXES) {
    for (const root of ['ёж', 'дом', '😀еон', 'программирование']) shadow.russianForms(prefix + root)
  }
  for (const [ending] of RUSSIAN_NOUN_SUFFIXES) shadow.russianForms('рад' + ending)
  shadow.candidateIndexes(words)
  shadow.normalizeWords(words)
  shadow.uniqueSuggestions(words)
  for (const word of words) shadow.suggestionLanguages(word, true, true)
  assert.ok(shadow.shadowStats.calls > 0)
  assert.equal(shadow.shadowStats.mismatches, 0)
})
