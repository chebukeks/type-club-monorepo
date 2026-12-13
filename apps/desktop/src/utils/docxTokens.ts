import type { ExportToken } from '../../electron/docxPlan.ts'
import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'

// Electron and Preview share the Markdown dialect and the compact planner input.
export function docxTokens(cleaned: string): ExportToken[] {
  const md = new MarkdownIt({ html: false, breaks: true, linkify: true })
  md.use(texmath, { engine: katex, delimiters: 'dollars' })
  return md.parse(cleaned, {}).map(token => ({
    type: token.type,
    content: token.content,
    tag: token.tag,
    ...(token.children && { children: token.children.map(({ type, content }) => ({ type, content })) }),
  }))
}
