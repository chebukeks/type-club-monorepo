import { createRequire } from 'node:module'
import * as original from './docxPlan.ts'
import { Packer } from 'docx'
import { createDocxDocument, type DocxExportOptions } from '../src/utils/docxDocument.ts'
export type { DocxExportOptions } from '../src/utils/docxDocument.ts'

function loadPlanner(): typeof original {
  if (process.env.TYPE_CLUB_RUST_EXPORT !== '1') return original
  try {
    const native: typeof original = createRequire(import.meta.url)('../rust/docx-plan/index.cjs')
    return {
      cleanExportMarkdown(markdown) {
        try {
          return native.cleanExportMarkdown(markdown)
        } catch {
          return original.cleanExportMarkdown(markdown)
        }
      },
      planDocx(tokens, gost) {
        try {
          return native.planDocx(tokens, gost)
        } catch {
          return original.planDocx(tokens, gost)
        }
      },
    }
  } catch (error) {
    console.warn('Rust DOCX planner unavailable, using TypeScript', error)
    return original
  }
}

const planner = loadPlanner()

export async function markdownToDocxBuffer(markdown: string, options: DocxExportOptions = {}): Promise<Buffer> {
  return Packer.toBuffer(await createDocxDocument(markdown, options, planner))
}
