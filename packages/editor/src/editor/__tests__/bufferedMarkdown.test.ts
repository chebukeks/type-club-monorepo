import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as Y from 'yjs'
import { seedYFragmentFromMarkdown, yFragmentToMarkdown } from '../collabSync'
import { markdownSerializer, parseMarkdown, serializeMarkdown } from '../markdownConfig'
import { schema } from '../schema'

test('buffered output matches the original renderer for mixed Markdown and Yjs', () => {
  const example = readFileSync(new URL('../../__tests__/markdown-editor-examples.md', import.meta.url), 'utf8')
  const source = [
    '[toc]', '## First', example,
    Array.from({ length: 240 }, (_, i) => '> - [x] Nested **item** ' + i).join('\n'),
    ...Array.from({ length: 60 }, (_, i) =>
      `## Section ${i}\n\n> **Quote**\n>\n> - [ ] Item\n> - [x] Done\n\n1. A\n2. B\n\n| A | B |\n| --- | --- |\n| x | y |\n\n~~~js\nlet i = ${i}\n~~~`),
  ].join('\n\n')
  const doc = parseMarkdown(source)
  doc.check()
  const expected = markdownSerializer.serialize(doc)
  assert.ok(expected.length > 8192)
  assert.doesNotMatch(expected, /CRITICAL PARSE ERROR/)
  assert.equal(serializeMarkdown(doc), expected)
  const ydoc = new Y.Doc()
  const fragment = ydoc.getXmlFragment('document')
  seedYFragmentFromMarkdown(source, fragment)
  assert.equal(yFragmentToMarkdown(fragment), expected)
  ydoc.destroy()
})

test('buffer boundaries preserve newlines, links, UTF-16 and empty blocks', () => {
  const para = (text: string) => schema.node('paragraph', null, text ? schema.text(text) : null)
  for (const length of [4093, 4094, 4095, 4096, 4097, 8192]) {
    const doc = schema.node('doc', null, [
      para('я'.repeat(length) + '😀!'), para(''), para(''),
      schema.node('paragraph', null, [
        schema.text('!'), schema.text('site', [schema.mark('link', { href: 'https://example.com' })]),
      ]),
      schema.node('code_block', { params: 'js' }, schema.text('return 1\n'.repeat(600))),
      para('end'), para(''),
    ])
    assert.equal(serializeMarkdown(doc), markdownSerializer.serialize(doc))
  }
})
