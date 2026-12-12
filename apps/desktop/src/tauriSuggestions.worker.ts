import nspell from 'nspell'
import { addRussianYoWords } from '../electron/russianYoWords.ts'
import { MODERN_WORDS } from '../electron/modernWords.ts'
import { normalizeWords, suggestionLanguages, uniqueSuggestions } from '../electron/spellRules.ts'
import ruAff from '../src-tauri/gen/spelling/ru.aff?raw'
import ruDic from '../src-tauri/gen/spelling/ru.dic?raw'
import enAff from '../src-tauri/gen/spelling/en.aff?raw'
import enDic from '../src-tauri/gen/spelling/en.dic?raw'

function createDictionary(lang: string) {
  const spell = lang === 'ru' ? nspell(ruAff, ruDic) : nspell(enAff, enDic)
  if (lang === 'ru') addRussianYoWords(spell)
  for (const word of MODERN_WORDS) spell.add(word)
  return spell
}

const dictionaries = new Map<string, ReturnType<typeof createDictionary>>()
self.onmessage = ({ data }: MessageEvent<{ id: number; word: string; languages: string[]; custom: string[] }>) => {
  const { id, languages, custom } = data
  const word = data.word.trim()
  const enabled = (prefix: string) => languages.some(lang => lang.toLowerCase().startsWith(prefix))
  const results: string[] = []
  for (const lang of suggestionLanguages(word, enabled('ru'), enabled('en'))) {
    const spell = dictionaries.get(lang) ?? createDictionary(lang)
    dictionaries.set(lang, spell)
    const added: string[] = []
    try {
      for (const entry of normalizeWords(custom)) {
        const { correct, forbidden } = spell.spell(entry)
        if (!correct && !forbidden) {
          spell.add(entry)
          added.push(entry)
        }
      }
      results.push(...spell.suggest(word))
    } finally {
      for (const entry of added) spell.remove(entry)
    }
  }
  self.postMessage({ id, suggestions: uniqueSuggestions(results) })
}
