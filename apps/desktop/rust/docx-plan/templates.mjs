// Regenerate only when the reference Word styles change. No user content
// or JS runtime is needed to fill these blank packages in Preview.
import { mkdirSync, writeFileSync } from 'node:fs'
import JSZip from 'jszip'
import { markdownToDocxBuffer } from '../../electron/docxExporter.ts'

const dir = new URL('../../src-tauri/templates/', import.meta.url)
mkdirSync(dir, { recursive: true })
for (const preset of ['standard', 'gost']) {
  const zip = await JSZip.loadAsync(await markdownToDocxBuffer('', { preset }))
  const core = 'docProps/core.xml'
  const xml = await zip.file(core).async('string')
  const date = new Date('2000-01-01T00:00:00.000Z')
  zip.file(core, xml.replace(/(<dcterms:(?:created|modified) [^>]+>)[^<]+/g, '$1' + date.toISOString()))
  for (const entry of Object.values(zip.files)) entry.date = date
  writeFileSync(new URL(preset + '.docx', dir), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}
