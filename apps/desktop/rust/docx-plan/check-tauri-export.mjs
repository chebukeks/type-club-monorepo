// Run from apps/desktop. Compare uncompressed parts, independent of ZIP order.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { cleanExportMarkdown } from '../../electron/docxPlan.ts'
import { markdownToDocxBuffer } from '../../electron/docxExporter.ts'
import { docxTokens } from '../../src/utils/docxTokens.ts'
import { samples } from './samples.mjs'

const layout = process.argv.includes('--word-layout')
const longDocument = Array.from({ length: 10 }, (_, i) => [
  '## Раздел ' + (i + 1),
  'Текст с **выделением**, *курсивом* и формулой $x + y$. '.repeat(4),
  '> Цитата для проверки отступов и переноса строк.',
  '| Номер | Значение | Единицы |\n|---|---|---|\n| ' + (i + 1) + ' | 250 | мм |',
  '1. Первый пункт\n2. Второй пункт',
].join('\n\n')).join('\n\n')
const inputs = [...samples, longDocument,
  '1. first\n2. second\n\n- bullet\n\n1. again',
  '| a | b | c |\n|---|---|---|\n| **bold** | ~~strike~~ | x |',
  '> "цитата" & \'текст\'\n\n$x < y$ и $x > y$\n\n~~~\n<&>\n~~~',
]
const cases = ['standard', 'gost'].flatMap(preset => inputs.map(markdown => ({ preset, markdown })))
const dir = mkdtempSync(join(tmpdir(), 'tc-docx-'))
const parts = zip => Object.keys(zip.files).filter(name => !zip.files[name].dir).sort()

async function content(zip, name) {
  const bytes = await zip.file(name).async('nodebuffer')
  if (name !== 'docProps/core.xml') return bytes
  const core = bytes.toString()
  assert.ok(!core.includes('2000-01-01T00:00:00.000Z'))
  return Buffer.from(core.replace(/(<dcterms:(?:created|modified) [^>]+>)[^<]+/g, '$1'))
}

try {
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases.map(({ preset, markdown }) =>
    [preset === 'gost', docxTokens(cleanExportMarkdown(markdown))])))
  execFileSync('cargo', ['test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    'compare_docx_exports', '--', '--ignored'], { stdio: 'inherit', env: { ...process.env, TC_DOCX_FIXTURES: dir } })
  for (const [i, { preset, markdown }] of cases.entries()) {
    const bytes = await markdownToDocxBuffer(markdown, { preset })
    if (layout && markdown === longDocument) {
      writeFileSync(join(dir, preset + '-electron.docx'), bytes)
      writeFileSync(join(dir, preset + '-rust.docx'), readFileSync(join(dir, i + '.docx')))
    }
    const reference = await JSZip.loadAsync(bytes)
    const actual = await JSZip.loadAsync(readFileSync(join(dir, i + '.docx')), { checkCRC32: true })
    assert.deepEqual(parts(actual), parts(reference))
    for (const name of parts(reference)) {
      const expected = await content(reference, name)
      const result = await content(actual, name)
      if (!result.equals(expected)) {
        let n = 0
        while (result[n] === expected[n]) n++
        const sample = b => b.subarray(Math.max(0, n - 45), n + 100).toString()
        assert.fail([preset, i, name, n, sample(expected), sample(result)].join('\n'))
      }
    }
  }
  console.log(cases.length, 'DOCX exports matched Electron')
  if (layout) execFileSync('python', ['rust/docx-plan/word-layout.py', dir], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
