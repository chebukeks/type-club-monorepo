import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import nspell from 'nspell'
import ru from 'dictionary-ru'
import en from 'dictionary-en'
import { MODERN_WORDS } from '../../electron/modernWords.ts'
import { addRussianYoWords } from '../../electron/russianYoWords.ts'

const output = new URL('../../src-tauri/gen/spelling/', import.meta.url)
mkdirSync(output, { recursive: true })
// Cargo tracks these files by modification time. Avoid relinking on every dev launch.
function writeDictionary(name, data) {
  const file = new URL(name, output)
  if (!existsSync(file) || readFileSync(file, 'utf8') !== data) writeFileSync(file, data)
}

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
  writeDictionary(lang + '.json', JSON.stringify(rules))
  if (lang === 'en') {
    // SCOWL accepts additional spellings but never proposes replacements.
    writeDictionary('en-suggest.txt', words.join('\n'))
    for (const word of createRequire(import.meta.url)('an-array-of-english-words')) words.push(word)
  }
  writeDictionary(lang + '.txt', words.join('\n'))
}
