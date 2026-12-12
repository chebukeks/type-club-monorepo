import { readFileSync } from 'node:fs'
import { cleanExportMarkdown, planDocx, shadowStats } from './shadow/docx-plan.shadow.ts'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import JSZip from 'jszip'
import { createHash } from 'node:crypto'
const samples = [
  "",
  "---\ntitle: ignored\n---\n# Заголовок.\n\n## Второй.\n\n### Третий\n\n#### 4\n\n##### 5\n\n###### 6\n\nОбычный **жирный *курсив*** ~~зачёркнутый~~ `code` 😀 & < > [ссылка](https://example.com)\nперенос  \nстроки ![alt](img.png)\n\n> цитата **текст**\n\n- item\n  - child\n- ещё\n\n1. one\n2. two\n\n---\n\n```js\nlet x = 1\n\nx++\n```\n\n    indented\n\n$x$ и $y^2$\n\n$$\n\\frac{a}{b}\n$$\n\n| A | **B** |\n|---|---|\n| *ячейка* | $x$ |\n| | `test` |",
  "+++\r\ntitle = \"title\"\r\n+++\r\n<span class=\"suggestion-delete\">removed</span><span class=\"suggestion-insert\">added</span><span class=\"suggestion-note\">note</span>\r\n\r\n> 1. **nested**\r\n\r\n$$a+b$$"
]
async function digest(buffer) {
  const zip = await JSZip.loadAsync(buffer)
  const hash = createHash('sha256')
  for (const name of Object.keys(zip.files).sort()) {
    if (zip.files[name].dir) continue
    const bytes = await zip.file(name).async('nodebuffer')
    hash.update(name).update('\0')
    hash.update(name === 'docProps/core.xml'
      ? bytes.toString().replace(/(<dcterms:(?:created|modified) [^>]+>)[^<]+/g, '$1')
      : bytes)
  }
  return hash.digest('hex')
}

// Captured before extracting the planner, from the exporter at 95ff7f9.
const expected = {
  standard: [
    '6eba210ddf0d8229c5480579990137814906a4839bc88da745e9e86456f8626f',
    '1fa5011ac3346117868ad346a4339cfdef2a3114488336bd3cd3e82aadf13115',
    'a881c086e49e5f592caf64a6e6c7946c3ca01e85d909cc9c1f8af66e7787097b',
  ],
  gost: [
    'a0134a527ffc934804580c70fdab0b91621dc30c20339568a0483632a4e2e7b1',
    'b6d016ec9f9c1809f14877af8009abfc28bedd07ff53be395fabbdfc0552ebc9',
    '7cb84d1fede707c63523f7cda97a4756c4bedbda75e22dc27fb55443fa410291',
  ],
}

test('standard and GOST exports retain every DOCX part except timestamps', async t => {
  const binding = createRequire(import.meta.url)('./index.cjs')
  const clean = t.mock.method(binding, 'cleanExportMarkdown')
  const plan = t.mock.method(binding, 'planDocx')
  const previous = process.env.TYPE_CLUB_RUST_EXPORT
  t.after(() => {
    if (previous === undefined) delete process.env.TYPE_CLUB_RUST_EXPORT
    else process.env.TYPE_CLUB_RUST_EXPORT = previous
  })
  for (const mode of ['0', '1']) {
    process.env.TYPE_CLUB_RUST_EXPORT = mode
    const { markdownToDocxBuffer } = await import('../../electron/docxExporter.ts?mode=' + mode)
    for (const preset of ['standard', 'gost']) {
      for (const [i, markdown] of samples.entries()) {
        const archive = await markdownToDocxBuffer(markdown, { preset })
        assert.equal(await digest(archive), expected[preset][i], mode + '/' + preset + '/' + i)
      }
    }
    for (const mock of [clean, plan]) {
      assert.equal(mock.mock.callCount(), mode === '1' ? 6 : 0)
      assert.ok(mock.mock.calls.every(call => !call.error))
    }
  }
})

test('combined Markdown and token streams agree in shadow mode', () => {
  const cases = readFileSync(new URL('./inputs.jsonl', import.meta.url), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line))
  let calls = 0
  for (const a of cases) {
    for (const b of cases) {
      if (a.fn !== b.fn) continue
      if (a.fn === 'cleanExportMarkdown') {
        cleanExportMarkdown(a.args[0] + '\n' + b.args[0])
      } else {
        planDocx([...a.args[0], ...b.args[0]], a.args[1])
      }
      calls++
    }
  }
  assert.equal(shadowStats.calls, calls)
  assert.equal(shadowStats.mismatches, 0)
})
