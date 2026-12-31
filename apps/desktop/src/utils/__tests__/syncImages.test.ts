import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { imageData, inspectImage, localImages, projectImages, uploadPath } from '../syncImages'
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

test('sync inspection requests only metadata and upload checks the current bytes', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const path = 'C:/docs/a.md'
  const src = 'images/a b.png'
  let reads = 0
  let bytes = Buffer.from('iVBORw0KGgo=', 'base64')
  const api = {
    async inspectSyncImage(doc: string, url: string) {
      assert.equal(doc, path)
      assert.equal(url, 'file:///C:/docs/images/a%20b.png')
      return { digest: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
    },
    async readSyncImage() {
      reads++
      return 'data:image/png;base64,' + bytes.toString('base64')
    },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { api } })
  try {
    const info = await inspectImage(path, src)
    assert.equal(reads, 0)
    const upload = await imageData(path, src)
    assert.equal(upload.digest, info.digest)
    assert.equal(upload.blob.size, info.size)
    bytes = Buffer.concat([bytes, Buffer.from([1])])
    assert.notEqual((await imageData(path, src)).digest, info.digest)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
