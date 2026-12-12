import { createRequire } from 'node:module'
import { MODERN_WORDS } from './modernWords.ts'
import { addRussianYoWords } from './russianYoWords.ts'
import * as original from './spellRules.ts'

const requireModule = createRequire(import.meta.url)
type Rules = typeof original
type Spell = ReturnType<typeof import('nspell')['default']>

function loadRules(): Rules {
  if (process.env.TYPE_CLUB_RUST_SPELL !== '1') return original
  try {
    const native: Rules = requireModule('../rust/spell-rules/index.cjs')
    function wrap<A extends unknown[], R>(fn: (...args: A) => R, fallback: (...args: A) => R) {
      return (...args: A) => {
        try {
          return fn(...args)
        } catch {
          // A Rust String cannot represent a lone UTF-16 surrogate.
          return fallback(...args)
        }
      }
    }
    return {
      candidateIndexes: wrap(native.candidateIndexes, original.candidateIndexes),
      normalizeWords: wrap(native.normalizeWords, original.normalizeWords),
      russianForms: wrap(native.russianForms, original.russianForms),
      suggestionLanguages: wrap(native.suggestionLanguages, original.suggestionLanguages),
      uniqueSuggestions: wrap(native.uniqueSuggestions, original.uniqueSuggestions),
    }
  } catch (error) {
    console.warn('Rust spell rules unavailable, using TypeScript', error)
    return original
  }
}

export async function loadSpellchecker() {
  const [{ default: nspell }, { default: dictRu }, { default: dictEn }] = await Promise.all([
    import('nspell'),
    import('dictionary-ru'),
    import('dictionary-en'),
  ])
  const ru = nspell(dictRu)
  addRussianYoWords(ru)
  const en = nspell(dictEn)
  for (const word of MODERN_WORDS) {
    ru.add(word)
    en.add(word)
  }
  let englishWords: string[] = []
  try {
    const words = requireModule('an-array-of-english-words')
    if (Array.isArray(words)) englishWords = words
  } catch (error) {
    console.error('[SPELLCHECK] Error loading extended english wordlist:', error)
  }
  return createSpellchecker(ru, en, new Set(englishWords))
}

function languages(enabled: string[]) {
  return {
    ru: enabled.some(lang => lang.toLowerCase().startsWith('ru')),
    en: enabled.some(lang => lang.toLowerCase().startsWith('en')),
  }
}

function createSpellchecker(spellRu: Spell, spellEn: Spell, englishWordsSet: Set<string>) {
  const rules = loadRules()
  let customWordsSet = new Set<string>()
  const addedHunspellWords = new WeakMap<Spell, Set<string>>()

  function syncCustomWords(words: string[]): void {
    customWordsSet = new Set(rules.normalizeWords(words))
    for (const spell of [spellRu, spellEn]) {
      const added = addedHunspellWords.get(spell) ?? new Set<string>()
      for (const word of added) {
        if (customWordsSet.has(word)) continue
        spell.remove(word)
        added.delete(word)
      }
      for (const word of customWordsSet) {
        if (added.has(word)) continue
        const { correct, forbidden } = spell.spell(word)
        if (correct || forbidden) continue
        // Track only words added by us so remove() keeps the base dictionary intact.
        spell.add(word)
        added.add(word)
      }
      addedHunspellWords.set(spell, added)
    }
  }

  function isWordValidInternal(word: string, checkRu: boolean, checkEn: boolean): boolean {
    if (!word) return true
    if (word.length <= 1) return true
    const lower = word.toLowerCase()

    if (customWordsSet.has(lower)) return true

    // Расширенный английский словарь SCOWL.
    if (checkEn && (englishWordsSet.has(lower) || englishWordsSet.has(word))) return true

    // Проверяем исходное написание и вариант в нижнем регистре.
    if (checkRu) {
      if (spellRu.correct(word) || spellRu.correct(lower)) return true
    }
    if (checkEn) {
      if (spellEn.correct(word) || spellEn.correct(lower)) return true
    }

    if (checkRu) {
      const { adjectives, roots, joins } = rules.russianForms(lower)
      if (adjectives.some(form => spellRu.correct(form))) return true
      if (roots.some(root => isWordValidInternal(root, checkRu, checkEn))) return true
      for (const i of joins) {
        const stem = lower.slice(0, i)
        if (['', 'ый', 'ий', 'а', 'ь', 'о', 'ный'].some(s => spellRu.correct(stem + s))
          && isWordValidInternal(lower.slice(i + 1), checkRu, checkEn)) return true
      }
    }

    // Дефисные слова и частицы.
    if (word.includes('-')) {
      const parts = word.split('-')
      const particles = ['то', 'либо', 'нибудь', 'ка', 'де', 'таки', 'с']

      // Суффиксальные частицы (-то, -либо, -нибудь, -ка, -де, -таки, -с)
      if (parts.length === 2 && particles.includes(parts[1].toLowerCase())) {
        if (isWordValidInternal(parts[0], checkRu, checkEn)) return true
      }

      // Префиксальные частицы (кое-, кой-)
      if (parts.length === 2 && (parts[0].toLowerCase() === 'кое' || parts[0].toLowerCase() === 'кой')) {
        if (isWordValidInternal(parts[1], checkRu, checkEn)) return true
      }

      // Приставка по- (по-русски, по-моему, по-прежнему)
      if (parts.length === 2 && parts[0].toLowerCase() === 'по') {
        const base = parts[1]
        if (
          isWordValidInternal(base, checkRu, checkEn) ||
          isWordValidInternal(base + 'й', checkRu, checkEn) ||
          isWordValidInternal(base + 'ый', checkRu, checkEn)
        ) {
          return true
        }
      }

      if (lower === 'из-за' || lower === 'из-под' || lower === 'всё-таки' || lower === 'все-таки') return true

      // Проверка составных слов через дефис: если обе части валидны, всё слово валидно
      if (parts.every((p) => p.length > 0 && isWordValidInternal(p, checkRu, checkEn))) {
        return true
      }
    }

    return false
  }

  function checkWords(words: string[], enabled: string[]): string[] {
    const { ru, en } = languages(enabled)
    const result: string[] = []
    const checked = new Map<string, boolean>()
    for (const i of rules.candidateIndexes(words)) {
      const word = words[i].trim()
      let correct = checked.get(word)
      if (correct === undefined) {
        correct = isWordValidInternal(word, ru, en)
        checked.set(word, correct)
      }
      if (!correct) result.push(words[i])
    }
    return result
  }

  function suggestions(rawWord: string, enabled: string[]): string[] {
    const word = rawWord.trim()
    const { ru, en } = languages(enabled)
    const options: string[] = []
    for (const lang of rules.suggestionLanguages(word, ru, en)) {
      const spell = lang === 'ru' ? spellRu : spellEn
      try {
        options.push(...spell.suggest(word))
      } catch { /* Continue with the next available dictionary. */ }
    }
    return rules.uniqueSuggestions(options)
  }

  return { checkWords, suggestions, syncCustomWords }
}
