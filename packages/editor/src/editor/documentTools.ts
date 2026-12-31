import type { EditorState } from 'prosemirror-state'
import type { Node } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'

import GithubSlugger from 'github-slugger'

const legacy = /^\{\{toc-(ru|en)\}\}$/
const opening = /^\uFEFF?(?:\*\*(Оглавление|Contents)\*\*[ \t]*\r?\n(?:[ \t]*\r?\n)*)?<!--\s*toc\s*-->[ \t]*\r?\n/i
const closing = /^<!--[ \t]*tocstop[ \t]*-->[ \t]*(?:\r?\n|$)/im
const entry = /^[ \t]*[-*+] +\[.*\]\(#[^()\s]*\)[ \t]*$/

export function splitContents(source: string) {
  const marker = /^\uFEFF?(\{\{toc-(ru|en)\}\}|\[toc\]|\[\[_toc_\]\])[ \t]*(?:\r?\n|$)/i.exec(source)
  const skipBlank = (offset: number) => source.slice(offset).replace(/^(?:[ \t]*\r?\n)+/, '')
  if (marker && !(/^\[toc\]$/i.test(marker[1]) && /^ {0,3}\[toc\]:/im.test(source))) {
    return { title: marker[2]?.toLowerCase() === 'ru' ? 'Оглавление' : 'Contents', body: skipBlank(marker[0].length) }
  }
  const start = opening.exec(source)
  if (start) {
    const rest = source.slice(start[0].length)
    const end = closing.exec(rest)
    // An incomplete pair or a hand-written paragraph is never discarded.
    if (end && rest.slice(0, end.index).split(/\r?\n/).every(line => !line.trim() || entry.test(line))) {
      return {
        title: start[1] === 'Оглавление' ? 'Оглавление' : 'Contents',
        body: skipBlank(start[0].length + end.index + end[0].length),
      }
    }
  }
  return { title: '', body: source }
}

export function contentsTitle(node: Node | null) {
  if (node?.type.name === 'table_of_contents') return node.attrs.language === 'ru' ? 'Оглавление' : 'Contents'
  // Existing shared documents may still have the old paragraph in their Yjs state.
  if (node?.type.name !== 'paragraph' || node.childCount !== 1 || node.firstChild?.marks.length) return ''
  const match = legacy.exec(node.textContent)
  return match ? (match[1] === 'ru' ? 'Оглавление' : 'Contents') : ''
}

type OutlineNode = { node: Node; pos: number }
const blockOutlines = new WeakMap<Node, OutlineNode[]>()
const outlines = new WeakMap<Node, OutlineNode[]>()

// Unchanged ProseMirror blocks keep their identity. Cache relative positions
// so edits before them do not require inspecting their inline marks again.
export function outlineNodes(doc: Node): readonly OutlineNode[] {
  const cached = outlines.get(doc)
  if (cached) return cached
  const result: OutlineNode[] = []
  doc.forEach((block, offset) => {
    let entries = blockOutlines.get(block)
    if (!entries) {
      entries = []
      const collect = (node: Node, pos: number) => {
        if (node.type.name === 'heading' || node.type.name === 'suggestion_note' ||
            (node.isText && node.marks.some(mark => mark.type.name === 'suggestion_insert' ||
              mark.type.name === 'suggestion_delete'))) entries!.push({ node, pos })
      }
      collect(block, 0)
      block.descendants((node, pos) => collect(node, pos + 1))
      blockOutlines.set(block, entries)
    }
    for (const { node, pos } of entries) result.push({ node, pos: offset + pos })
  })
  outlines.set(doc, result)
  return result
}

export function contentsEntries(doc: Node) {
  const slugger = new GithubSlugger()
  const entries: { pos: number, anchor: string, link: string, depth: number }[] = []
  const levels: number[] = []
  for (const { node, pos } of outlineNodes(doc)) {
    if (node.type.name !== 'heading') continue
    const text = node.textContent.trim()
    if (!text) continue
    const anchor = slugger.slug(text) || slugger.slug('section')
    const level = Number(node.attrs.level)
    while (levels.length && levels[levels.length - 1] >= level) levels.pop()
    const label = text.replace(/[\\\[\]`*_~<>$&]/g, '\\$&')
    entries.push({ pos, anchor, link: '[' + label + '](#' + anchor + ')', depth: levels.length })
    levels.push(level)
  }
  return entries
}

export function markdownContents(doc: Node, title: string) {
  const entries = contentsEntries(doc).map(item => '  '.repeat(item.depth) + '- ' + item.link)
  return ['**' + title + '**', '<!-- toc -->', entries.join('\n'), '<!-- tocstop -->'].filter(Boolean).join('\n\n')
}

export type Typography = 'ru' | 'en' | 'es' | 'de'
const quotes = {
  ru: ['«', '»', '„', '“'],
  es: ['«', '»', '“', '”'],
  en: ['“', '”', '‘', '’'],
  de: ['„', '“', '‚', '‘'],
}

export function typeset(text: string, lang: Typography) {
  const pair = quotes[lang]
  let depth = 0
  return text.split(/((?:https?:\/\/|www\.)[^\s\u0000]+|(?<![^\s\u0000])[^\s\u0000@]+@[^\s\u0000@]+\.[^\s\u0000@]+)/i).map((part, i) => {
    if (i % 2) return part
    let value = part.replace(/["«»„“”]/g, (char, at) => {
      const before = part[at - 1] === '\0' ? part[at - 2] : part[at - 1]
      const open = /[«„]/.test(char) || (!/[»”]/.test(char) && (!before || /[\s([—«“]/.test(before)))
      if (open) return pair[depth++ ? 2 : 0]
      if (!depth) return char
      return pair[--depth ? 3 : 1]
    }).replace(/(?<=\p{L})'(?=\p{L})/gu, '’')
      .replace(/(?<!\.)\.{3}(?!\.)/g, '…')
      .replace(/(?<=\d)--(?=\d)/g, '–')
      .replace(/ +--? +/g, lang === 'en' ? '—' : lang === 'de' ? ' – ' : '\u00a0— ')
      .replace(/ +([,.;:!?])/g, '$1')
    if (lang === 'ru') value = value.replace(/^(?:--?|—) +/, '—\u00a0')
      .replace(/([№§]) +(?=\d)/g, '$1\u00a0')
      .replace(/(?<=\d) +(?=(?:кг|км|мм|см|г|м|руб)(?!\p{L})|%)/gu, '\u00a0')
    // Leave ambiguous clauses and already paired questions alone.
    if (lang === 'es') value = value.replace(
      /(^|(?<=[.!?…:])\s+|[«“(])([^\s¿¡.!?…,:»”()][^¿¡.!?…,:»”()]*)([?!])/gu,
      (_, start, clause, end) => start + (end === '?' ? '¿' : '¡') + clause + end)
    return value
  }).join('')
}

export function documentEdit(state: EditorState, action: Typography | 'toc' | 'removeToc', language: string) {
  const { doc, schema } = state
  const tr = closeHistory(state.tr)
  if (action === 'toc' || action === 'removeToc') {
    const first = doc.firstChild
    const hasToc = contentsTitle(first)
    if (action === 'removeToc') {
      if (hasToc && first) tr.delete(0, first.nodeSize)
    } else if (!hasToc) {
      tr.insert(0, schema.nodes.table_of_contents.create({ language }))
    }
    return tr
  }
  if (!Object.prototype.hasOwnProperty.call(quotes, action)) return tr
  const changes: { pos: number, node: Node, text: string }[] = []
  doc.descendants((block, start) => {
    if (block.type.spec.code || /math|code|html|extended_block/.test(block.type.name)) return false
    if (!block.isTextblock) return
    // Keep quotes paired across emphasis boundaries. Markdown cannot contain NUL.
    const runs: { node: Node, pos: number }[] = []
    const flush = () => {
      if (!runs.length) return
      const values = typeset(runs.map(r => r.node.text).join('\0'), action).split('\0')
      runs.forEach(({ node, pos }, i) => {
        if (values[i] !== node.text) changes.push({ pos, node, text: values[i] })
      })
      runs.length = 0
    }
    block.forEach((node, offset) => {
      if (!node.isText || node.text?.includes('\0') || node.marks.some(m => /code|link|suggestion|math/.test(m.type.name))) flush()
      else runs.push({ node, pos: start + 1 + offset })
    })
    flush()
    return false
  })
  for (const { pos, node, text } of changes.reverse()) {
    tr.replaceWith(pos, pos + node.nodeSize, schema.text(text, node.marks))
  }
  return tr
}
