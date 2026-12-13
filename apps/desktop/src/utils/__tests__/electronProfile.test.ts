import { it } from 'node:test'
import assert from 'node:assert/strict'
import { mergeElectronProfile } from '../electronProfile'

it('preserves Preview preferences and merges collections idempotently', () => {
  const preview = {
    language: 'en', autosave: false, customDictionaryWords: ['Rust'],
    keyboardShortcuts: { newFile: null }, pinnedLocalPathsByFolder: { notes: ['a.md'] },
    customThemes: [{ id: 'existing', name: 'Preview' }],
  }
  const source = {
    language: 'ru', autosave: true, spellcheck: false, customDictionaryWords: ['rust', 'слово'],
    keyboardShortcuts: { newFile: 'Mod+KeyQ', save: 'Mod+KeyD' },
    pinnedLocalPathsByFolder: { notes: ['a.md', 'b.md'] },
    customThemes: [{ id: 'existing', name: 'Old' }, { id: 'dark', name: 'Fake' }, { id: 'extra', name: 'Paper' }],
    lightThemeId: 'extra', recentFiles: ['a.md'], access_token: 'ignored',
  }
  const merged = mergeElectronProfile(preview, source)
  assert.deepEqual(mergeElectronProfile(merged, source), merged)
  assert.equal(merged.language, 'en')
  assert.equal(merged.autosave, false)
  assert.equal(merged.spellcheck, false)
  assert.deepEqual(merged.customDictionaryWords, ['Rust', 'слово'])
  assert.deepEqual(merged.keyboardShortcuts, { newFile: null, save: 'Mod+KeyD' })
  assert.deepEqual(merged.pinnedLocalPathsByFolder, { notes: ['a.md', 'b.md'] })
  assert.deepEqual((merged.customThemes as { name: string }[]).map(t => t.name), ['Preview', 'Paper'])
  assert.equal(merged.lightThemeId, 'extra')
  assert.ok(!('recentFiles' in merged || 'access_token' in merged))
  assert.equal(preview.customThemes.length, 1)
})

it('rejects invalid theme references, malformed lists and reserved shortcuts', () => {
  const merged = mergeElectronProfile({}, {
    customThemes: [null, { name: 'no id' }], darkThemeId: 'missing',
    keyboardShortcuts: { save: 'F12', invalid: null }, wordLimit: { type: 'chars', enabled: true, value: -1 },
    expandedFolders: { notes: true, bad: {} }, pinnedLocalPaths: ['a.md', 4],
    spellcheckLanguages: ['ru-RU', 'unknown', 'ru-RU'],
  })
  assert.deepEqual(merged, { customThemes: [], expandedFolders: { notes: true },
    pinnedLocalPathsByFolder: { __default__: ['a.md'] }, spellcheckLanguages: ['ru-RU'] })
})
