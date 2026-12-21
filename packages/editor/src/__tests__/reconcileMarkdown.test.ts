import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reconcileMarkdown } from '../editor/reconcileMarkdown'

function merged(base: string, local: string, remote: string) {
  return reconcileMarkdown(base, local, remote).map(p => {
    assert.ok('text' in p)
    return p.text
  }).join('')
}

test('independent edits in the same sentence', () => {
  assert.equal(merged('Он вышел ранним утром.', 'Он выбежал ранним утром.', 'Он вышел поздним вечером.'),
    'Он выбежал поздним вечером.')
})

test('preserves separators and multiple local changes around remote edit', () => {
  const base = '\uFEFFa\r\n\r\nb\r\n\r\nc\r\n'
  assert.equal(merged(base, base.replace('a','1').replace('c','3'), base.replace('b','2')),
    '\uFEFF1\r\n\r\n2\r\n\r\n3\r\n')
})

test('conflicting replacements, simultaneous insertions and deletion against edit', () => {
  for (const [base, local, remote] of [
    ['abc', 'abX', 'abY'], ['', 'a', 'b'], ['a\nb\nc', 'a\nc', 'a\nB\nc'],
    ['a\nb\nc', 'b\na\nc', 'A\nb\nc'], ['x\nz', 'x\ny\nz', 'x\nq\nz'],
  ]) {
    const conflict = reconcileMarkdown(base, local, remote).find(p => 'base' in p)
    assert.ok(conflict, JSON.stringify({ base, local, remote }))
    assert.notEqual(conflict.local, conflict.remote)
  }
})

test('two separated conflicts keep their common context', () => {
  assert.deepEqual(reconcileMarkdown('a\nkeep\nc', 'x\nkeep\ny', 'q\nkeep\nz'), [
    { base: 'a', local: 'x', remote: 'q' }, { text: '\nkeep\n' }, { base: 'c', local: 'y', remote: 'z' },
  ])
})

test('identical updates and one-sided changes never normalize original bytes', () => {
  const source = '\uFEFFa\r\n\r\n<!-- note -->\n'
  for (const next of ['', 'a\n', source + '📝']) {
    assert.equal(merged(source, next, next), next)
    assert.equal(merged(source, next, source), next)
    assert.equal(merged(source, source, next), next)
  }
})
