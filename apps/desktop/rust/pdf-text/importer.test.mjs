import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { cleanPdfText as original } from '../../electron/pdfText.ts'

test('desktop selects the native cleaner only on request', async () => {
  const native = createRequire(import.meta.url)('./index.cjs')
  const clean = native.cleanPdfText
  let calls = 0
  native.cleanPdfText = text => {
    calls++
    return clean(text)
  }
  const sample = 'Page 1 of 5\nИсследо-\nвание.\nЁж'
  const previous = process.env.TYPE_CLUB_RUST_PDF
  try {
    delete process.env.TYPE_CLUB_RUST_PDF
    const disabled = await import('../../electron/importers.ts?disabled')
    assert.equal(disabled.cleanPdfText(sample), original(sample))
    assert.equal(calls, 0)
    process.env.TYPE_CLUB_RUST_PDF = '1'
    const enabled = await import('../../electron/importers.ts?enabled')
    assert.equal(enabled.cleanPdfText(sample), original(sample))
    assert.equal(calls, 1)
    assert.equal(enabled.cleanPdfText('x\ud800'), 'x\ud800')
  } finally {
    native.cleanPdfText = clean
    if (previous === undefined) delete process.env.TYPE_CLUB_RUST_PDF
    else process.env.TYPE_CLUB_RUST_PDF = previous
  }
})
