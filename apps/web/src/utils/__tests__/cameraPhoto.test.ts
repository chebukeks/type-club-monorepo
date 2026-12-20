import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodePhoto, prepareCameraFile } from '../cameraPhoto'

test('reject empty camera output and leave small photos intact', async () => {
  await assert.rejects(prepareCameraFile(new File([], 'empty.jpg')))
  const file = new File(['small'], 'small.jpg', { type: 'image/jpeg' })
  assert.equal(await prepareCameraFile(file), file)
})

test('fit a portrait photo into a draft without stretching it or retaining the canvas', async t => {
  const sizes: number[][] = []
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {} }),
    toBlob(callback: (blob: Blob) => void, type: string) {
      sizes.push([this.width, this.height])
      const length = sizes.length === 1 ? 600_000 : 300_000
      callback(new Blob([new Uint8Array(length)], { type }))
    },
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => canvas } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const file = await encodePhoto({} as CanvasImageSource, 3000, 4000)
  assert.deepEqual(sizes, [[1440, 1920], [1080, 1440]])
  assert.equal(file.type, 'image/jpeg')
  assert.equal(file.size, 300_000)
  assert.equal(canvas.width * canvas.height, 0)
})
