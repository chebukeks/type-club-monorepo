import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compatibleRoot, inheritedMode, projectPlan, selectedPath, type ProjectConnection } from '../projectConnection'

const project: ProjectConnection = { id: 'key', root: 'example', account: 1, project: 5, name: 'Docs',
  branch: 'main', rules: 'private/\n**/draft*.md', mode: 'auto', includeNew: false }
const remote = { folders: ['cloud'], permissions: ['create_folders', 'create_articles'],
  articles: [{ id: 8, author_id: 1, folder: 'cloud', title: 'Guide', slug: 'guide' }] }
const file = (name: string) => ({ name, path: name, isDirectory: false })
test('a nested folder can override an inherited manual mode', () => {
  const root = { ...project, modes: { private: 'manual' as const, 'private/publish': 'auto' as const } }
  assert.equal(inheritedMode(root, 'private/a/b.md'), 'manual')
  assert.equal(inheritedMode(root, 'private/publish/a/b.md'), 'auto')
  assert.equal(inheritedMode(root, 'private-other/b.md'), 'auto')
})

test('cannot plan upload to a folder without folder creation rights', () => {
  const plan = projectPlan(project, [{ name: 'new', path: 'new', isDirectory: true, children: [file('a.md')] }],
    { ...remote, permissions: ['create_articles'] }, [], 'main')
  assert.equal(plan.rows.find(row => row.relative === 'new/a.md')?.direction, 'denied')
})
test('preserves original names across devices and refuses ambiguous local pairs', () => {
  const cloud = { ...remote, articles: [{ ...remote.articles[0], folder: '', document_name: 'readme.MARKDOWN' }] }
  assert.equal(projectPlan(project, [], cloud, [], 'main').rows.find(row => row.direction === 'download')?.relative, 'readme.MARKDOWN')
  const plan = projectPlan(project, ['Readme.md','readme.markdown'].map(file), cloud, [], 'main')
  assert.equal(plan.rows.filter(row => row.direction === 'ambiguous').length, 2)
  assert.ok(!plan.rows.some(row => row.direction === 'upload' || row.direction === 'match'))
})
const tree = ['.git', 'node_modules', 'empty', 'private'].map(name =>
  ({ name, path: name, isDirectory: true, children: name === 'empty' ? [] : [file('ignore.md')] }))

test('only documents and empty folders are planned in both directions', () => {
  const plan = projectPlan(project, [...tree, ...['main.MD','test.markdown','a.js','draft.md'].map(file)], remote, [], 'main')
  assert.deepEqual(plan.rows.map(item => item.relative), ['empty','cloud','main.MD','test.markdown','cloud/Guide.md'])
  assert.equal(plan.documents, 2)
  assert.throws(() => projectPlan(project, tree, remote, [], 'feature'))
  assert.throws(() => projectPlan(project, tree, remote, [], null))
})

test('a nested connection requires an exclusion and another computer keeps its own rules', () => {
  assert.equal(compatibleRoot(project, { ...project, root: 'example/empty' }), false)
  assert.ok(compatibleRoot(project, { ...project, root: 'example/private' }))
  assert.ok(!selectedPath(project, 'private/file.md'))
  assert.ok(selectedPath({ ...project, rules: '' }, 'private/file.md'))
  assert.ok(!selectedPath(project, 'docs/../secret.md'))
})

test('mass removal never turns a missing directory into cloud deletes', () => {
  const links = Array.from({ length: 10 }, (_, index) => ({ id: String(index), account: 1,
    title: 'Doc', rootId: project.id, mode: 'auto' as const, path: 'example/' + index + '.md', relative: index + '.md' }))
  const plan = projectPlan(project, [], { ...remote, articles: [], folders: [] }, links, 'main')
  assert.ok(plan.mass)
  assert.ok(plan.rows.every(row => row.direction === 'missing'))
})
