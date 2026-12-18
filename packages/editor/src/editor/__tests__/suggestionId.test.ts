import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSuggestionId } from '../suggestionId'

test('suggestion IDs work on a LAN origin without crypto.randomUUID', () => {
  const original = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
  try {
    const id = createSuggestionId()
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    assert.notEqual(createSuggestionId(), id)
  } finally {
    if (original) Object.defineProperty(crypto, 'randomUUID', original)
    else Reflect.deleteProperty(crypto, 'randomUUID')
  }
})
