import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadWorkspaceFs } from '../../electron/workspaceFs.ts'
import { createWorkspaceWatcher } from '../../electron/workspaceWatcher.ts'
import * as shadow from './shadow/workspace-fs.shadow.ts'

const native = createRequire(import.meta.url)('../workspace-scan/workspace_scan.node')

async function fixture(t) {
  const temp = await mkdtemp(path.join(tmpdir(), 'type-club-scan-'))
  const previous = process.env.TYPE_CLUB_RUST_FS
  t.after(async () => {
    if (previous === undefined) delete process.env.TYPE_CLUB_RUST_FS
    else process.env.TYPE_CLUB_RUST_FS = previous
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  })
  const root = path.join(temp, 'Рабочая папка')
  for (const dir of ['Раздел/Пусто', '.git', 'node_modules', 'sub.md', 'Folder']) {
    await mkdir(path.join(root, dir), { recursive: true })
  }
  for (const file of ['file.md', 'ёж.md', '.secret.md', 'README.MD', 'note.txt', 'Раздел/📝.md',
    'Folder/a.md', 'sub.md/one.md', '.git/a.md', 'node_modules/a.md']) {
    await writeFile(path.join(root, file), 'test')
  }
  return root
}

test('native directory scan agrees with the TS tree before and after a rename', async t => {
  const root = await fixture(t)
  const scan = t.mock.method(native, 'scanWorkspace')
  process.env.TYPE_CLUB_RUST_FS = '0'
  const original = loadWorkspaceFs()
  const expected = await original.readDir(root)
  assert.equal(scan.mock.callCount(), 0)
  assert.equal(expected.length, 5)
  assert.deepEqual(expected.map(item => item.isDirectory), [true, true, true, false, false])
  assert.deepEqual(expected.find(item => item.name === 'Раздел').children[0].children, [])
  process.env.TYPE_CLUB_RUST_FS = '1'
  const rust = loadWorkspaceFs()
  assert.deepEqual(await rust.readDir(root), expected)
  assert.equal(scan.mock.callCount(), 1)
  assert.equal((await scan.mock.calls[0].result).length, 9)
  await rename(path.join(root, 'Раздел'), path.join(root, 'Глава'))
  assert.deepEqual(await rust.readDir(root), await original.readDir(root))
  assert.deepEqual(await rust.readDir(path.join(root, 'missing')), [])
  scan.mock.mockImplementationOnce(async () => { throw new Error('unavailable') })
  assert.deepEqual(await rust.readDir(root), await original.readDir(root))
})

test('links to directories are never traversed', async t => {
  const root = await fixture(t)
  const outside = path.join(path.dirname(root), 'outside')
  await mkdir(outside)
  await writeFile(path.join(outside, 'outside.md'), 'test')
  await symlink(outside, path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  const entries = await native.scanWorkspace(root)
  assert.ok(!entries.some(item => item.name === 'outside.md' || item.name === 'link'))
})

async function until(predicate) {
  const deadline = Date.now() + 5000
  while (!predicate() && Date.now() < deadline) await sleep(30)
  assert.ok(predicate(), 'expected workspace event')
}

for (const mode of ['0', '1']) {
  test('watcher reports edits and renames and stops on close (mode ' + mode + ')', async t => {
    const root = await fixture(t)
    process.env.TYPE_CLUB_RUST_FS = mode
    const refresh = t.mock.method(native, 'refreshTree')
    const match = t.mock.method(native, 'matchesFile')
    const events = []
    const watcher = createWorkspaceWatcher(change => events.push(change))
    const file = path.join(root, 'file.md')
    try {
      watcher.setTargets(root, [file, file])
      await writeFile(file, 'changed')
      await until(() => events.some(change => change.files.includes(file)))
      assert.ok(events.every(change => change.files.length <= 1))
      events.length = 0
      await rename(file, path.join(root, 'renamed.md'))
      await until(() => events.some(change => change.tree))
      assert.equal(refresh.mock.callCount() > 0, mode === '1')
      assert.equal(match.mock.callCount() > 0, mode === '1')
    } finally {
      watcher.close()
    }
    const count = events.length
    await writeFile(file, 'after close')
    await sleep(250)
    assert.equal(events.length, count)
  })
}

test('event rules preserve Windows casing and hidden component semantics', () => {
  for (const part of ['.git', 'node_modules', 'node_modules2', 'Заметки']) {
    for (const sep of ['/', '\\']) {
      const file = ['sub', part, 'x.md'].join(sep)
      shadow.refreshTree('change', file)
      shadow.refreshTree('rename', file)
      shadow.includeEntry(part, true)
      shadow.matchesFile(part, part.toUpperCase(), true)
      shadow.matchesFile(part, part.toUpperCase(), false)
    }
  }
  assert.equal(shadow.shadowStats.calls, 40)
  assert.equal(shadow.shadowStats.mismatches, 0)
})
