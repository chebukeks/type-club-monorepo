import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readLocalizedReleaseNotes, readReleaseNotes, selectReleaseNotes } from '../releaseNotes.ts'

test('reads optional plain-text release notes from the update manifest', () => {
  assert.equal(readReleaseNotes(undefined), undefined)
  assert.equal(readReleaseNotes('Old format'), undefined)
  assert.equal(readReleaseNotes([null, ' ']), undefined)
  assert.deepEqual(
    readReleaseNotes([false, '  Исправили поиск  ', '<b>Plain text</b>']),
    ['Исправили поиск', '<b>Plain text</b>'],
  )
})

test('limits release notes without splitting Unicode characters', () => {
  const longNote = '📝'.repeat(251)
  const notes = readReleaseNotes(Array(12).fill(longNote))
  assert.equal(notes?.length, 8)
  assert.equal(notes?.[0], '📝'.repeat(249) + '…')
})

test('selects the release notes for the current interface language', () => {
  const translated = readLocalizedReleaseNotes({ en: [' Improved search '], ru: ['Улучшили поиск'] })
  assert.deepEqual(selectReleaseNotes('en', translated), ['Improved search'])
  assert.deepEqual(selectReleaseNotes('ru', translated), ['Улучшили поиск'])
})

test('falls back for legacy and incomplete manifests', () => {
  const legacy = ['Legacy notes']
  assert.equal(readLocalizedReleaseNotes(['Not a locale map']), undefined)
  assert.equal(readLocalizedReleaseNotes({ en: [], ru: [' '] }), undefined)
  assert.deepEqual(selectReleaseNotes('ru', undefined, legacy), legacy)
  assert.deepEqual(selectReleaseNotes('ru', readLocalizedReleaseNotes({ en: ['English notes'], ru: false }), legacy), ['English notes'])
  assert.equal(selectReleaseNotes('en'), undefined)
})
