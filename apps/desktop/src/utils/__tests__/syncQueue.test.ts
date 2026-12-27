import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Link } from '../fileExchange'
import { processSyncQueue, unchangedSinceSync } from '../syncQueue'

test('a recent project scan can restore the badge only for an unchanged, settled file', () => {
  const link: Link = {
    id: 'one', title: 'Document', path: 'doc.md', mode: 'auto', account: 1,
    base: '', synced: 1000, scanStamp: 'local:remote',
  }
  assert.ok(unchangedSinceSync(link, link.scanStamp, 1100))
  assert.ok(!unchangedSinceSync(link, 'local:new', 1100))
  assert.ok(!unchangedSinceSync(link, undefined, 1100))
  assert.ok(!unchangedSinceSync(link, link.scanStamp, 1000 + 15 * 60_000))
  for (const change of [
    { base: undefined }, { moveFrom: '' }, { imageChanges: true }, { proposal: 'open' },
    { pending: { id: 'op', disk: '', target: '' } },
  ]) assert.ok(!unchangedSinceSync({ ...link, ...change }, link.scanStamp, 1100))
})

test('slow files do not block the rest of the queue or exceed the concurrency limit', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const started: number[] = []
  const work = processSyncQueue([1, 2, 3, 4], async id => {
    started.push(id)
    if (id === 1) await gate
  }, 2)
  assert.deepEqual(started, [1, 2])
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(started, [1, 2, 3, 4])
  release()
  await work
})

test('storage failure does not release the scan while another file is still running', async () => {
  let finished = false
  await assert.rejects(processSyncQueue([1, 2], async id => {
    if (id === 1) throw Error('storage')
    await new Promise(resolve => setImmediate(resolve))
    finished = true
  }), /storage/)
  assert.ok(finished)
})
