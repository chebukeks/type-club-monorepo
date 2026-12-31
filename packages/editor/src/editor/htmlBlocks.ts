import type MarkdownIt from 'markdown-it'

// Claim complete standalone fragments before CommonMark's blank-line HTML
// rule can split a table or swallow the Markdown following a closing tag.
export const htmlStart = /^ {0,3}<(p|div|h[1-6]|table|details|picture|figure|blockquote|section|center|ul|ol|dl|pre|a|kbd|sub|sup|strong|b|em|i|img|br|hr)(?=[\s/>]|$)/i

export function htmlBlocks(md: MarkdownIt) {
  md.block.ruler.before('html_block', 'readme_html', (state, line, end, silent) => {
    const first = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
    const match = htmlStart.exec(first)
    if (!match || state.sCount[line] - state.blkIndent >= 4) return false
    const name = match[1].toLowerCase()
    const single = ['img', 'br', 'hr'].includes(name)
    const tag = new RegExp('<(/?)' + name + '(?=[\\s/>]|$)', 'ig')
    let depth = 0
    for (let i = line; i < end; i++) {
      if (!state.isEmpty(i) && state.sCount[i] < state.blkIndent) return false
      const text = state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i])
      if (single) {
        if (!text.includes('>') && name === 'img' && !state.isEmpty(i)) continue
        if (!/>\s*$/.test(text)) return false
      } else {
        for (const token of text.matchAll(tag)) depth += token[1] ? -1 : 1
        if (depth > 0) continue
        if (depth < 0 || !text.trimEnd().toLowerCase().endsWith('</' + name + '>')) return false
      }
      if (silent) return true
      const token = state.push('readme_html', '', 0)
      token.map = [line, i + 1]
      token.content = state.getLines(line, i + 1, state.blkIndent, false)
      state.line = i + 1
      return true
    }
    return false
  }, { alt: ['paragraph'] })
}
