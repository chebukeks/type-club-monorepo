import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { loadWorkspaceFs } from '../../electron/workspaceFs.ts'

const binding = createRequire(import.meta.url)('../workspace-scan/workspace_scan.node')
const root = await mkdtemp(path.join(tmpdir(), 'type-club-bench-'))
try {
  for (let i = 0; i < 80; i++) {
    const dir = path.join(root, 'Раздел ' + i)
    await mkdir(dir)
    await Promise.all(Array.from({ length: 25 }, (_, j) =>
      writeFile(path.join(dir, 'Заметка ' + j + (j < 20 ? '.md' : '.txt')), '')
    ))
  }
  assert.equal((await binding.scanWorkspace(root)).length, 1680)
  process.env.TYPE_CLUB_RUST_FS = '0'
  const ts = loadWorkspaceFs()
  process.env.TYPE_CLUB_RUST_FS = '1'
  const rust = loadWorkspaceFs()
  const expected = await ts.readDir(root)
  assert.equal(expected.length, 80)
  assert.deepEqual(await rust.readDir(root), expected)
  const times = { ts: [], rust: [] }
  for (let i = 0; i < 24; i++) {
    for (const mode of i % 2 ? ['ts', 'rust'] : ['rust', 'ts']) {
      const reader = mode === 'ts' ? ts : rust
      const start = performance.now()
      const result = await reader.readDir(root)
      const elapsed = performance.now() - start
      assert.equal(result.length, 80)
      if (i >= 3) times[mode].push(elapsed)
    }
  }
  for (const [mode, samples] of Object.entries(times)) {
    samples.sort((a, b) => a - b)
    console.log(mode, 'median ms', samples[10].toFixed(2))
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
