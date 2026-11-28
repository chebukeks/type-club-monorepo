import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspaceWatcher, type WorkspaceChange } from '../../../electron/workspaceWatcher'

test('reports nested file list changes and replacement of an open file outside the workspace', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'type-club-workspace-'))
  const folder = join(root, 'workspace')
  const nested = join(folder, 'nested')
  const standalone = join(root, 'standalone.md')
  const signals = new EventEmitter()
  const watcher = createWorkspaceWatcher(change => signals.emit('change', change))
  t.after(async () => {
    watcher.close()
    await rm(root, { recursive: true, force: true })
  })

  const waitFor = async (predicate: (change: WorkspaceChange) => boolean) => {
    const signal = AbortSignal.timeout(5000)
    while (true) {
      const [change] = await once(signals, 'change', { signal }) as [WorkspaceChange]
      if (predicate(change)) return change
    }
  }

  await mkdir(nested, { recursive: true })
  await writeFile(standalone, 'original')
  watcher.setTargets(folder, [standalone])

  const nestedFile = join(nested, 'external.md')
  let updatedTree = waitFor(change => change.tree)
  await writeFile(nestedFile, 'created outside the app')
  assert.deepEqual((await updatedTree).files, [])

  updatedTree = waitFor(change => change.tree)
  await rm(nestedFile)
  await updatedTree

  const temporary = join(root, 'replacement.tmp')
  const replacedFile = waitFor(change => change.files.includes(standalone))
  await writeFile(temporary, 'replacement')
  await rename(temporary, standalone)
  assert.equal((await replacedFile).tree, false)
})
