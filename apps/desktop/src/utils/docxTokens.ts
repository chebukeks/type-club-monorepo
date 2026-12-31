import { parseNotes, type NoteOptions } from './exportNotes'
import type { ExportToken } from '../../electron/docxPlan.ts'
import MarkdownIt from 'markdown-it'
import { splitContents } from '../../../../packages/editor/src/editor/documentTools'
import texmath from 'markdown-it-texmath'
import katex from 'katex'

// Electron and Preview share the Markdown dialect and the compact planner input.
export function docxTokens(cleaned: string, options: NoteOptions = {}): ExportToken[] {
  const md = new MarkdownIt({ html: false, breaks: true, linkify: true })
  md.use(texmath, { engine: katex, delimiters: 'dollars' })
  const { title, body } = splitContents(cleaned)
  const { tokens: blocks, notes } = parseNotes(md, body)
  const native: ExportToken[] = []
  const placed = new Set<number>()
  const tokens: ExportToken[] = blocks.map(token => ({
    type: token.type,
    content: token.children?.some(child => child.type === 'footnote_ref')
      ? token.content.replace(/\[\^([^\s\[\]]+)\]/g, (raw, id) => notes.has(id) ? '[' + id + ']' : raw)
      : token.content,
    tag: token.tag,
    ...(token.children && { children: token.children.map(({ type, content, meta }) => {
      if (type !== 'footnote_ref' || options.notes !== 'page') return { type: type === 'footnote_ref' ? 'text' : type, content }
      const note = notes.get(meta.label)!
      const repeat = placed.has(note.id)
      placed.add(note.id)
      return { type: repeat ? 'note_link' : 'note_mark', content, tag: String(note.id) }
    }) }),
  }))
  let heading = false
  for (const [label, note] of notes) {
    const paragraphs = note.blocks.flatMap(t => {
      if (t.type === 'inline') return [(t.children ?? []).map(c =>
        c.type === 'softbreak' || c.type === 'hardbreak' ? ' ' : c.content).join('')]
      return t.content ? [t.content] : []
    })
    if (placed.has(note.id)) {
      native.push({ type: 'note', tag: String(note.id), content: '[' + label + ']', children:
        paragraphs.map(content => ({ type: 'text', content })) })
      continue
    }
    if (!heading) {
      tokens.push({ type: 'heading_open', tag: 'h2', content: '' },
        { type: 'inline', content: options.referencesTitle || 'References' }, { type: 'heading_close', content: '' })
      heading = true
    }
    paragraphs.forEach((text, i) => {
      const content = (i ? '' : '[' + label + '] ') + text
      tokens.push({ type: 'paragraph_open', content: '' }, { type: 'inline', content, children: [{ type: 'text', content }] },
        { type: 'paragraph_close', content: '' })
    })
  }
  if (native.length) tokens.unshift({ type: 'notes', content: '', children: native })
  if (title && tokens.some(token => token.type === 'heading_open')) tokens.unshift({ type: 'toc', content: title })
  return tokens
}
