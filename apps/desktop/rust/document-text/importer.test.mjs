import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { shadowStats, ommlToLatex, mammothHtmlToMarkdown } from './shadow/document-text.shadow.ts'
import JSZip from 'jszip'

async function formulaDocument() {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
    <w:body>
      <w:p><w:r><w:t xml:space="preserve">Формула </w:t></w:r>
        <m:oMath><m:f><m:num><m:t>1</m:t></m:num><m:den><m:t>2</m:t></m:den></m:f></m:oMath>
      </w:p>
      <w:p><m:oMath><m:rad><m:e><m:t>x</m:t></m:e></m:rad></m:oMath></w:p>
    </w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

test('DOCX and HTML use the requested converters and preserve Markdown', async t => {
  const binding = createRequire(import.meta.url)('./index.cjs')
  const math = t.mock.method(binding, 'ommlToLatex')
  const html = t.mock.method(binding, 'mammothHtmlToMarkdown')
  const previous = process.env.TYPE_CLUB_RUST_DOCS
  t.after(() => {
    if (previous === undefined) delete process.env.TYPE_CLUB_RUST_DOCS
    else process.env.TYPE_CLUB_RUST_DOCS = previous
  })
  const doc = await formulaDocument()
  const page = Buffer.from('<h1>Тема</h1><p><strong>Текст</strong></p>')
  delete process.env.TYPE_CLUB_RUST_DOCS
  const original = await import('../../electron/importers.ts?original')
  const expected = await original.importDocxBuffer(doc)
  assert.ok(expected.includes('$\\frac{1}{2}$'))
  assert.ok(expected.includes('$$\n\\sqrt{x}\n$$'))
  assert.equal(math.mock.callCount(), 0)
  assert.equal(html.mock.callCount(), 0)

  process.env.TYPE_CLUB_RUST_DOCS = '1'
  const desktop = await import('../../electron/importers.ts?native')
  assert.equal(await desktop.importDocxBuffer(doc), expected)
  assert.equal(desktop.importHtmlBuffer(page), '# Тема\n\n**Текст**')
  assert.equal(math.mock.callCount(), 2)
  assert.equal(html.mock.callCount(), 2)
  for (const mock of [math, html]) {
    assert.ok(mock.mock.calls.every(call => !call.error))
  }
  assert.equal(desktop.ommlToLatex('<m:t>\ud800</m:t>'), '\ud800')
})

test('combined document samples match TypeScript in shadow mode', () => {
  const cases = readFileSync(new URL('./inputs.jsonl', import.meta.url), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line))
  let calls = 0
  for (const { fn, args: [x] } of cases) {
    for (const { fn: other, args: [y] } of cases) {
      if (fn !== other) continue
      if (fn === 'ommlToLatex') {
        ommlToLatex(x + '\r\n' + y)
        ommlToLatex('<m:d><m:e>' + x + y + '</m:e></m:d>')
      } else {
        mammothHtmlToMarkdown(x + '\r\n' + y)
        mammothHtmlToMarkdown('<blockquote>' + x + '<br>' + y + '</blockquote>')
      }
      calls += 2
    }
  }
  assert.equal(shadowStats.calls, calls)
  assert.equal(shadowStats.mismatches, 0)
})
