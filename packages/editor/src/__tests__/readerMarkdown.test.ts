import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readerMarkdown } from '../editor/readerMarkdown'

test('reader preview excludes proposals and private notes, retaining proposed deletions', () => {
  const source = 'one <span class="suggestion-insert"><span class="other">new</span></span>' +
    '<span class="suggestion-delete">old</span> two<span class="suggestion-note" data-note-text="x > y"></span>'
  assert.equal(readerMarkdown(source), 'one old two')
  assert.equal(readerMarkdown('plain <span class="other">text</span>'), 'plain <span class="other">text</span>')
})
