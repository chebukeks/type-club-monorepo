// Run with node --import tsx --test. The real room uses only a loopback
// backend and its own temporary snapshot directory.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import * as sync from 'y-protocols/sync'
import { buildRoom } from '../room-build.mjs'
import { reconcileMarkdown } from '@type-club/editor/src/editor/reconcileMarkdown.ts'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function until(predicate) {
  for (let i = 0; i < 250; i++) {
    if (predicate()) return
    await sleep(20)
  }
  assert.fail('Timed out waiting for ' + predicate)
}

function frame(write) {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, 0)
  write(enc)
  return encoding.toUint8Array(enc)
}

async function client(port) {
  const doc = new Y.Doc()
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/?articleId=1&token=' + randomUUID())
  const synced = new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.once('close', () => reject(new Error('Closed before initial sync')))
    socket.on('message', data => {
      const dec = decoding.createDecoder(data)
      if (decoding.readVarUint(dec) !== 0) return
      const type = decoding.readVarUint(dec)
      if (type === sync.messageYjsSyncStep1) return
      Y.applyUpdate(doc, decoding.readVarUint8Array(dec))
      if (type === sync.messageYjsSyncStep2) resolve()
    })
  })
  socket.once('open', () => socket.send(frame(enc => sync.writeSyncStep1(enc, doc))))
  await synced
  const fragment = doc.getXmlFragment('content')
  return {
    content: () => fragment.get(0)?.get(0)?.toString() ?? '',
    edit(value) {
      const vector = Y.encodeStateVector(doc)
      const text = fragment.get(0).get(0)
      doc.transact(() => { text.delete(0, text.length); text.insert(0, value) })
      const update = Y.encodeStateAsUpdate(doc, vector)
      socket.send(frame(enc => sync.writeUpdate(enc, update)))
    },
    async close() {
      if (socket.readyState !== WebSocket.CLOSED) {
        const closed = once(socket, 'close')
        socket.close()
        await closed
      }
      doc.destroy()
    },
  }
}

test('check offline changes against a fresh room before replay, including after a server restart', { timeout: 30000 }, async t => {
  const storage = await mkdtemp(join(tmpdir(), 'tc-reconnect-'))
  const saved = []
  const authors = []
  const backend = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url.endsWith('/collaboration-identity')) return res.end(JSON.stringify({ role: 'author', user_id: 1, can_auto_update: true }))
    if (req.url.endsWith('/content')) return res.end(JSON.stringify({ content: saved.at(-1) ?? 'Original' }))
    if (req.url.endsWith('/sync-state')) {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const payload = JSON.parse(raw)
      authors.push(payload.saved_by)
      saved.push(payload.content)
      return res.end('{}')
    }
    res.writeHead(404).end()
  })
  const apiPort = await listen(backend)
  let child
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    child.kill()
    await exited
  }
  t.after(async () => {
    await stop()
    backend.closeAllConnections()
    backend.close()
    await rm(storage, { recursive: true, force: true, maxRetries: 3 })
  })
  const entry = join(storage, 'room.cjs')
  const serviceToken = randomUUID()
  await buildRoom(entry)
  async function start() {
    const probe = createServer()
    const port = await listen(probe)
    await new Promise(resolve => probe.close(resolve))
    child = spawn(process.execPath, [entry], {
      windowsHide: true,
      env: { ...process.env, PORT: String(port), COLLAB_BIND_HOST: '127.0.0.1', SERVICE_TOKEN: serviceToken,
        STORAGE_DIR: storage, SAVE_DEBOUNCE_MS: '25', BACKEND_URL: 'http://127.0.0.1:' + apiPort },
    })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    await until(() => child.exitCode !== null || output.includes('listening on port'))
    assert.equal(child.exitCode, null, output)
    return port
  }
  const port = await start()
  const tasks = async body => {
    const response = await fetch('http://127.0.0.1:' + port + '/internal/publication-tasks', {
      method: 'POST', headers: { Authorization: 'Bearer ' + serviceToken }, body,
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const ids = await tasks('- [ ] First\n- [x] Second')
  assert.equal(ids.length, 2)
  assert.deepEqual(await tasks('- [ ] Second\n- [x] First'), ids.reverse())
  // The transport limit applies to a whole incoming frame. Use a valid
  // sync step and padding so the boundary test doesn't mutate the room.
  const boundary = new WebSocket('ws://127.0.0.1:' + port + '/?articleId=2&token=' + randomUUID())
  await once(boundary, 'open')
  await once(boundary, 'message')
  const payload = Buffer.alloc(1024 * 1024)
  payload.set(frame(enc => sync.writeSyncStep1(enc, new Y.Doc())))
  const reply = once(boundary, 'message')
  boundary.send(payload)
  await reply
  const closed = once(boundary, 'close')
  boundary.send(Buffer.alloc(payload.length + 1))
  assert.equal((await closed)[0], 1009)
  const a = await client(port)
  const b = await client(port)
  const base = a.content()
  assert.equal(base.trim(), 'Original')
  assert.equal(b.content(), base)
  await a.close()
  const offline = base.replace('Original', 'Offline')
  b.edit('Online')
  await until(() => saved.at(-1)?.trim() === 'Online')
  await b.close()
  await stop()
  const secondPort = await start()
  const fresh = await client(secondPort)
  assert.equal(fresh.content().trim(), 'Online')
  const parts = reconcileMarkdown(base, offline, fresh.content())
  assert.ok(parts.some(p => p.local === 'Offline' && p.remote === 'Online'))
  assert.ok(saved.every(s => s.trim() === 'Online'))
  assert.equal(authors.at(-1), 1)
  const restore = expected => fetch('http://127.0.0.1:' + secondPort + '/internal/restore-publication', {
    method: 'POST', headers: { Authorization: 'Bearer ' + serviceToken },
    body: JSON.stringify({ articleId: 1, expected, content: 'Original' }),
  })
  assert.equal((await restore('Offline')).status, 409)
  assert.equal(fresh.content(), 'Online')
  assert.equal((await restore('Online')).status, 204)
  await until(() => fresh.content() === 'Original')
  assert.equal(saved.at(-1), 'Original')
  const suggest = token => fetch('http://127.0.0.1:' + secondPort + '/internal/suggestion', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token },
    body: JSON.stringify({ articleId: 1, target_text: 'Original', replacement_text: 'Proposed',
      authorName: 'Advisor', authorId: 1 }),
  })
  assert.equal((await suggest(randomUUID())).status, 403)
  assert.equal((await suggest(serviceToken)).status, 204)
  await until(() => fresh.content().includes('Proposed'))
  assert.match(saved.at(-1), /suggestion-delete.*Original.*suggestion-insert.*Proposed/)
  assert.equal(authors.at(-1), undefined)
  assert.equal((await suggest(serviceToken)).status, 409)
  await fresh.close()
})
