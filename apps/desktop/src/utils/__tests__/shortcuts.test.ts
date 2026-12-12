import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eventShortcut, findConflict, getBinding, isAssignable, isMac, shortcutIds, shortcuts } from '../shortcuts.ts'

test('all default shortcuts are distinct and can be reassigned', () => {
  const bindings = shortcutIds.map(id => shortcuts[id][2])
  assert.equal(new Set(bindings).size, bindings.length)
  assert.ok(bindings.every(isAssignable))
})

test('physical shortcuts are independent of layout and ignore AltGraph and IME', () => {
  const event = {
    code: 'KeyB',
    key: 'и',
    ctrlKey: !isMac,
    metaKey: isMac,
    getModifierState: () => false,
  } as unknown as KeyboardEvent
  assert.equal(eventShortcut(event), 'Mod+KeyB')
  assert.equal(eventShortcut({ ...event, key: 'b' }), 'Mod+KeyB')
  assert.equal(eventShortcut({ ...event, getModifierState: key => key === 'AltGraph' }), '')
  assert.equal(eventShortcut({ ...event, isComposing: true }), '')
  assert.equal(eventShortcut({ ...event, code: 'NumpadAdd' }), 'Mod+Equal')
})

test('virtual letter keys without scan codes still trigger file shortcuts', () => {
  const event = {
    code: '', keyCode: 83, key: 'ы', ctrlKey: !isMac, metaKey: isMac,
    getModifierState: () => false,
  } as unknown as KeyboardEvent
  assert.equal(eventShortcut(event), 'Mod+KeyS')
  assert.equal(eventShortcut({ ...event, code: 'Unidentified', shiftKey: true }), 'Mod+Shift+KeyS')
  assert.equal(eventShortcut({ ...event, code: 'KeyO' }), 'Mod+KeyO')
  assert.equal(eventShortcut({ ...event, keyCode: 229 }), '')
})

test('a transfer leaves the old command unassigned and reset still detects the new owner', () => {
  assert.equal(findConflict({}, 'search', 'Mod+KeyS'), 'save')
  const transferred = { save: null, search: 'Mod+KeyS' }
  assert.equal(getBinding(transferred, 'save'), null)
  assert.equal(getBinding(transferred, 'search'), 'Mod+KeyS')
  assert.equal(findConflict(transferred, 'save', shortcuts.save[2]), 'search')
  assert.equal(isAssignable('Enter'), false)
  assert.equal(isAssignable('Tab'), false)
  assert.equal(isAssignable('Mod+KeyC'), false)
})
