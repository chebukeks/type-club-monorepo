import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { exportBook } from '../books'
import { exportLatex } from '../latex'
import { docxTokens } from '../docxTokens'

const source = '**Contents**\n\n<!-- toc -->\n\n- [Stale](#old)\n\n<!-- tocstop -->\n\n# A & B\n\n**Text**\n\n## Two\n\n# A & B'
const book = { title: '<Test>', author: 'A & B', language: 'en', depth: 1 }

test('EPUB has stored mimetype first, metadata, separate nav and matched anchors', () => {
  const bytes = Buffer.from(exportBook(source, 'epub', book), 'base64')
  assert.equal(bytes.readUInt16LE(8), 0)
  assert.equal(bytes.subarray(30, 58).toString(), 'mimetypeapplication/epub+zip')
  const files = unzipSync(bytes)
  const opf = strFromU8(files['package.opf'])
  assert.match(opf, /&lt;Test&gt;/)
  assert.match(opf, /idref="nav"/)
  const nav = strFromU8(files['nav.xhtml'])
  const body = strFromU8(files['book.xhtml'])
  assert.ok(!nav.includes('#h2'))
  assert.doesNotMatch(body, /Stale|tocstop/)
  for (const id of ['h1', 'h3']) {
    assert.ok(nav.includes('#' + id))
    assert.ok(body.includes('id="' + id + '"'))
  }
})

test('embedded pictures are packaged once in both formats', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EUABvyA/22+ef2AAAAAElFTkSuQmCC'
  const text = ('![test](data:image/png;base64,' + png + ')\n\n').repeat(2)
  const fb2 = exportBook(text, 'fb2', book)
  assert.equal(fb2.match(/<binary /g)?.length, 1)
  assert.equal(fb2.match(/l:href="#image0.png"/g)?.length, 2)
  const files = unzipSync(Buffer.from(exportBook(text, 'epub', book), 'base64'))
  assert.equal(Buffer.from(files['image0.png']).toString('base64'), png)
  assert.match(strFromU8(files['package.opf']), /media-type="image\/png"/)
  assert.ok(!strFromU8(files['book.xhtml']).includes('data:'))
})

test('FB2 escapes metadata and preserves section links and emphasis', () => {
  const fb2 = exportBook(source, 'fb2', book)
  for (const value of ['<nickname>A &amp; B</nickname>', 'l:href="#h3"', '<section id="h3">', '<strong>Text</strong>']) assert.ok(fb2.includes(value))
  assert.ok(!fb2.includes('#h2'))
})

test('TeX and DOCX receive dynamic contents only on request', () => {
  const tex = exportLatex(source, { size: '12pt', paper: 'letterpaper', numbered: false })
  for (const value of ['[letterpaper,12pt]', '\\tableofcontents\n\\clearpage', '\\section{']) assert.ok(tex.includes(value))
  assert.doesNotMatch(tex, /Stale|tocstop/)
  assert.equal(docxTokens(source)[0].type, 'toc')
  assert.doesNotMatch(JSON.stringify(docxTokens(source)), /Stale|tocstop/)
  assert.equal(docxTokens('# No')[0].type, 'heading_open')
})


const repeated = 'A[^7] B[^7] C[^книга] D[^missing] `[^7]`\n\n[^7]: Alpha & Beta\n\n[^книга]: **Title**\n\n[^9]: Unused'
test('book notes share targets, keep custom labels and preserve unreferenced definitions', () => {
  for (const notes of ['page', 'end'] as const) {
    const options = { ...book, notes }
    const fb = exportBook(repeated, 'fb2', options)
    const epub = strFromU8(unzipSync(Buffer.from(exportBook(repeated, 'epub', options), 'base64'))['book.xhtml'])
    for (const xml of [fb, epub]) {
      assert.equal(xml.match(/href="#fn1"/g)?.length, 2)
      assert.equal(xml.match(/Alpha &amp; Beta/g)?.length, 1)
      assert.match(xml, /\[книга\]/)
      assert.match(xml, /Unused/)
      assert.match(xml, /\[\^missing\]/)
      assert.match(xml, /<code>\[\^7\]<\/code>/)
    }
    assert.equal(fb.includes('<body name="notes">'), notes === 'page')
    assert.equal(epub.includes('epub:type="footnote"'), notes === 'page')
    assert.equal(epub.includes('epub:type="noteref"'), notes === 'page')
  }
})

test('Word and LaTeX emit each shared note once, with a separate link for repeats', () => {
  const page = docxTokens(repeated, { notes: 'page' })
  assert.equal(page[0].children?.length, 2)
  assert.equal(page.flatMap(t => t.children || []).filter(t => t.type === 'note_link').length, 1)
  const end = docxTokens(repeated, { notes: 'end' })
  assert.ok(end.some(t => t.content === '[7] Alpha & Beta'))
  assert.ok(!end.some(t => t.type === 'notes'))
  for (const notes of ['page', 'end'] as const) {
    const tex = exportLatex(repeated, { notes, size: '11pt', numbered: false, paper: 'a4paper' })
    assert.equal(tex.match(/\\footnote\{/g)?.length ?? 0, notes === 'page' ? 2 : 0)
    assert.equal(tex.match(/Alpha \\& Beta/g)?.length, 1)
    assert.match(tex, /\\hyperlink\{tcNote1\}/)
    assert.match(tex, /Unused/)
  }
})

test('LaTeX places table notes just outside tabular', () => {
  const tex = exportLatex('| A |\n| --- |\n| X[^a] |\n\n[^a]: Source',
    { notes: 'page', size: '11pt', numbered: false, paper: 'a4paper' })
  assert.match(tex, /\\end\{tabular\}.*\\footnotetext\{.*Source/)
})
