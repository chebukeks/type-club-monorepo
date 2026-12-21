// Stage 0, Node 24. Only disposable files and a local SQLite model are used.
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { documentPlan } from '../../apps/desktop/src/utils/syncPlan.ts'
import { parseMarkdown, serializeMarkdown } from '../../packages/editor/src/editor/markdownConfig.ts'
import { reconcileMarkdown } from '../../packages/editor/src/editor/reconcileMarkdown.ts'

const root = await mkdtemp(join(tmpdir(), 'tc-stage0-'))
const dbFile = join(root, 'state.sqlite')
const docDir = join(root, 'docs')
const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: docDir, encoding: 'utf8' }).trim()
const count = 3000
const report = { count, workers: 4 }
const delay = monitorEventLoopDelay({ resolution: 10 })
let db

// Model a lost response after a transaction on a server with an operation
// identity unique to the account, then replay after reopening the database.
async function recovery() {
  db = new DatabaseSync(dbFile)
  db.exec('CREATE TABLE articles(id INTEGER PRIMARY KEY, owner INT, op TEXT, body TEXT, UNIQUE(owner, op))')
  const create = (owner, op, body) => {
    db.prepare('INSERT INTO articles(owner,op,body) VALUES(?,?,?) ON CONFLICT(owner,op) DO NOTHING').run(owner, op, body)
    const saved = db.prepare('SELECT id,body FROM articles WHERE owner=? AND op=?').get(owner, op)
    if (saved.body !== body) throw Error('operation reused with different body')
    return saved.id
  }
  const pending = join(root, 'pending.json')
  await writeFile(pending, JSON.stringify([1, 'operation', 'local source']))
  const first = create(1, 'operation', 'local source')
  db.close()
  db = new DatabaseSync(dbFile)
  const retry = create(...JSON.parse(await readFile(pending, 'utf8')))
  assert.equal(first, retry)
  assert.throws(() => create(1, 'operation', 'other'))
  assert.equal(db.prepare('SELECT count(*) AS n FROM articles').get().n, 1)
  assert.notEqual(create(2, 'operation', 'different account'), first)
  db.close()
  db = undefined
}

async function pool(items, action) {
  const queue = items.values()
  await Promise.all(Array.from({ length: report.workers }, async () => {
    for (const item of queue) await action(item)
  }))
}

try {
  await recovery()
  await mkdir(docDir)
  git('init', '-q', '-b', 'main')
  const branch = () => git('symbolic-ref', '--short', 'HEAD')
  const paths = ['docs/guide.md', 'internal/private.md', 'node_modules/readme.md', '.git/x.md']
  const plan = () => documentPlan(paths, 'internal/', 'main', branch())
  assert.deepEqual(plan().files, ['docs/guide.md'])
  git('symbolic-ref', 'HEAD', 'refs/heads/experiment')
  assert.deepEqual(plan().files, [])
  git('symbolic-ref', 'HEAD', 'refs/heads/main')
  assert.deepEqual(plan().files, ['docs/guide.md'])

  const samples = {
    bom: '\uFEFF# Заголовок\r\n\r\nТекст\r\n', html: '<aside>text</aside>\n',
    frontMatter: '---\ntitle: value\n---\n\nBody', table: '| A | B |\n|:-:|--:|\n| 1 | 2 |',
    block: '::: unknown\n[[note]]\n:::', simple: 'Plain text',
  }
  report.visualChanges = Object.entries(samples).filter(([, source]) =>
    serializeMarkdown(parseMarkdown(source)) !== source).map(([name]) => name)

  const payload = 'a'.repeat(8192)
  const names = Array.from({ length: count }, (_, i) => i + '.md')
  await pool(names, name => writeFile(join(docDir, name), payload))
  const start = performance.now()
  const rss = process.memoryUsage().rss
  delay.enable()
  const selected = documentPlan(await readdir(docDir), '', 'main', branch())
  assert.equal(selected.files.length, count)
  let bytes = 0
  await pool(selected.files, async name => {
    const file = join(docDir, name)
    const source = await readFile(file, 'utf8')
    assert.equal(source, payload)
    const info = await stat(file)
    bytes += info.size
    assert.equal(reconcileMarkdown(source, source, source)[0].text, source)
  })
  delay.disable()
  assert.equal(bytes, count * Buffer.byteLength(payload))
  report.elapsedMs = Math.round(performance.now() - start)
  report.eventLoopMaxMs = Math.round(delay.max / 1e6)
  report.fileBytes = bytes
  report.rssDeltaMiB = Math.round((process.memoryUsage().rss - rss) / 1048576)
  report.peakRssKiB = process.resourceUsage().maxRSS
  console.log(JSON.stringify(report))
} finally {
  delay.disable()
  db?.close()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
