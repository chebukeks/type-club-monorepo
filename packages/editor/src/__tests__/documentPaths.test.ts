import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isProjectDocument } from '../documentPaths'

test('project import only includes Markdown from visible documentation paths', () => {
  for (const path of ['README.MD', 'Заметки/Раздел.Markdown', 'a/b.md']) {
    assert.ok(isProjectDocument(path), path)
  }
  for (const path of ['docs/.hidden/a.md', 'a/.file.md', 'docs/node_modules/pkg/README.md',
    'NODE_MODULES\\a.md', 'a.md.bak', 'a.pdf', 'a.txt', '../a.md', 'docs/a.png']) {
    assert.equal(isProjectDocument(path), false, path)
  }
})
