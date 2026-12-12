import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import nspell from 'nspell'
import ru from 'dictionary-ru'
import en from 'dictionary-en'
import { MODERN_WORDS } from '../../electron/modernWords.ts'
import { addRussianYoWords } from '../../electron/russianYoWords.ts'

const output = new URL('../../src-tauri/gen/spelling/', import.meta.url)
mkdirSync(output, { recursive: true })
for (const [lang, dictionary] of Object.entries({ ru, en })) {
  const spell = nspell(dictionary)
  if (lang === 'ru') addRussianYoWords(spell)
  for (const word of MODERN_WORDS) spell.add(word)
  // Expand Hunspell affixes once during the build. Only accept standalone forms.
  const words = Object.keys(spell.data).filter(word => spell.correct(word))
  if (lang === 'en') {
    for (const word of createRequire(import.meta.url)('an-array-of-english-words')) words.push(word)
  }
  writeFileSync(new URL(lang + '.txt', output), words.join('\n'))
  // The suggestion worker uses the original dictionaries, without SCOWL.
  for (const ext of ['aff', 'dic']) writeFileSync(new URL(lang + '.' + ext, output), dictionary[ext])
}
