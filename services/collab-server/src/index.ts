import * as http from "http"
import { createHash, randomUUID } from "node:crypto"
import { WebSocketServer, WebSocket } from "ws"
import * as Y from "yjs"
import * as encoding from "lib0/encoding"
import * as decoding from "lib0/decoding"
import * as fs from "fs"
import { Snapshots } from "./snapshots"
import * as path from "path"
import {
  messageYjsSyncStep1,
  messageYjsSyncStep2,
  messageYjsUpdate,
} from "y-protocols/sync"
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness"
import { seedYFragmentFromMarkdown, setTaskState, suggestText, yFragmentToMarkdown } from "@type-club/editor/src/editor/collabSync"
import { visitTasks } from "@type-club/editor/src/editor/taskIdentity"
import { parseMarkdown } from "@type-club/editor/src/editor/markdownConfig"

const PORT = parseInt(process.env.PORT || "8001", 10)
const BACKEND_URL = (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/$/, "")
const SERVICE_TOKEN = process.env.SERVICE_TOKEN || ""

if (!SERVICE_TOKEN) {
  console.error("[collab-server] SERVICE_TOKEN is required, exiting")
  process.exit(1)
}

// Delay after last edit before persisting to the DB.
const SAVE_DEBOUNCE_MS = parseInt(process.env.SAVE_DEBOUNCE_MS || "8000", 10)
// Max consecutive auto-retries of a failed save (avoids hot-looping).
const MAX_SAVE_RETRIES = 5
const SESSION_END_DEBOUNCE_MS = 15_000
// Keep the in-memory doc alive this long after the last client leaves (15 mins).
const DOC_TTL_MS = parseInt(process.env.DOC_TTL_MS || "900000", 10)
// Yjs XmlFragment key — MUST match the client (useCollaboration.ts).
const FRAGMENT_KEY = "content"

// Directory for persisting Yjs binary CRDT snapshots on disk across doc evictions/restarts.
const STORAGE_DIR = process.env.STORAGE_DIR || path.resolve(process.cwd(), "storage")
try {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true })
  }
} catch (err) {
  console.warn("[storage] failed to create storage dir:", err)
}

const snapshots = new Snapshots(STORAGE_DIR)
const savedSnapshots = new WeakMap<DocState, { revision: number; done: Promise<void> }>()

function loadDocFromDisk(state: DocState): boolean {
  try {
    const data = snapshots.load(state.articleId)
    if (data?.length) {
      Y.applyUpdate(state.doc, data)
      console.log(`[storage] article=${state.articleId} restored from disk (${data.length} bytes)`)
      return true
    }
  } catch (err) {
    console.error(`[storage] article=${state.articleId} failed to read disk state:`, err)
  }
  return false
}

async function saveDocToDisk(state: DocState): Promise<void> {
  const { articleId, revision } = state
  const previous = savedSnapshots.get(state)
  if (previous?.revision === revision) return previous.done
  try {
    const update = Y.encodeStateAsUpdate(state.doc)
    const done = snapshots.save(articleId, update).catch(err => {
      if (savedSnapshots.get(state)?.revision === revision) savedSnapshots.delete(state)
      console.error(`[storage] article=${articleId} failed to write disk state:`, err)
    })
    savedSnapshots.set(state, { revision, done })
    await done
  } catch (err) {
    console.error(`[storage] article=${articleId} failed to encode disk state:`, err)
  }
}

const messageSync = 0
const messageAwareness = 1

interface ClientInfo {
  can_auto_update?: boolean
  user_id?: number
  guest_id?: string
  nickname: string
  role: "author" | "editor" | "co_author"
}

interface EditingSession {
  id: string
  articleId: number
  identity: ClientInfo
  connections: number
  edited: boolean
  timer: NodeJS.Timeout | null
}

const editingSessions = new Map<string, EditingSession>()
const sessionReports = new Map<string, { session: EditingSession; attempts: number }>()

function startEditingSession(articleId: number, identity: ClientInfo): EditingSession {
  const key = sessionKey(articleId, identity)
  let session = editingSessions.get(key)
  if (!session) {
    session = { id: randomUUID(), articleId, identity, connections: 0, edited: false, timer: null }
    editingSessions.set(key, session)
  }
  session.connections++
  if (session.timer) clearTimeout(session.timer)
  session.timer = null
  return session
}

function sessionKey(articleId: number, identity: ClientInfo): string {
  return `${articleId}:${identity.user_id ?? identity.guest_id}`
}

function endEditingSession(state: DocState, session: EditingSession): void {
  if (--session.connections > 0) return
  const finish = async () => {
    session.timer = null
    if (session.edited && !(await flush(state))) {
      if (session.connections === 0 && !session.timer) session.timer = setTimeout(finish, SESSION_END_DEBOUNCE_MS)
      return
    }
    if (session.connections > 0 || session.timer) return
    editingSessions.delete(sessionKey(session.articleId, session.identity))
    if (session.edited) {
      sessionReports.set(session.id, { session, attempts: 0 })
      await reportSession(session.id)
    }
  }
  session.timer = setTimeout(finish, SESSION_END_DEBOUNCE_MS)
}

async function reportSession(id: string): Promise<void> {
  const report = sessionReports.get(id)
  if (!report) return
  const { session } = report
  try {
    const response = await fetch(`${BACKEND_URL}/api/articles/${session.articleId}/collaboration-finished`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: session.id,
        user_id: session.identity.user_id,
        nickname: session.identity.nickname,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    sessionReports.delete(id)
  } catch (error) {
    console.error(`[session] article=${session.articleId} could not report completion:`, error)
    report.attempts++
    setTimeout(() => void reportSession(id), Math.min(300_000, 5000 * 2 ** report.attempts))
  }
}

interface DocState {
  doc: Y.Doc
  awareness: Awareness
  presenceOwners: Map<number, WebSocket>
  clients: Map<WebSocket, ClientInfo>
  articleId: number
  seeded: boolean
  dirty: boolean
  savedBy?: number
  revision: number
  saving: Promise<boolean> | null
  saveFailures: number
  saveTimer: NodeJS.Timeout | null
  destroyTimer: NodeJS.Timeout | null
}

const states = new Map<number, DocState>()
const applyingFile = new Set<number>()
const readyClients = new WeakSet<WebSocket>()

function getOrCreateDoc(articleId: number): DocState {
  let state = states.get(articleId)
  if (state) return state

  const doc = new Y.Doc()
  const awareness = new Awareness(doc)
  awareness.setLocalState(null)
  const newState: DocState = {
    doc,
    awareness,
    presenceOwners: new Map(),
    clients: new Map(),
    articleId,
    seeded: false,
    dirty: false,
    revision: 0,
    saving: null,
    saveFailures: 0,
    saveTimer: null,
    destroyTimer: null,
  }
  state = newState
  states.set(articleId, state)

  awareness.on("update", ({ added, updated, removed }: {
    added: number[]; updated: number[]; removed: number[]
  }, origin: unknown) => {
    if (origin instanceof WebSocket) {
      for (const id of [...added, ...updated]) newState.presenceOwners.set(id, origin)
    }
    for (const id of removed) newState.presenceOwners.delete(id)
    const changed = [...added, ...updated, ...removed]
    if (changed.length === 0) return
    const payload = encodeAwarenessMessage(newState.awareness, changed)
    newState.clients.forEach((_, ws) => {
      if (ws !== origin && ws.readyState === WebSocket.OPEN) {
        ws.send(payload)
      }
    })
  })

  doc.on("update", (update: Uint8Array, origin: any) => {
    const client = newState.clients.get(origin)
    if (client && client.role !== "author") {
      const session = editingSessions.get(sessionKey(articleId, client))
      if (session) session.edited = true
    }
    newState.revision++
    const payload = encodeSyncMessage(update)
    newState.clients.forEach((_, ws) => {
      if (ws !== origin && ws.readyState === WebSocket.OPEN) {
        ws.send(payload)
      }
    })
    // Only persist real edits — not the initial seed (origin === undefined
    // during seeding, and `seeded` is still false at that point).
    if (newState.seeded && origin && origin !== 'file-committed') {
      // Only a verified author edit may advance the reader snapshot.
      newState.savedBy = client?.role === "author" && client.can_auto_update ? client.user_id : undefined
      scheduleSave(newState)
    }
  })

  // First, attempt to restore from local disk cache
  const loadedFromDisk = loadDocFromDisk(newState)
  if (loadedFromDisk) {
    newState.seeded = true
  }

  return state
}

// ── Seeding: DB markdown → Yjs XmlFragment (once, on first open) ──

async function seedFromBackend(state: DocState): Promise<void> {
  const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
  if (fragment.length > 0) {
    state.seeded = true
    return
  }
  try {
    const res = await fetch(`${BACKEND_URL}/api/articles/${state.articleId}/content`, {
      headers: { Authorization: `Bearer ${SERVICE_TOKEN}` },
    })
    if (!res.ok) {
      console.error(`[seed] article=${state.articleId} backend responded ${res.status}`)
      return
    }
    const data = (await res.json()) as { content?: string }
    if (fragment.length === 0) {
      seedYFragmentFromMarkdown(data.content || "", fragment)
      console.log(`[seed] article=${state.articleId} seeded ${(data.content || "").length} chars`)
      void saveDocToDisk(state)
    }
  } catch (err) {
    console.error(`[seed] article=${state.articleId} error:`, err)
  } finally {
    state.seeded = true
  }
}

// ── Persistence: Yjs XmlFragment → markdown → DB ──

function scheduleSave(state: DocState): void {
  state.dirty = true
  if (state.saveTimer) return
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null
    void persist(state)
  }, SAVE_DEBOUNCE_MS)
}

async function persist(state: DocState): Promise<boolean> {
  while (state.saving) {
    if (!(await state.saving)) return false
  }
  if (!state.dirty) return true
  state.saving = saveToBackend(state)
  try {
    return await state.saving
  } finally {
    state.saving = null
  }
}

async function saveToBackend(state: DocState): Promise<boolean> {
  state.dirty = false
  try {
    const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
    if (fragment.length === 0) {
      // Never clobber a real article with an empty doc (e.g. failed seed).
      return false
    }
    const content = yFragmentToMarkdown(fragment)
    const savedBy = state.savedBy
    await saveDocToDisk(state)

    const res = await fetch(`${BACKEND_URL}/api/articles/${state.articleId}/sync-state`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_TOKEN}`,
      },
      body: JSON.stringify({ content, saved_by: savedBy }),
    })
    if (!res.ok) {
      console.error(`[persist] article=${state.articleId} backend responded ${res.status}`)
      retryPersist(state)
      return false
    } else {
      state.saveFailures = 0
      console.log(`[persist] article=${state.articleId} saved ${content.length} chars`)
      return true
    }
  } catch (err) {
    console.error(`[persist] article=${state.articleId} error:`, err)
    retryPersist(state)
    return false
  }
}

// Re-arm a failed save with a cap, so a persistent error can't hot-loop.
function retryPersist(state: DocState): void {
  state.saveFailures += 1
  if (state.saveFailures > MAX_SAVE_RETRIES) {
    console.error(`[persist] article=${state.articleId} giving up after ${state.saveFailures} failures`)
    return
  }
  state.dirty = true
  scheduleSave(state)
}

async function flush(state: DocState): Promise<boolean> {
  if (state.saveTimer) {
    clearTimeout(state.saveTimer)
    state.saveTimer = null
  }
  if (state.dirty || state.saving) {
    return persist(state)
  } else {
    await saveDocToDisk(state)
    return true
  }
}

function scheduleIdleDestroy(state: DocState): void {
  if (state.clients.size > 0) return
  if (state.destroyTimer) clearTimeout(state.destroyTimer)
  state.destroyTimer = setTimeout(() => {
    if (state.clients.size === 0) {
      if (state.dirty || state.saving || applyingFile.has(state.articleId)) {
        scheduleIdleDestroy(state)
        return
      }
      states.delete(state.articleId)
      state.doc.destroy()
    }
  }, DOC_TTL_MS)
}

// ── Message encoding helpers ──

function encodeSyncMessage(update: Uint8Array): Buffer {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, messageSync)
  encoding.writeVarUint(enc, messageYjsUpdate)
  encoding.writeVarUint8Array(enc, update)
  return Buffer.from(encoding.toUint8Array(enc))
}

function encodeSyncStep1(doc: Y.Doc): Buffer {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, messageSync)
  encoding.writeVarUint(enc, messageYjsSyncStep1)
  encoding.writeVarUint8Array(enc, Y.encodeStateVector(doc))
  return Buffer.from(encoding.toUint8Array(enc))
}

function encodeSyncStep2(update: Uint8Array): Buffer {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, messageSync)
  encoding.writeVarUint(enc, messageYjsSyncStep2)
  encoding.writeVarUint8Array(enc, update)
  return Buffer.from(encoding.toUint8Array(enc))
}

function encodeAwarenessMessage(awareness: Awareness, changed: number[]): Buffer {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, messageAwareness)
  encoding.writeVarUint8Array(enc, encodeAwarenessUpdate(awareness, changed))
  return Buffer.from(encoding.toUint8Array(enc))
}

function handleMessage(state: DocState, ws: WebSocket, uint8: Uint8Array): void {
  const dec = decoding.createDecoder(uint8)
  const outerType = decoding.readVarUint(dec)

  if (outerType === messageSync) {
    const innerType = decoding.readVarUint(dec)
    if (innerType === messageYjsUpdate) {
      const update = decoding.readVarUint8Array(dec)
      Y.applyUpdate(state.doc, update, ws)
    } else if (innerType === messageYjsSyncStep1) {
      const sv = decoding.readVarUint8Array(dec)
      const missing = Y.encodeStateAsUpdate(state.doc, sv)
      // Always reply with syncStep2 (even when the diff is empty) so the client
      // reliably flips to `synced` — including on reconnect / already-synced.
      ws.send(encodeSyncStep2(missing))
    } else if (innerType === messageYjsSyncStep2) {
      const update = decoding.readVarUint8Array(dec)
      Y.applyUpdate(state.doc, update, ws)
    }
  } else if (outerType === messageAwareness) {
    const awarenessUpdate = decoding.readVarUint8Array(dec)
    applyAwarenessUpdate(state.awareness, awarenessUpdate, ws)
  }
}

// ── Utilities ──

function getQueryParams(url: string | undefined): URLSearchParams {
  return new URLSearchParams(url?.split("?")[1])
}

function heartbeat(ws: WebSocket, validate?: () => Promise<Response>) {
  let alive = true
  let validating = false
  ws.on("pong", () => { alive = true })
  const pingTimer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return
    if (!alive) {
      ws.terminate()
      return
    }
    alive = false
    ws.ping()
    if (validate && !validating) {
      validating = true
      void validate().then(async (response) => {
        await response.body?.cancel()
        if ([401, 403, 404].includes(response.status)) ws.close(4003, "Access expired")
      }).catch(() => {
        console.warn("[ws] could not revalidate access")
      }).finally(() => { validating = false })
    }
  }, 15_000)
  ws.on("close", () => clearInterval(pingTimer))
  ws.on("error", () => clearInterval(pingTimer))
}

// ── Server ──

const MAX_PAYLOAD_BYTES = 1 * 1024 * 1024 // 1 MB
const MAX_CONNECTIONS_PER_IP = 25

const connectionsByIP = new Map<string, number>()

function getClientIP(req: any): string {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "unknown"
  )
}

async function reloadArticleContent(articleId: number, content: string | null): Promise<void> {
  let targetContent = content
  if (targetContent === null) {
    try {
      const res = await fetch(`${BACKEND_URL}/api/articles/${articleId}/content`, {
        headers: { Authorization: `Bearer ${SERVICE_TOKEN}` },
      })
      if (res.ok) {
        const data = (await res.json()) as { content?: string }
        targetContent = data.content || ""
      }
    } catch (err) {
      console.error(`[reload] article=${articleId} failed to fetch from backend:`, err)
    }
  }

  const state = states.get(articleId)
  if (state) {
    if (targetContent !== null) {
      const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
      const currentMarkdown = yFragmentToMarkdown(fragment)
      if (currentMarkdown !== targetContent) {
        state.doc.transact(() => {
          fragment.delete(0, fragment.length)
          seedYFragmentFromMarkdown(targetContent, fragment)
        }, "reload-article")
        console.log(`[reload] article=${articleId} re-seeded in-memory (${targetContent.length} chars) and broadcast to ${state.clients.size} clients`)
        await saveDocToDisk(state)
      }
    }
  } else {
    // If not in memory, evict any stale cached .ydoc on disk so next open seeds fresh from DB
    try {
      await snapshots.remove(articleId)
    } catch (err) {
      console.warn(`[reload] article=${articleId} failed to delete disk snapshot:`, err)
    }
  }
}

// A file replacement must not race a debounced room save. The database
// commits the receipt with the text before we broadcast the accepted change.
async function applyFile(articleId: number, req: http.IncomingMessage, res: http.ServerResponse) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 64 * 1024 * 1024) return res.writeHead(413).end()
    chunks.push(chunk)
  }
  const body = Buffer.concat(chunks)
  const { change: { expected, content } } = JSON.parse(body.toString('utf8'))
  const state = states.get(articleId)
  const clients = [...(state?.clients.keys() ?? [])]
  if (applyingFile.has(articleId) || clients.some(ws => !readyClients.has(ws))) {
    return res.writeHead(423).end()
  }
  applyingFile.add(articleId)
  clients.forEach(ws => ws.pause())
  try {
    if (state && (state.dirty || state.saving) && !await flush(state)) return res.writeHead(503).end()
    const fragment = state && clients.length ? state.doc.getXmlFragment(FRAGMENT_KEY) : null
    if (fragment) {
      const current = yFragmentToMarkdown(fragment)
      if (createHash('sha256').update(current).digest('hex') !== expected) return res.writeHead(409).end()
      const probe = new Y.Doc()
      try {
        const next = probe.getXmlFragment(FRAGMENT_KEY)
        seedYFragmentFromMarkdown(content, next)
        if (yFragmentToMarkdown(next) !== content) return res.writeHead(422).end()
      } finally { probe.destroy() }
    }
    const result = await fetch(BACKEND_URL + '/api/file-sync/internal/commit/' + articleId, {
      method: 'POST', body, signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + SERVICE_TOKEN, 'Content-Type': 'application/json' },
    })
    if (!result.ok) return res.writeHead(result.status).end()
    const receipt = await result.json() as { replayed?: boolean }
    if (!receipt.replayed) {
      if (state && fragment) {
        state.doc.transact(() => {
          fragment.delete(0, fragment.length)
          seedYFragmentFromMarkdown(content, fragment)
        }, 'file-committed')
        await saveDocToDisk(state)
      } else {
        if (state?.destroyTimer) clearTimeout(state.destroyTimer)
        states.delete(articleId)
        state?.doc.destroy()
        await snapshots.remove(articleId)
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(receipt))
  } finally {
    applyingFile.delete(articleId)
    clients.forEach(ws => ws.resume())
  }
}

const guestSockets = new Set<WebSocket>()

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/internal/disconnect-guests") {
    if (!SERVICE_TOKEN || req.headers.authorization !== "Bearer " + SERVICE_TOKEN) {
      res.writeHead(403).end()
      return
    }
    for (const guest of guestSockets) guest.close(4003, "Server is private")
    res.writeHead(204).end()
    return
  }
  const file = req.url?.match(/^\/internal\/file-sync\/(\d+)$/)
  if (req.method === 'POST' && file) {
    if (req.headers.authorization !== 'Bearer ' + SERVICE_TOKEN) {
      res.writeHead(403).end()
      return
    }
    void applyFile(Number(file[1]), req, res).catch(() => res.writeHead(503).end())
    return
  }
  if (req.method === 'POST' && req.url === '/internal/suggestion') {
    if (req.headers.authorization !== 'Bearer ' + SERVICE_TOKEN) {
      res.writeHead(403).end()
      return
    }
    void (async () => {
      const parts: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 65536) return void res.writeHead(413).end()
        parts.push(chunk)
      }
      const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
      const { articleId } = input
      if (!Number.isSafeInteger(articleId) || articleId < 1) return void res.writeHead(400).end()
      const state = getOrCreateDoc(articleId)
      try {
        if (!state.seeded) await seedFromBackend(state)
        if (!state.seeded || applyingFile.has(articleId)) return void res.writeHead(409).end()
        const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
        // A dormant room can still hold an older disk snapshot after a REST edit.
        if (!fragment.length || (!state.clients.size && !state.dirty && !state.saving &&
          createHash('sha256').update(yFragmentToMarkdown(fragment)).digest('hex') !== input.baseHash)) {
          return void res.writeHead(409).end()
        }
        const changed = state.doc.transact(() => suggestText(fragment, input, randomUUID()), 'suggestion')
        if (!changed) return void res.writeHead(409).end()
        state.dirty = true
        res.writeHead(await flush(state) ? 204 : 503).end()
      } finally {
        scheduleIdleDestroy(state)
      }
    })().catch(() => res.writeHead(503).end())
    return
  }

  if (req.method === 'POST' && req.url === '/internal/restore-publication') {
    if (req.headers.authorization !== 'Bearer ' + SERVICE_TOKEN) {
      res.writeHead(403).end()
      return
    }
    void (async () => {
      const parts: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 15 * 1024 * 1024) {
          res.writeHead(413).end()
          return
        }
        parts.push(chunk)
      }
      const { articleId, expected, content } = JSON.parse(Buffer.concat(parts).toString('utf8'))
      if (applyingFile.has(articleId)) return void res.writeHead(409).end()
      const state = states.get(articleId)
      if (!state?.seeded || !state.clients.size || typeof content !== 'string' || typeof expected !== 'string') {
        res.writeHead(409).end()
        return
      }
      const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
      const current = yFragmentToMarkdown(fragment)
      if (current !== expected) {
        res.writeHead(409).end()
        return
      }
      // Parse before touching the live fragment. Refuse a lossy round trip.
      const probe = new Y.Doc()
      try {
        const candidate = probe.getXmlFragment(FRAGMENT_KEY)
        seedYFragmentFromMarkdown(content, candidate)
        if (yFragmentToMarkdown(candidate) !== content) {
          res.writeHead(409).end()
          return
        }
      } finally {
        probe.destroy()
      }
      state.doc.transact(() => {
        fragment.delete(0, fragment.length)
        seedYFragmentFromMarkdown(content, fragment)
      }, 'restore-publication')
      res.writeHead(await flush(state) ? 204 : 503).end()
    })().catch(() => res.writeHead(503).end())
    return
  }
  // Resolve reader task identities against the reviewed edition, never
  // against the live room, where a different task may occupy this position.
  if (req.method === "POST" && req.url === "/internal/publication-tasks") {
    if (req.headers.authorization !== 'Bearer ' + SERVICE_TOKEN) {
      res.writeHead(403).end()
      return
    }
    void (async () => {
      const parts: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 15 * 1024 * 1024) {
          res.writeHead(413).end()
          return
        }
        parts.push(chunk)
      }
      const ids: string[] = []
      visitTasks(parseMarkdown(Buffer.concat(parts).toString('utf8')), (_, __, id) => ids.push(id))
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(ids))
    })().catch(() => res.writeHead(503).end())
    return
  }
  if (req.method === "POST" && req.url?.split("?")[0] === "/internal/task-state") {
    if (req.headers.authorization !== `Bearer ${SERVICE_TOKEN}`) {
      res.writeHead(403).end()
      return
    }
    const params = new URLSearchParams(req.url.split("?")[1])
    const articleId = Number(params.get("articleId"))
    const taskId = params.get("taskId")
    const checked = params.get("checked")
    if (!Number.isSafeInteger(articleId) || articleId < 1 || !taskId || !/^\d+:\d+:\d+$/.test(taskId) ||
      (checked !== "true" && checked !== "false")) {
      res.writeHead(400).end()
      return
    }
    const state = getOrCreateDoc(articleId)
    void (async () => {
      if (!state.seeded) await seedFromBackend(state)
      const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
      if (fragment.length === 0) {
        res.writeHead(503).end()
        return
      }
      const changed = state.doc.transact(() => setTaskState(fragment, taskId, checked === "true"), "shared-task")
      if (!changed) {
        res.writeHead(409).end()
        return
      }
      // An idempotent retry must also wait for an earlier write to reach the database.
      state.dirty = true
      res.writeHead(await flush(state) ? 204 : 503).end()
    })().catch((err) => {
      console.error(`[task] article=${articleId} error:`, err)
      res.writeHead(503).end()
    }).finally(() => scheduleIdleDestroy(state))
    return
  }

  if (req.method === "POST" && req.url?.startsWith("/internal/reload-article")) {
    const authHeader = req.headers.authorization || ""
    if (authHeader !== `Bearer ${SERVICE_TOKEN}`) {
      res.writeHead(403, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "Forbidden" }))
      return
    }

    const params = getQueryParams(req.url)
    const articleId = Number(params.get("articleId"))
    if (!articleId || isNaN(articleId)) {
      res.writeHead(400, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "Missing or invalid articleId" }))
      return
    }

    let body = ""
    req.on("data", (chunk) => {
      body += chunk
    })
    req.on("end", async () => {
      try {
        let content: string | null = null
        if (body) {
          try {
            content = JSON.parse(body).content ?? null
          } catch {
            // ignore
          }
        }
        await reloadArticleContent(articleId, content)
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ status: "ok", articleId }))
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ error: err.message }))
      }
    })
    return
  }

  if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ status: "ok", service: "collab-server" }))
    return
  }

  res.writeHead(404)
  res.end()
})

const wss = new WebSocketServer({
  server,
  maxPayload: MAX_PAYLOAD_BYTES,
  perMessageDeflate: {
    zlibDeflateOptions: {
      chunkSize: 1024,
      memLevel: 7,
      level: 3,
    },
    zlibInflateOptions: { chunkSize: 10 * 1024 },
    clientNoContextTakeover: true,
    serverNoContextTakeover: true,
    serverMaxWindowBits: 10,
    concurrencyLimit: 10,
    threshold: 1024,
  },
})

wss.on("connection", async (ws, req) => {
  const clientIP = getClientIP(req)
  const currentConns = connectionsByIP.get(clientIP) || 0
  if (currentConns >= MAX_CONNECTIONS_PER_IP) {
    ws.close(4029, "Too many connections from this IP")
    return
  }
  connectionsByIP.set(clientIP, currentConns + 1)

  ws.on("close", () => {
    const count = connectionsByIP.get(clientIP) || 1
    if (count <= 1) connectionsByIP.delete(clientIP)
    else connectionsByIP.set(clientIP, count - 1)
  })

  const params = getQueryParams(req.url)
  const articleId = Number(params.get("articleId"))
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1] ?? params.get("token")
  const guestToken = params.get("guestToken")
  const fileSync = params.get("fileSync") === "1"

  if (!Number.isSafeInteger(articleId) || articleId < 1 || (!token && !guestToken)) {
    ws.close(4001, "Missing articleId or token")
    return
  }

  if (guestToken) {
    guestSockets.add(ws)
    ws.once("close", () => guestSockets.delete(ws))
  }

  // Buffer messages immediately so that incoming client frames (like initial syncStep1)
  // are captured even while authentication and document initialization are in flight.
  let initialized = false
  const pending: Uint8Array[] = []
  let pendingBytes = 0
  let editingSession: EditingSession | null = null
  let docState: DocState | null = null

  const verifyIdentity = () => fetch(`${BACKEND_URL}/api/articles/${articleId}/collaboration-identity`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SERVICE_TOKEN}`,
      ...(fileSync ? { "X-File-Sync": "1" } : {}),
      ...(guestToken ? { "X-Guest-Token": guestToken } : { "X-User-Token": token ?? "" }),
    },
    signal: AbortSignal.timeout(5000),
  })
  heartbeat(ws, verifyIdentity)

  // A file client cannot replay updates after a session is revoked or the
  // exchange flag is disabled. Preserve frame order across the access check.
  let dispatchChain = Promise.resolve()
  let queued = 0
  function dispatchFrame(state: DocState, frame: Uint8Array) {
    if (!fileSync || frame[0] !== messageSync || frame[1] === messageYjsSyncStep1) {
      handleMessage(state, ws, frame)
      return
    }
    if (++queued > 128) {
      ws.close(1013, 'Too many changes waiting for access validation')
      return
    }
    dispatchChain = dispatchChain.then(async () => {
      if (ws.readyState !== WebSocket.OPEN) return
      const response = await verifyIdentity()
      await response.body?.cancel()
      if (!response.ok) return ws.close(4003, 'File access expired')
      if (applyingFile.has(articleId)) return ws.close(1013, 'Reconcile after file update')
      if (ws.readyState === WebSocket.OPEN) handleMessage(state, ws, frame)
    }).catch(() => ws.close(1011, 'File validation failed')).finally(() => { queued-- })
  }

  ws.on("message", (data) => {
    try {
      const uint8 = new Uint8Array(
        data instanceof Buffer ? data : Buffer.from(data as ArrayBuffer),
      )
      if (!initialized || !docState) {
        pendingBytes += uint8.byteLength
        if (pendingBytes > MAX_PAYLOAD_BYTES || pending.length >= 128) {
          ws.close(1009, "Too many messages before initialization")
          return
        }
        pending.push(uint8)
        return
      }
      dispatchFrame(docState, uint8)
    } catch (err) {
      console.error("[ws] message error:", err)
    }
  })

  ws.on("close", (code, reason) => {
    if (docState) {
      docState.clients.delete(ws)
      const departed = [...docState.presenceOwners]
        .filter(([, owner]) => owner === ws).map(([id]) => id)
      removeAwarenessStates(docState.awareness, departed, ws)
      if (editingSession) endEditingSession(docState, editingSession)
      console.log(`[ws] disconnect article=${articleId} clients=${docState.clients.size} code=${code} reason=${reason}`)
      if (docState.clients.size === 0) {
        void flush(docState)
        scheduleIdleDestroy(docState)
      }
    } else {
      console.log(`[ws] disconnect before auth article=${articleId} code=${code} reason=${reason}`)
    }
  })

  ws.on("error", (err) => {
    console.error(`[ws] error article=${articleId}:`, err.message)
  })

  let identity: ClientInfo
  try {
    const response = await verifyIdentity()
    if (!response.ok) {
      await response.body?.cancel()
      const unavailable = response.status >= 500
      ws.close(unavailable ? 1011 : 4003, unavailable ? "Authentication unavailable" : "Access denied for this article")
      return
    }
    identity = await response.json() as ClientInfo
  } catch (err) {
    console.error(`[ws] auth error for article=${articleId}:`, err)
    ws.close(1011, "Authentication verification unavailable")
    return
  }
  if (ws.readyState !== WebSocket.OPEN) return

  if (applyingFile.has(articleId)) {
    ws.close(1013, 'Retry after file update')
    return
  }
  const state = getOrCreateDoc(articleId)
  docState = state
  if (state.destroyTimer) {
    clearTimeout(state.destroyTimer)
    state.destroyTimer = null
  }
  state.clients.set(ws, identity)
  if (identity.role !== "author") editingSession = startEditingSession(articleId, identity)

  // Smart Seeding:
  // If the document has not yet been seeded (neither in-memory nor from disk):
  if (!state.seeded) {
    let clientHasState = false
    for (const msg of pending) {
      try {
        const dec = decoding.createDecoder(msg)
        const outer = decoding.readVarUint(dec)
        if (outer === messageSync) {
          const inner = decoding.readVarUint(dec)
          if (inner === messageYjsSyncStep1) {
            const sv = decoding.readVarUint8Array(dec)
            const decodedSV = Y.decodeStateVector(sv)
            if (decodedSV.size > 0) {
              clientHasState = true
              break
            }
          }
        }
      } catch (err) {
        // ignore decoding errors
      }
    }

    if (clientHasState) {
      console.log(`[ws] article=${articleId} client has existing Yjs state (${clientHasState}), skipping DB seed to prevent duplication`)
      state.seeded = true
    } else {
      await seedFromBackend(state)
    }
  } else if (state.clients.size === 1 && !state.dirty && !state.saving) {
    // If state was already seeded (e.g. from disk snapshot) and this is the first client connecting,
    // verify against the backend in case content was updated externally via REST while collab-server was idle.
    const revision = state.revision
    try {
      const res = await fetch(`${BACKEND_URL}/api/articles/${articleId}/content`, {
        headers: { Authorization: `Bearer ${SERVICE_TOKEN}` },
      })
      if (res.ok) {
        const data = (await res.json()) as { content?: string }
        const backendContent = data.content || ""
        const fragment = state.doc.getXmlFragment(FRAGMENT_KEY)
        const currentMarkdown = yFragmentToMarkdown(fragment)
        if (state.revision === revision && fragment.length > 0 && currentMarkdown !== backendContent) {
          console.log(`[ws] article=${articleId} DB content differs from disk snapshot on connect, re-seeding (${backendContent.length} chars)`)
          state.doc.transact(() => {
            fragment.delete(0, fragment.length)
            seedYFragmentFromMarkdown(backendContent, fragment)
          }, "initial-db-sync")
          await saveDocToDisk(state)
        }
      }
    } catch (err) {
      console.warn(`[ws] article=${articleId} failed to check backend content on first connect:`, err)
    }
  }

  if (ws.readyState !== WebSocket.OPEN) return

  ws.send(encodeSyncStep1(state.doc))
  const present = [...state.awareness.getStates().keys()]
  if (present.length) ws.send(encodeAwarenessMessage(state.awareness, present))

  initialized = true
  readyClients.add(ws)
  for (const msg of pending) {
    try {
      dispatchFrame(state, msg)
    } catch (err) {
      console.error("[ws] buffered message error:", err)
    }
  }
  pending.length = 0
})

server.listen({ port: PORT, host: process.env.COLLAB_BIND_HOST }, () => {
  console.log(`[collab-server] listening on port ${PORT}`)
})

async function shutdown() {
  console.log("[collab-server] shutting down, flushing docs...")
  const saved = await Promise.all([...states.values()].map(async (state) => {
    return await flush(state) ? state.articleId : null
  }))
  for (const session of editingSessions.values()) {
    if (session.timer) clearTimeout(session.timer)
    if (session.edited && saved.includes(session.articleId)) {
      sessionReports.set(session.id, { session, attempts: 0 })
    }
  }
  await Promise.allSettled([...sessionReports.keys()].map(reportSession))
  await snapshots.drain()
  process.exit(0)
}

process.on("SIGTERM", shutdown)
process.on("SIGINT", shutdown)
