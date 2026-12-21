import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rawDocument } from '../rawDocument'

test('raw input uses the newly loaded bytes, including replacement images', () => {
  const first = rawDocument('![a](data:image/png;base64,AAAA)')
  const next = rawDocument('![a](data:image/png;base64,BBBB)')
  assert.equal(first.text, next.text)
  assert.equal(next.restore(next.text + ' changed'), '![a](data:image/png;base64,BBBB) changed')
})

test('raw editing preserves BOM, CRLF, literal placeholders and image titles', () => {
  const source = '\uFEFF---\r\ntitle: __IMG_0__\r\n---\r\n![a](data:image/png;base64,AAAA "title")'
  const view = rawDocument(source)
  assert.ok(view.text.includes('__IMG_1__'))
  assert.equal(view.restore(view.text + '\nnext'), source + '\r\nnext')
})

test('raw round trip preserves markdown outside the visual editor grammar', () => {
  const source = '<aside>html</aside>\n\n| x |\n|:-:|\n| y |\n\n::: unknown\n[[note]]\n:::'
  assert.equal(rawDocument(source).restore(source), source)
})
