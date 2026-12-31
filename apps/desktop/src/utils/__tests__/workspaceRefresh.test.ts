import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedPaths, refreshBranches, type FileEntry } from '../workspaceTree'

const root = 'C:\\notes'
function entry(path: string, children?: FileEntry[]): FileEntry {
  return { name: path.split('/').pop()!, path: root + '/' + path, isDirectory: !!children, children }
}

test('a move refreshes each parent once and keeps unrelated branches', async () => {
  const tree = [entry('a', [entry('a/x.md')]), entry('b', []), entry('c', [])]
  const paths = changedPaths(root, 'C:\\notes\\a\\x.md', 'C:\\notes\\b\\y.md', 'C:\\notes2\\z.md')
  assert.deepEqual(paths, ['a/x.md', 'b/y.md'])
  const calls: string[] = []
  const next = await refreshBranches(root, tree, [...paths, paths[0]], async (_, parent, recursive) => {
    assert.equal(recursive, false)
    calls.push(parent)
    return parent === 'a' ? [] : [entry('b/y.md')]
  })
  assert.deepEqual(calls, ['a', 'b'])
  assert.deepEqual(next[0].children, [])
  assert.equal(next[1].children![0].name, 'y.md')
  assert.equal(next[2], tree[2])
  assert.equal(tree[0].children!.length, 1)
  assert.equal(await refreshBranches(root, next, ['b/y.md'], async () => [entry('b/y.md')]), next)
})

test('replacing a directory refreshes its descendants even when its name stays the same', async () => {
  const tree = [entry('a', [entry('a/old.md')]), entry('b', [])]
  const next = await refreshBranches(root, tree, ['a'], async (_, path, recursive) => {
    if (!recursive) return [entry('a', []), entry('b', [])]
    assert.equal(path, 'a')
    return [entry('a/sub', [entry('a/sub/new.md')])]
  })
  assert.equal(next[0].children![0].children![0].name, 'new.md')
  assert.equal(next[1], tree[1])
  for (const path of ['missing/x.md', '../x.md', '/x.md']) {
    await assert.rejects(refreshBranches(root, tree, [path], async () => []), /Missing ancestor|Invalid branch/)
  }
})
