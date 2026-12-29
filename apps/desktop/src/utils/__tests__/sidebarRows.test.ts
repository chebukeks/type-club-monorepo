import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileEntry } from '../../types'
import { isRenameTarget, sidebarRows } from '../sidebarRows'

test('only the row that started renaming mounts an input', () => {
  const path = 'a/b/file.md'
  const roots = [undefined, 'a', 'a/b', path]
  for (const pinnedRoot of roots) {
    const target = { path, type: 'file' as const, pinnedRoot }
    assert.deepEqual(roots.filter(root => isRenameTarget(target, path, root)), [pinnedRoot])
    assert.equal(isRenameTarget(target, 'a/other.md', pinnedRoot), false)
  }
  assert.equal(isRenameTarget(null, path), false)
})

const file = (path: string): FileEntry => ({
  name: path.split('/').pop()!, path, isDirectory: false,
})
const folder = (path: string, ...children: FileEntry[]): FileEntry => ({
  ...file(path), isDirectory: true, children,
})
const tree = [
  folder('a', folder('a/b', file('a/b/Заметка.md')), file('a/file.md')),
  folder('empty', folder('empty/sub')),
  file('root.md'),
]

test('sidebar follows workspace order and only expands top-level folders by default', () => {
  const rows = sidebarRows(tree, {}, true, '')
  assert.deepEqual(rows.map(({ entry, depth }) => [entry.path, depth]), [
    ['a', 0], ['a/b', 1], ['a/file.md', 1], ['empty', 0], ['empty/sub', 1], ['root.md', 0],
  ])
})

test('collapsed directories with descendants survive empty folder filtering', () => {
  const hidden = sidebarRows(tree, { a: false }, false, '')
  assert.deepEqual(hidden.map(row => row.entry.path), ['a', 'root.md'])
  const expanded = sidebarRows(tree, { 'a/b': true }, false, '')
  assert.deepEqual(expanded.map(row => row.entry.path), ['a', 'a/b', 'a/b/Заметка.md', 'a/file.md', 'root.md'])
  assert.equal(expanded[2].depth, 2)
})

test('flat search traverses collapsed folders and preserves original entry references', () => {
  const result = sidebarRows(tree, { a: false }, true, '  ЗАМЕТКА  ')
  assert.equal(result.length, 1)
  assert.equal(result[0].entry, tree[0].children![0].children![0])
  assert.equal(result[0].depth, 0)
  assert.deepEqual(sidebarRows(tree, {}, true, 'empty'), [])
})
