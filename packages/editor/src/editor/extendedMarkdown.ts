import { footnoteSyntax } from './footnoteSyntax'
import type MarkdownIt from 'markdown-it'
// @ts-ignore markdown-it-deflist ships without declarations
import deflist from 'markdown-it-deflist'
// @ts-ignore use the complete shortcode dictionary without emoticon substitutions
import dictionary from 'markdown-it-emoji/lib/data/full.mjs'
import { callouts, calloutIcon, type CalloutKind } from './calloutIcons'

export { callouts }
export const emojis: Record<string, string> = Object.assign(Object.create(null), dictionary)

const calloutPattern = /^\[!([a-z]+)\]([+-]?)(?:[ \t]+([^\n]*))?(?:\n|$)/i
export const validLabel = /^[^\s\[\]]+$/

export function extendedMarkdown(md: MarkdownIt) {
  md.use(deflist).use(footnoteSyntax)
  md.inline.ruler.before('strikethrough', 'extended_inline', (state, silent) => {
    const { src, pos, posMax } = state
    const ch = src[pos]
    if (!':~^'.includes(ch)) return false
    const rest = src.slice(pos, posMax)
    if (ch === ':') {
      const match = /^:([\w+-]+):/.exec(rest)
      if (!match || !emojis[match[1]]) return false
      if (!silent) {
        const token = state.push('shortcode', '', 0)
        token.meta = { label: match[1] }
      }
      state.pos += match[0].length
      return true
    }
    if (src[pos - 1] === ch || src[pos + 1] === ch) return false
    const match = (ch === '^' ? /^\^((?:\\.|[^\s^\\])+)\^(?!\^)/ : /^~((?:\\.|[^\s~\\])+)~(?!~)/).exec(rest)
    if (!match) return false
    if (!silent) {
      const tag = ch === '^' ? 'sup' : 'sub'
      state.push(tag + '_open', tag, 1)
      state.push('text', '', 0).content = md.utils.unescapeAll(match[1]).replace(/\\ /g, ' ')
      state.push(tag + '_close', tag, -1)
    }
    state.pos += match[0].length
    return true
  })

  md.core.ruler.before('inline', 'callouts', state => {
    const tokens = state.tokens
    state.env.renderedFootnotes = new Set<string>()
    state.env.noteTitles = new Map<string, string>()
    for (let i = 0; i < tokens.length; i++) {
      const open = tokens[i]
      if (open.type === 'footnote_open') {
        const first = tokens[i + 2]
        if (first?.type === 'inline') state.env.noteTitles.set(open.meta.label, first.content)
      }
      if (open.type !== 'blockquote_open' || tokens[i + 1]?.type !== 'paragraph_open') continue
      const inline = tokens[i + 2]
      const match = calloutPattern.exec(inline.content)
      const kind = match?.[1].toUpperCase() as CalloutKind
      if (!match || !Object.prototype.hasOwnProperty.call(callouts, kind)) continue
      let end = i + 3
      while (end < tokens.length && tokens[end].level > open.level) end++
      const close = tokens[end]
      if (close?.type !== 'blockquote_close') continue
      open.type = 'callout_open'
      close.type = 'callout_close'
      open.meta = close.meta = { kind, fold: match[2], title: match[3] || '' }
      inline.content = inline.content.slice(match[0].length)
      if (!inline.content && tokens[i + 4] !== close) tokens.splice(i + 1, 3)
    }
  })

  const escape = md.utils.escapeHtml
  const rules = md.renderer.rules
  rules.shortcode = (tokens, i) => emojis[tokens[i].meta.label]
  rules.footnote_ref = (tokens, i, _options, env) => {
    const label = tokens[i].meta.label
    const id = encodeURIComponent(label)
    const seen = env.renderedFootnotes ??= new Set<string>()
    const anchor = seen.has(label) ? '' : ' id="ref-' + id + '"'
    seen.add(label)
    const title = escape(env.noteTitles?.get(label) || '')
    return '<sup class="md-ref" title="' + title + '" data-label="' + escape(label) + '"' + anchor + '><a href="#fn-' + encodeURIComponent(id) + '">[' + escape(label) + ']</a></sup>'
  }
  rules.footnote_open = (tokens, i) => {
    const label = tokens[i].meta.label
    const id = encodeURIComponent(label)
    return '<aside class="md-note" data-label="' + escape(label) + '" id="fn-' + id + '"><a href="#ref-' + encodeURIComponent(id) + '">[' + escape(label) + '] ↩</a><div>'
  }
  rules.footnote_close = () => '</div></aside>\n'
  rules.callout_open = (tokens, i) => {
    const { kind, fold, title } = tokens[i].meta
    const tag = fold ? 'details' : 'aside'
    const heading = fold ? 'summary' : 'strong'
    return '<' + tag + ' class="md-callout" data-title="' + escape(title) + '" data-kind="' + kind + '"' + (fold === '+' ? ' open' : '') +
      '><' + heading + ' class="md-callout-title">' + (fold ? calloutIcon('chevron') : '') +
      calloutIcon(kind) + '<span>' + escape(title || kind) + '</span>' + '</' + heading + '>'
  }
  rules.callout_close = (tokens, i) => tokens[i].meta.fold ? '</details>\n' : '</aside>\n'
}
