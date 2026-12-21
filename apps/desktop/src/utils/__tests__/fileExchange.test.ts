import { test } from 'node:test'
import assert from 'node:assert/strict'
import { report } from '../syncReport'
import { exchange, type Link, type ExchangeIO } from '../fileExchange'

test('diagnostic report accepts only known event codes and numeric times', () => {
  const rows = [{ code: 'failed', time: 23, path: 'example.md', token: 'test', text: 'document' },
    { code: 'example.md', time: 42 }, { time: 'user@example.com', code: 'busy' }]
  assert.deepEqual(report(rows, 2, false), { schema: 1, connected: 2, paused: false, recent: [{ code: 'failed', time: 23 }] })
})

function fixture() {
  const f = {
    link: { id: 'key', account: 1, title: 'Document', path: 'example.md', mode: 'auto' } as Link,
    disk: 'one\ntwo\nthree', remote: 'one\ntwo\nthree', writes: 0, calls: 0, sends: new Set<string>(),
  }
  const io: ExchangeIO = {
    allowed: () => true,
    read: async () => f.disk,
    fetch: async article_id => {
      f.calls++
      return { article_id, revision: f.remote, content: f.remote, title: 'Document' }
    },
    save: async link => { f.link = structuredClone(link) },
    send: async (_, pending) => {
      assert.equal(f.link.pending?.id, pending.id)
      f.sends.add(pending.id)
      f.remote = pending.target
      return { article_id: 3, revision: f.remote }
    },
    write: async (value, expected) => {
      assert.equal(expected, f.disk)
      f.writes++
      f.disk = value
      return true
    },
  }
  return { f, io }
}

test('advisor external edits always require a preview even in automatic mode', async () => {
  const { f, io } = fixture()
  f.link = { ...f.link, article: 3, role: 'editor', base: f.disk }
  f.disk = 'Suggested text'
  io.fetch = async article_id => ({ article_id, revision: 'v1', content: f.remote, title: 'Doc', role: 'editor' })
  const preview = await exchange(f.link, io)
  assert.equal(preview.state, 'review')
  assert.equal(f.sends.size, 0)
  if (preview.state !== 'review') return
  io.send = async (_, pending) => ({ article_id: 3, revision: 'v1', proposal: pending.id })
  await exchange(f.link, io, true, { review: preview.review, text: f.disk })
  assert.ok(f.link.proposal)
  assert.notEqual(f.remote, f.disk)
})

test('a lost creation reply reuses the saved operation after a restart', async () => {
  const { f, io } = fixture()
  await assert.rejects(exchange(f.link, { ...io, send: async (...args) => {
    await io.send(...args)
    throw Error('lost reply')
  }}))
  f.disk += '\nmore'
  assert.equal((await exchange(f.link, io)).state, 'retry')
  assert.equal(f.sends.size, 1)
  assert.equal(f.link.article, 3)
  assert.equal((await exchange(f.link, io)).state, 'synced')
  assert.equal(f.remote, f.disk)
  assert.equal(f.writes, 0)
})

test('manual links send nothing in background, show both changes and revalidate the preview', async () => {
  const { f, io } = fixture()
  f.link = { ...f.link, mode: 'manual', article: 3, base: f.disk }
  f.disk = '1\ntwo\nthree'
  f.remote = 'one\ntwo\n3'
  assert.equal((await exchange(f.link, io)).state, 'paused')
  assert.equal(f.calls, 0)
  const result = await exchange(f.link, io, true)
  assert.ok(result.state === 'review')
  assert.equal(result.review.proposed, '1\ntwo\n3')
  f.remote += '!'
  const again = await exchange(f.link, io, true, { review: result.review, text: result.review.proposed! })
  assert.equal(again.state, 'review')
  assert.equal(f.sends.size + f.writes, 0)
})

test('separate edits survive a failure before disk replacement with BOM and CRLF intact', async () => {
  const { f, io } = fixture()
  f.link = { ...f.link, article: 3, base: f.disk }
  f.disk = '\uFEFF1\r\ntwo\r\nthree'
  f.remote = 'one\ntwo\n3'
  await assert.rejects(exchange(f.link, { ...io, write: async () => { throw Error('disk full') } }))
  assert.ok(f.link.pending?.accepted)
  await exchange(f.link, io)
  assert.equal(f.disk, '\uFEFF1\r\ntwo\r\n3')
  assert.equal(f.sends.size, 1)
  await exchange(f.link, io)
  assert.equal(f.writes, 1)
})

test('initial mismatch and delete against edit have no automatic resolution', async () => {
  const { f, io } = fixture()
  f.link.article = 3
  f.disk = 'one\nthree'
  f.remote = 'one\nnew\nthree'
  for (const base of [undefined, 'one\ntwo\nthree']) {
    const result = await exchange({ ...f.link, base }, io)
    assert.ok(result.state === 'review')
    assert.equal(result.review.proposed, undefined)
    assert.equal(f.sends.size + f.writes, 0)
  }
})
