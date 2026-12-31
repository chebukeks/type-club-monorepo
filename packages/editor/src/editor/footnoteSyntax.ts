import type MarkdownIt from 'markdown-it'

export function footnoteSyntax(md: MarkdownIt) {
  md.inline.ruler.before('strikethrough', 'footnote_ref', (state, silent) => {
    if (state.src[state.pos] !== '[') return false
    const match = /^\[\^([^\s\[\]]+)\](?!\()/.exec(state.src.slice(state.pos, state.posMax))
    if (!match) return false
    if (!silent) state.push('footnote_ref', '', 0).meta = { label: match[1] }
    state.pos += match[0].length
    return true
  })

  // Claim definitions before markdown-it consumes them as ordinary link destinations.
  md.block.ruler.before('reference', 'footnote', (state, line, end, silent) => {
    const first = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
    const match = /^\[\^([^\s\[\]]+)\]:[ \t]*(.*)$/.exec(first)
    if (!match || state.sCount[line] - state.blkIndent >= 4) return false
    if (silent) return true
    let next = line + 1
    while (next < end && (state.isEmpty(next) || state.sCount[next] >= state.blkIndent + 4)) next++
    const body = [match[2], state.getLines(line + 1, next, state.blkIndent + 4, false)].join('\n').trimEnd()
    const open = state.push('footnote_open', 'aside', 1)
    open.meta = { label: match[1] }
    open.map = [line, next]
    const children: typeof state.tokens = []
    const depth = state.env.noteDepth || 0
    if (body && depth < 8) {
      state.md.block.parse(body, state.md, { ...state.env, noteDepth: depth + 1 }, children)
    }
    if (children.length) {
      for (const token of children) {
        token.level += state.level
        state.tokens.push(token)
      }
    } else {
      state.push('paragraph_open', 'p', 1)
      const inline = state.push('inline', '', 0)
      inline.content = body
      inline.children = []
      state.push('paragraph_close', 'p', -1)
    }
    state.push('footnote_close', 'aside', -1).meta = open.meta
    state.line = next
    return true
  }, { alt: ['paragraph', 'reference'] })
}
