import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const Y = createRequire(import.meta.url)('yjs')
import { seedYFragmentFromMarkdown, suggestText, yFragmentToMarkdown } from '../../../packages/editor/src/editor/collabSync.ts'
import { applySuggestionDecision } from '../../../packages/editor/src/editor/suggestionUtils.ts'

test('proposal is reversible and cannot inject markup or change a pending suggestion', () => {
  const fragment = new Y.Doc().getXmlFragment('content')
  const original = 'Hello world!'
  seedYFragmentFromMarkdown(original, fragment)
  const input = { authorName: 'Advisor', authorId: 1, target_text: 'world', replacement_text: 'reader', comment: 'Why?' }
  assert.equal(suggestText(fragment, { ...input, replacement_text: '</span>edit' }, 'bad'), false)
  assert.equal(suggestText(fragment, input, 'first'), true)
  const pending = yFragmentToMarkdown(fragment)
  assert.equal(applySuggestionDecision(pending, 'first', 'reject'), original)
  assert.equal(applySuggestionDecision(pending, 'first', 'accept'), 'Hello reader!')
  assert.equal(suggestText(fragment, input, 'second'), false)
  assert.equal(yFragmentToMarkdown(fragment), pending)
})
