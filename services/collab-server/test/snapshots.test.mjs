import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as Y from 'yjs'
import { Snapshots } from '../src/snapshots.ts'

test('queued writes, immediate reconnects, eviction and restart preserve the newest Yjs snapshot', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tc-storage-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new Snapshots(dir)
  const doc = new Y.Doc()
  const text = doc.getText('test')
  text.insert(0, 'old')
  const old = Y.encodeStateAsUpdate(doc)
  text.insert(3, ' and new')
  const latest = Y.encodeStateAsUpdate(doc)
  const first = store.save(1, old)
  const second = store.save(1, latest)
  const other = store.save(2, old)
  const evict = store.remove(2)
  assert.deepEqual(store.load(1), latest)
  assert.equal(store.load(2), undefined)
  await store.drain()
  await Promise.all([first, second, other, evict])
  assert.deepEqual(await readdir(dir), ['article-1.ydoc'])
  const restored = new Y.Doc()
  Y.applyUpdate(restored, new Snapshots(dir).load(1))
  assert.equal(restored.getText('test').toString(), 'old and new')
  await Promise.all([store.remove(1), store.save(1, latest)])
  assert.deepEqual(await readFile(join(dir, 'article-1.ydoc')), Buffer.from(latest))
  doc.destroy()
  restored.destroy()
})

test('failed replacement leaves no temporary snapshot and later writes succeed', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tc-error-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new Snapshots(dir)
  const target = join(dir, 'article-3.ydoc')
  await mkdir(target)
  await assert.rejects(store.save(3, Buffer.from('old')))
  assert.deepEqual(await readdir(dir), ['article-3.ydoc'])
  await rm(target, { recursive: true })
  await store.save(3, Buffer.from('new'))
  assert.equal(store.load(3).toString(), 'new')
})
