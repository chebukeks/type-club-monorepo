import type { Locale } from '@type-club/editor'

export type LocalizedReleaseNotes = Partial<Record<Locale, string[]>>

export function readReleaseNotes(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined

  const notes: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) continue
    const characters = Array.from(item.trim())
    notes.push(characters.length > 250 ? characters.slice(0, 249).join('') + '…' : characters.join(''))
    if (notes.length === 8) break
  }
  return notes.length ? notes : undefined
}

export function readLocalizedReleaseNotes(value: unknown): LocalizedReleaseNotes | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined

  const entries = value as Record<string, unknown>
  const en = readReleaseNotes(entries.en)
  const ru = readReleaseNotes(entries.ru)
  return en || ru ? { en, ru } : undefined
}

export function selectReleaseNotes(
  locale: Locale,
  translations?: LocalizedReleaseNotes,
  legacyNotes?: string[],
): string[] | undefined {
  return translations?.[locale] ?? translations?.en ?? legacyNotes
}
