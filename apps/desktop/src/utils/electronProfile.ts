import { BUILTIN_THEMES, parseSingleTheme } from './themePresets'
import { isCommandBinding, shortcutIds } from './shortcuts'
import type { AppTheme } from '../types'

type Settings = Record<string, unknown>
const object = (v: unknown): Settings => v && typeof v === 'object' && !Array.isArray(v) ? v as Settings : {}
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter(s => typeof s === 'string' && s.trim()) : []

// Rust has already checked scalar preferences. Validate nested fields against
// the same rules as the theme and keyboard editors before saving them.
export function mergeElectronProfile(current: Settings, source: Settings): Settings {
  const next = { ...current }
  for (const key of ['autosave', 'spellcheck', 'showStats', 'typewriterMode', 'showEmptyFolders',
    'sidebarOpen', 'tabBarOpen', 'isPinnedLocalCollapsed', 'theme', 'language', 'tocLayoutMode',
    'statsLayoutMode', 'focusMode', 'editorMode', 'sidebarWidth', 'textZoom', 'documentZoom']) {
    if (!(key in current) && key in source) next[key] = source[key]
  }
  const themes = Array.isArray(current.customThemes) ? [...current.customThemes] as AppTheme[] : []
  const ids = new Set([...BUILTIN_THEMES, ...themes].map(t => t.id))
  if (Array.isArray(source.customThemes)) {
    for (const raw of source.customThemes) {
      if (typeof raw?.id !== 'string' || !raw.id || ids.has(raw.id)) continue
      const theme = parseSingleTheme(raw)
      if (!theme) continue
      themes.push(theme)
      ids.add(theme.id)
    }
    next.customThemes = themes
  }
  for (const key of ['lightThemeId', 'darkThemeId']) {
    const id = source[key]
    if (!(key in current) && typeof id === 'string' && ids.has(id)) next[key] = id
  }
  const words = strings(current.customDictionaryWords)
  const known = new Set(words.map(w => w.trim().toLowerCase()))
  for (const word of strings(source.customDictionaryWords)) {
    const key = word.trim().toLowerCase()
    if (!known.has(key)) words.push(word.trim())
    known.add(key)
  }
  if (words.length) next.customDictionaryWords = words
  const langs = strings(source.spellcheckLanguages).filter(l => l === 'ru-RU' || l === 'en-US')
  if (!('spellcheckLanguages' in current) && langs.length) next.spellcheckLanguages = [...new Set(langs)]

  const { enabled, type, value } = object(source.wordLimit)
  if (!('wordLimit' in current) && typeof enabled === 'boolean' && (type === 'chars' || type === 'words')
    && typeof value === 'number' && Number.isSafeInteger(value) && value > 0) next.wordLimit = { enabled, type, value }

  const shortcuts = { ...object(current.keyboardShortcuts) }
  for (const id of shortcutIds) {
    const binding = object(source.keyboardShortcuts)[id]
    if (!(id in shortcuts) && (binding === null || (typeof binding === 'string' && isCommandBinding(id, binding)))) shortcuts[id] = binding
  }
  if (Object.keys(shortcuts).length) next.keyboardShortcuts = shortcuts

  const expanded = Object.entries(object(source.expandedFolders)).filter(([, v]) => typeof v === 'boolean')
  if (expanded.length) next.expandedFolders = { ...Object.fromEntries(expanded), ...object(current.expandedFolders) }
  const pins = { ...object(current.pinnedLocalPathsByFolder) }
  if (!Object.keys(pins).length && strings(current.pinnedLocalPaths).length) pins.__default__ = current.pinnedLocalPaths
  const incoming = object(source.pinnedLocalPathsByFolder)
  for (const [folder, paths] of Object.entries(Object.keys(incoming).length ? incoming : { __default__: source.pinnedLocalPaths })) {
    if (folder in Object.prototype || !strings(paths).length) continue
    pins[folder] = [...new Set([...strings(pins[folder]), ...strings(paths)])]
  }
  if (Object.keys(pins).length) next.pinnedLocalPathsByFolder = pins
  return next
}
