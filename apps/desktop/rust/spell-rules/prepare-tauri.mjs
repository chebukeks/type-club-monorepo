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
  const excluded = spell.flags.NOSUGGEST
  const rules = {
    letters: spell.flags.TRY,
    keyboard: spell.flags.KEY,
    replacements: spell.replacementTable,
    excluded: excluded ? words.filter(word => spell.data[word].includes(excluded)) : [],
  }
  writeFileSync(new URL(lang + '.json', output), JSON.stringify(rules))
  if (lang === 'en') {
    // SCOWL accepts additional spellings but never proposes replacements.
    writeFileSync(new URL('en-suggest.txt', output), words.join('\n'))
    for (const word of createRequire(import.meta.url)('an-array-of-english-words')) words.push(word)
  }
  writeFileSync(new URL(lang + '.txt', output), words.join('\n'))
}
