import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localImages, projectImages, uploadPath } from '../syncImages'
import { unknown, restricted } from '../syncPolicy'

test('only Type Club upload paths qualify for the document cache', () => {
  const site = 'https://example.com'
  const path = '/uploads/articles/8/file.png'
  assert.equal(uploadPath(path, site)?.article, 8)
  assert.equal(uploadPath(site + path, site)?.path, path)
  assert.equal(uploadPath('https://cdn.example.com' + path, site), undefined)
  assert.equal(uploadPath('/uploads/articles/8/path/file.png', site), undefined)
})

test('unknown power and network states block only selected policies', () => {
  assert.deepEqual(restricted(unknown, []), [])
  assert.deepEqual(restricted({ ...unknown, battery: false, roaming: true }, ['battery', 'mobile', 'roaming']), ['mobile','roaming'])
})

test('only referenced local images are projected and the source is reversible', () => {
  const source = [
    '![title](<assets/a b.png> "caption") ![x](./img.png)',
    '~~~md', '![](code.png)', '~~~', '    ![](indented.png)',
    '[link](page.md) ![](data:image/png;base64,abc) ![](https://example.com/a.png)',
    String.fromCharCode(96) + '![](inline.png)' + String.fromCharCode(96),
  ].join('\r\n')
  assert.deepEqual(localImages(source), ['assets/a b.png', './img.png'])
  const map = { './img.png': { digest: 'abc', url: '/uploads/image.png' } }
  const remote = projectImages(source, map)
  assert.equal(remote, source.replace('./img.png', '/uploads/image.png'))
  assert.equal(projectImages(remote, map, true), source)
})

test('parent traversal, absolute and hidden destinations never authorize an upload', () => {
  for (const path of ['../other.png', 'a/%2e%2e/b.png', 'file:///a.png', '/private.png', '.local/a.png']) {
    assert.throws(() => localImages('![](' + path + ')'))
  }
})
