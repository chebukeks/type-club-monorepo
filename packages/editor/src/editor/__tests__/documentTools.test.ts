import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from 'prosemirror-state'
import { history, undo } from 'prosemirror-history'
import MarkdownIt from 'markdown-it'
import * as Y from 'yjs'
import { seedYFragmentFromMarkdown, yFragmentToMarkdown } from '../collabSync'
import { parseMarkdown, serializeMarkdown, generateExportHtml, refreshMarkdownContents } from '../markdownConfig'
import { typeset, documentEdit, splitContents } from '../documentTools'

test('contents survive serialization, regenerate links and avoid duplicate IDs', () => {
  let state = EditorState.create({ doc: parseMarkdown('# Intro\n\n## Intro\n\n# <&') })
  state = state.apply(documentEdit(state, 'toc', 'ru'))
  assert.equal(documentEdit(state, 'toc', 'en').docChanged, false)
  const source = serializeMarkdown(state.doc)
  assert.equal(splitContents(source).title, 'Оглавление')
  assert.ok(state.doc.eq(parseMarkdown(source)))
  const reopened = EditorState.create({ doc: parseMarkdown(source) })
  assert.equal(reopened.selection.$from.parent.type.name, 'heading')
  const html = generateExportHtml(source)
  assert.match(html, /break-after:page/)
  for (const id of ['intro', 'intro-1', 'section']) {
    assert.ok(html.includes('href="#' + id + '"'))
    assert.ok(html.includes('id="' + id + '"'))
  }
  assert.ok(!html.includes('{{toc'))
  const removed = documentEdit(state, 'removeToc', 'ru')
  assert.equal(serializeMarkdown(removed.doc), splitContents(source).body)
})

test('ordinary Markdown readers see nested links and no private markers', () => {
  const body = '# Введение\n\n### **Глава** 1\n\n## Глава 1\n\n## Глава 1-1\n\n# A & B\n\n```md\n# Skip\n```'
  const source = serializeMarkdown(parseMarkdown('{{toc-ru}}\n\n' + body))
  assert.ok(source.startsWith('**Оглавление**\n\n<!-- toc -->\n\n- [Введение](#введение)'))
  assert.ok(source.includes('\n  - [Глава 1](#глава-1)\n  - [Глава 1](#глава-1-1)\n  - [Глава 1-1](#глава-1-1-1)'))
  assert.ok(source.includes('](#a--b)'))
  assert.doesNotMatch(source, /\{\{toc|#skip/)
  const rendered = new MarkdownIt({ html: true }).render(source)
  assert.equal(rendered.match(/<a href=/g)?.length, 5)
  assert.equal(rendered.match(/<ul>/g)?.length, 2)
  assert.equal(serializeMarkdown(parseMarkdown(source)), source)
  const shared = new Y.Doc().getXmlFragment('document')
  seedYFragmentFromMarkdown(source, shared)
  assert.equal(yFragmentToMarkdown(shared), source)
})

test('old and imported contents rebuild when headings change without rewriting the raw body', () => {
  const body = '# New\r\n\r\n## Test [x]\r\n\r\n  untouched  \r\n'
  for (const prefix of ['{{toc-en}}', '[toc]', '[TOC]', '[[_TOC_]]',
    '<!-- toc -->\n- [Old](#old)\n<!-- tocstop -->']) {
    const source = refreshMarkdownContents('\uFEFF' + prefix + '\r\n\r\n' + body)
    assert.ok(source.startsWith('\uFEFF**Contents**\r\n\r\n<!-- toc -->'))
    assert.ok(source.includes('- [New](#new)\r\n  - [Test \\[x\\]](#test-x)'))
    assert.equal(splitContents(source).body, body)
    assert.equal(refreshMarkdownContents(source), source)
    const changed = serializeMarkdown(parseMarkdown(source.replace('# New', '# Updated')))
    assert.ok(changed.includes('- [Updated](#updated)'))
    assert.doesNotMatch(changed, /#old|#new/)
    assert.equal(changed.match(/<!-- toc -->/g)?.length, 1)
  }
})

test('leave incomplete comments, prose, reference links and literal examples alone', () => {
  for (const source of ['<!-- toc -->\n\n# Keep', '<!-- toc -->\nKeep\n<!-- tocstop -->',
    '[TOC]\n\n[TOC]: https://example.com', '    [TOC]', 'Intro\n\n[TOC]',
    '```md\n{{toc-en}}\n```']) {
    assert.equal(splitContents(source).title, '')
    assert.equal(refreshMarkdownContents(source), source)
  }
})

test('typography profiles are repeatable', () => {
  for (const [lang, src, expected] of [
    ['ru', '"Он сказал "да"" -- 5 кг...', '«Он сказал „да“» — 5 кг…'],
    ['de', '"Hallo" -- 10--20', '„Hallo“ – 10–20'],
    ['en', '"It\'s here" -- yes...', '“It’s here”—yes…'],
    ['es', 'Hola! Cómo estás? ¿Bien? Ana, vienes?', '¡Hola! ¿Cómo estás? ¿Bien? Ana, vienes?'],
  ] as const) {
    assert.equal(typeset(src, lang), expected)
    assert.equal(typeset(expected, lang), expected)
  }
})

test('whole document edits preserve formatting, code, math and links and undo once', () => {
  const doc = parseMarkdown('# "Hello"\n\n"**Text**" ... `x...` $x...$ [Go...](https://example.com)\n\n```\nx...\n```')
  let state = EditorState.create({ doc, plugins: [history()] })
  state = state.apply(documentEdit(state, 'ru', 'ru'))
  const md = serializeMarkdown(state.doc)
  assert.match(md, /«Hello»/)
  assert.ok(md.includes('«**Text**» …'), md)
  for (const expected of ['`x...`', '$x...$', '[Go...](https://example.com)', '\nx...\n']) assert.ok(md.includes(expected), md)
  undo(state, tr => { state = state.apply(tr) })
  assert.ok(state.doc.eq(doc))
})
