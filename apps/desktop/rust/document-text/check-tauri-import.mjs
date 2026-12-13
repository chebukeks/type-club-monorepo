// From apps/desktop, run node rust/document-text/check-tauri-import.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { markdownToDocxBuffer } from '../../electron/docxExporter.ts'
import { importDocxBuffer, importPdfBuffer } from '../../electron/importers.ts'
import JSZip from 'jszip'
import { Document, ExternalHyperlink, ImageRun, Packer, Paragraph, TextRun } from 'docx'
import { createDocxDocument } from '../../src/utils/docxDocument.ts'
import { createRequire } from 'node:module'

async function previewDocument() {
  const native = createRequire(import.meta.url)('../docx-plan/index.cjs')
  const doc = await createDocxDocument('## Глава\n\nТекст $x$ и **формула**\n\n$$\nx+y\n$$', {}, {
    cleanExportMarkdown: async text => native.cleanExportMarkdown(text),
    planDocx: async (tokens, gost) => native.planDocx(tokens, gost),
  })
  return Buffer.from(await Packer.toBase64String(doc), 'base64')
}

async function mediaDocument() {
  const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  return Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph({ children: [new ExternalHyperlink({ link: 'https://example.com', children: [new TextRun('Ссылка')] })] }),
    new Paragraph({ children: [new ImageRun({ data, type: 'png', transformation: { width: 1, height: 1 } })] }),
  ] }] }))
}

function pdf(pages, alphabet = '') {
  const cmapId = 4 + 2 * pages.length
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pages.map((_, i) => (4 + 2*i) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica' + (alphabet ? ' /ToUnicode ' + cmapId + ' 0 R' : '') + ' >>',
  ]
  for (const text of pages) {
    const stream = 'BT /F1 14 Tf 50 700 Td (' + text.split('\n').join(') Tj 0 -18 Td (') + ') Tj ET'
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (objects.length + 2) + ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream')
  }
  if (alphabet) {
    const mapping = [...alphabet].map((c, i) => '<' + (65 + i).toString(16) + '> <' + c.charCodeAt(0).toString(16).padStart(4, '0') + '>').join('\n')
    const cmap = [
      '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Test def', '/CMapType 2 def',
      '1 begincodespacerange', '<00> <FF>', 'endcodespacerange',
      alphabet.length + ' beginbfchar', mapping, 'endbfchar',
      'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end',
    ].join('\n')
    objects.push('<< /Length ' + cmap.length + ' >>\nstream\n' + cmap + '\nendstream')
  }
  let source = '%PDF-1.4\n'
  const entries = ['0000000000 65535 f ']
  for (const [i, obj] of objects.entries()) {
    entries.push(String(source.length).padStart(10, '0') + ' 00000 n ')
    source += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n'
  }
  const offset = source.length
  source += 'xref\n0 ' + entries.length + '\n' + entries.join('\n') + '\ntrailer\n<< /Size ' + entries.length + ' /Root 1 0 R >>\nstartxref\n' + offset + '\n%%EOF\n'
  return Buffer.from(source)
}

async function mathDocument() {
  const zip = await JSZip.loadAsync(await markdownToDocxBuffer('Текст'))
  const xml = await zip.file('word/document.xml').async('string')
  const math = '<m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>'
  zip.file('word/document.xml', xml.replace('</w:p>', math + '</w:p><w:p>' + math + '</w:p>'))
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function richDocument() {
  const bold = text => new TextRun({ text, bold: true })
  return Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph({ children: [bold('Раз'), bold('дел'), new TextRun(' и '),
      new TextRun({ text: 'пример', italics: true, bold: true })] }),
    new Paragraph({ children: [new ExternalHyperlink({ link: 'https://example.com/docs',
      children: [new TextRun('Читать '), bold('дальше')] })] }),
    new Paragraph({ children: [new TextRun('До'), new TextRun({ text: 'после', break: 1 })] }),
    new Paragraph({ children: [new TextRun('H'), new TextRun({text: '2', subScript: true}), new TextRun('O')] }),
  ] }] }))
}

async function structuredDocument() {
  const zip = await JSZip.loadAsync(await markdownToDocxBuffer('Placeholder'))
  const xml = await zip.file('word/document.xml').async('string')
  const para = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
  zip.file('word/document.xml', xml.replace(/<w:p\b[\s\S]*?<\/w:p>/, [
    para('Начало'),
    '<w:sdt><w:sdtPr/><w:sdtContent>' + para('Внутри поля') + '</w:sdtContent></w:sdt>',
    '<w:p><w:del><w:r><w:delText>Старое</w:delText></w:r></w:del><w:ins><w:r><w:t>Новое</w:t></w:r></w:ins></w:p>',
    '<w:p><w:r><w:t>До</w:t><w:noBreakHyphen/><w:t>после</w:t></w:r></w:p>',
  ].join('')))
  return zip.generateAsync({ type: 'nodebuffer' })
}

const fixtures = new Map([
  ['wrapped.pdf', pdf(['Intro.\nA multi-\nline example\n1. Item one\n2. Item two', 'Conclusion'])],
  ['rich.docx', await richDocument()],
  ['structured.docx', await structuredDocument()],
  ['nested.docx', await Packer.toBuffer(new Document({sections: [{children: [
    new Paragraph({text:'Первый',bullet:{level:0}}),
    new Paragraph({text:'Вложенный',bullet:{level:1}}),
    new Paragraph({text:'Второй',bullet:{level:0}}),
  ]}]}))],
  ['text.pdf', pdf(['Type Club PDF'])],
  ['pages.pdf', pdf(['First page', 'Second page'])],
  ['cyrillic.pdf', pdf(['ABCDEF'], 'Привет')],
  ['формула.docx', await mathDocument()],
  ['preview.docx', await previewDocument()],
  ['media.docx', await mediaDocument()],
  ['titles.docx', await markdownToDocxBuffer('# Заголовок\n\n## Глава\n\nТекст **жирный** и *курсив* с ё.')],
  ['table.docx', await markdownToDocxBuffer('| A | B |\n|---|---|\n| 1 | два |')],
  ['items.docx', await markdownToDocxBuffer('- один\n- два\n\n1. One\n2. Two')],
  ['gost.docx', await markdownToDocxBuffer('Пример **ГОСТ**', { preset: 'gost' })],
])
const dir = mkdtempSync(join(tmpdir(), 'type-club-import-'))
const expected = new Map()
try {
  for (const [name, data] of fixtures) {
    writeFileSync(join(dir, name), data)
    const result = await (name.endsWith('.pdf') ? importPdfBuffer : importDocxBuffer)(data)
    assert.ok(result.trim(), name)
    // pdf-parse adds page counters that are absent from the source PDF.
    const content = name.endsWith('.pdf') ? result.replace(/\n\n-- \d+ of \d+ --/g, '') : result
    expected.set(name.replace(/\.\w+$/, '.md'), content)
  }
  assert.match(expected.get('формула.md'), /\\frac\{1\}\{2\}/)
  assert.match(expected.get('media.md'), /data:image\/png;base64,/)
  assert.match(expected.get('preview.md'), /\$x\$/)
  assert.equal(expected.get('pages.md'), 'First page\n\nSecond page')
  assert.equal(expected.get('cyrillic.md'), 'Привет')
  assert.equal(expected.get('wrapped.md'), 'Intro.\n\nA multiline example\n\n1. Item one\n\n2. Item two\n\nConclusion')
  assert.match(expected.get('structured.md'), /Внутри поля/)
  assert.match(expected.get('rich.md'), /\*\*Раздел\*\*/)
  const output = execFileSync('cargo', ['test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    'exchange::tests::compare_desktop_imports', '--', '--ignored', '--nocapture'], {
    env: { ...process.env, TYPE_CLUB_IMPORT_FIXTURES: dir }, encoding: 'utf8',
  })
  const results = new Map([...output.matchAll(/IMPORT_RESULT=(.+)/g)].map(m => JSON.parse(m[1])))
  // Electron's HTML converter merges the inner item into the parent.
  assert.equal(results.get('nested.md'), '- Первый\n  - Вложенный\n- Второй')
  expected.delete('nested.md')
  results.delete('nested.md')
  assert.deepEqual(results, expected)
  console.log(results.size, 'documents matched after removing pdf-parse page counters, nested list checked separately')
} finally {
  for (const name of fixtures.keys()) {
    try { unlinkSync(join(dir, name)) } catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  rmdirSync(dir)
}
