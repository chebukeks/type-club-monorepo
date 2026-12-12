import { RUSSIAN_PRODUCTIVE_PREFIXES, RUSSIAN_NOUN_SUFFIXES } from './modernWords.ts'

// Return positions so the IPC response preserves whitespace, order and duplicates.
export function candidateIndexes(words: string[]): number[] {
  const result: number[] = []
  for (let i = 0; i < words.length; i++) {
    if (!words[i]) continue
    const word = words[i].trim()
    if (word.length <= 1) continue
    // 1. Игнорируем числа, спецсимволы, пути файлов, переменные и разметку
    if (/\d/.test(word) || /[._/\\:@#%&*~^|<>=+$]/.test(word)) continue
    if (/^[\d_#*`~+\-=\\/$@%^&()\[\]{}|<>]+$/.test(word)) continue

    // 2. Акронимы и аббревиатуры из заглавных букв (API, JSON, HTTP, URL, CSS, HTML, UI, UX, TS, JS, ID, AI, IT, PDF, SQL)
    if (/^[\p{Lu}]{2,}$/u.test(word)) {
      continue
    }

    // 3. Верблюжий регистр / идентификаторы (TypeScript, JavaScript, GitHub, VSCode, KaTeX, OpenAI, MarkdownEditor)
    if (/[a-z][A-Z]/.test(word) || /[а-яА-Яa-zA-Z][A-Z]/.test(word)) {
      continue
    }

    result.push(i)
  }
  return result
}

export function normalizeWords(words: string[]): string[] {
  return [...new Set(words.map(word => word.trim().toLowerCase()).filter(Boolean))]
}

export function suggestionLanguages(word: string, ru: boolean, en: boolean): string[] {
  if (!word.trim()) return []
  if (ru && /[\u0400-\u04FF]/u.test(word)) return ['ru']
  if (en && /[a-zA-Z]/.test(word)) return ['en']
  const result: string[] = []
  if (ru) result.push('ru')
  if (en) result.push('en')
  return result
}

export function uniqueSuggestions(words: string[]): string[] {
  return Array.from(new Set(words)).slice(0, 5)
}

export interface RussianForms {
  adjectives: string[]
  roots: string[]
  joins: number[]
}

// Only prepare candidates here. The caller checks them against the active dictionaries.
export function russianForms(lower: string): RussianForms {
  const adjectives = new Set<string>()
  const roots: string[] = []
  const joins: number[] = []
  for (const [ending, adjEnding] of RUSSIAN_NOUN_SUFFIXES) {
    if (lower.endsWith(ending)) {
      const stem = lower.slice(0, -ending.length)
      for (const suffix of [adjEnding, 'ный', 'нный', 'ий']) adjectives.add(stem + suffix)
    }
  }
  for (const prefix of RUSSIAN_PRODUCTIVE_PREFIXES) {
    if (lower.startsWith(prefix) && lower.length >= prefix.length + 3) {
      roots.push(lower.slice(prefix.length))
    }
  }
  if (lower.length >= 8) {
    for (let i = 3; i <= lower.length - 4; i++) {
      if (lower[i] === 'о' || lower[i] === 'е') joins.push(i)
    }
  }
  return { adjectives: [...adjectives], roots, joins }
}
