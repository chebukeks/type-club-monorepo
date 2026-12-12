import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movedPath } from '../movedPath'

test('moving an open file or its parent preserves unrelated paths', () => {
  const from = 'C:\\Notes\\Chapter'
  const to = 'C:\\Notes\\Archive\\$&'
  assert.equal(movedPath(from, from, to), to)
  assert.equal(movedPath(from + '\\one.md', from, to), to + '\\one.md')
  assert.equal(movedPath(from + '2\\one.md', from, to), from + '2\\one.md')
  assert.equal(movedPath('/notes/a/b.md', '/notes/a', '/notes/b'), '/notes/b/b.md')
  assert.equal(movedPath('__draft__', from, to), '__draft__')
})
