import { test } from 'node:test'
import assert from 'node:assert/strict'
import { branchAllowed, compileExclusions, documentPlan, reviewBatch } from '../syncPlan'

test('a selected branch requires a current positive match, including after a detached checkout', () => {
  for (const current of [null, 'feature', 'main-other']) {
    assert.deepEqual(documentPlan(['a.md'], '', 'main', current), { paused: true, files: [] })
  }
  assert.ok(branchAllowed(null, null))
  assert.ok(branchAllowed('main', 'main'))
})

test('project exclusions omit subtrees, root paths and nested globs', () => {
  const paths = ['docs/a.md', 'src/lib.rs', 'DRAFT.md', 'docs/DRAFT.md', 'A.markdown', 'AGENTS.md',
    'docs/internal/x.md', 'docs/internal2/x.md', 'a/AGENTS.md', 'node_modules/b.md', 'docs/.hidden/a.md']
  const plan = documentPlan(paths, '# Ignore\r\nAGENTS.md\r\ndocs/internal/\r\n**/DRAFT.md', null, null)
  assert.deepEqual(plan.files, ['docs/a.md', 'A.markdown', 'docs/internal2/x.md', 'a/AGENTS.md'])
  const excluded = compileExclusions('docs/**/draft*.md')
  assert.ok(excluded('docs/chapters/one/draft23.md'))
  assert.ok(excluded('docs/draft.md'))
  assert.ok(!excluded('docs/drafts/final.md'))
  assert.throws(() => compileExclusions('!secret.md'))
})

test('pause a suspicious project batch even for a small collection', () => {
  assert.ok(reviewBatch({ previous: 1000, added: 2, changed: 34, removed: 87 }))
  assert.ok(reviewBatch({ previous: 5, added: 0, changed: 0, removed: 2 }))
  assert.ok(!reviewBatch({ previous: 50, added: 1, changed: 2, removed: 0 }))
})
