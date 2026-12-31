import type MarkdownIt from 'markdown-it'
import { footnoteSyntax } from '../../../../packages/editor/src/editor/footnoteSyntax'

export interface NoteOptions {
  notes?: 'end' | 'page'
  referencesTitle?: string
}

type Tokens = ReturnType<MarkdownIt['parse']>
export function parseNotes(md: MarkdownIt, body: string) {
  const tokens: Tokens = []
  const notes = new Map<string, { id: number, blocks: Tokens, used: boolean }>()
  const parsed = md.use(footnoteSyntax).parse(body, {})
  for (let i = 0; i < parsed.length; i++) {
    const token = parsed[i]
    if (token.type !== 'footnote_open') {
      tokens.push(token)
      continue
    }
    const start = ++i
    while (i < parsed.length && !(parsed[i].type === 'footnote_close' && parsed[i].level === token.level)) i++
    const { label } = token.meta
    notes.set(label, { id: notes.get(label)?.id ?? notes.size + 1, blocks: parsed.slice(start, i), used: false })
  }
  for (const token of tokens) {
    for (const ref of token.children ?? []) {
      if (ref.type !== 'footnote_ref') continue
      const note = notes.get(ref.meta.label)
      if (note) note.used = true
      else ref.type = 'text'
      ref.content = note ? '[' + ref.meta.label + ']' : '[^' + ref.meta.label + ']'
    }
  }
  return { tokens, notes }
}
