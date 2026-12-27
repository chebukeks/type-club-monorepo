import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import { fencedCode } from './notebook'

const sections = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']
const symbols: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
}
function escapeTex(text: string) {
  return text.replace(/[\\{}%$#&_~^]/g, c => symbols[c] ?? '\\' + c)
}

const wrappers: Record<string, string> = {
  bullet_list: 'itemize', ordered_list: 'enumerate', blockquote: 'quote',
}

export function exportLatex(markdown: string): string {
  const md = new MarkdownIt().use(texmath, { engine: katex, delimiters: 'dollars' })
  const blocks = md.parse(markdown, {})
  let body = ''
  let column = 0
  for (const [index, token] of blocks.entries()) {
    const kind = token.type.replace(/_(open|close)$/, '')
    if (wrappers[kind]) {
      body += (token.nesting === 1 ? '\\begin{' : '\\end{') + wrappers[kind] + '}\n'
      continue
    }
    switch (token.type) {
      case 'heading_open': body += '\\' + sections[Math.min(4, Number(token.tag.slice(1)) - 1)] + '*{'; break
      case 'heading_close': body += '}\n\n'; break
      case 'paragraph_close': body += token.hidden ? '\n' : '\n\n'; break
      case 'list_item_open': body += '\\item '; break
      case 'hr': body += '\\hrule\n\n'; break
      case 'fence':
      case 'code_block':
        if (token.content.includes('\\end{verbatim}')) throw new Error('VERBATIM_END')
        body += '\\begin{verbatim}\n' + token.content + '\\end{verbatim}\n\n'
        break
      case 'math_block':
      case 'math_block_eqno': body += '\\[\n' + token.content.trim() + '\n\\]\n\n'; break
      case 'thead_open': {
        let columns = 0
        for (let i = index + 1; i < blocks.length && blocks[i].type !== 'thead_close'; i++) {
          if (blocks[i].type === 'th_open') columns++
        }
        body += '\\begin{tabular}{' + 'l'.repeat(columns) + '}\n'
        break
      }
      case 'tr_open': column = 0; break
      case 'td_open':
      case 'th_open': if (column++) body += ' & '; break
      case 'tr_close': body += ' \\\\\n'; break
      case 'thead_close': body += '\\hline\n'; break
      case 'table_close': body += '\\end{tabular}\n\n'; break
      case 'inline':
        for (const t of token.children ?? []) {
          switch (t.type) {
            case 'strong_open': body += '\\textbf{'; break
            case 'em_open': body += '\\emph{'; break
            case 'link_open': body += '\\href{' + escapeTex(t.attrGet('href') || '') + '}{'; break
            case 'link_close':
            case 'em_close':
            case 'strong_close': body += '}'; break
            case 'code_inline': body += '\\texttt{' + escapeTex(t.content) + '}'; break
            case 'math_inline':
            case 'math_inline_double': body += '$' + t.content + '$'; break
            case 'hardbreak': body += '\\\\\n'; break
            case 'softbreak': body += '\n'; break
            case 'image': body += '\\href{' + escapeTex(t.attrGet('src') || '') + '}{' + escapeTex(t.content || 'Image') + '}'; break
            default: body += escapeTex(t.content)
          }
        }
        break
    }
  }
  return [
    '\\documentclass{article}', '\\usepackage[T2A,T1]{fontenc}', '\\usepackage[utf8]{inputenc}',
    '\\usepackage[english,russian]{babel}', '\\usepackage{amsmath,amssymb,hyperref}',
    '\\begin{document}', body.trim(), '\\end{document}', '',
  ].join('\n')
}

// Balanced arguments, no macro expansion, external file access or TeX execution.
function argument(text: string, start: number) {
  if (text[start] !== '{') return null
  let depth = 1
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return { value: text.slice(start + 1, i), end: i + 1 }
  }
  throw new Error('TEX_INVALID')
}

function readTex(text: string, depth = 0): string {
  if (depth > 48) throw new Error('TEX_INVALID')
  const lists: number[] = []
  let out = ''
  const commands = /%[^\n]*|\\(?:[a-zA-Z]+\*?|.)|\$\$?/g
  let offset = 0
  for (let m; (m = commands.exec(text));) {
    out += text.slice(offset, m.index)
    offset = commands.lastIndex
    const raw = m[0]
    if (raw.startsWith('%')) continue
    const delimiter = raw === '\\[' ? '\\]' : raw === '\\(' ? '\\)' : raw.startsWith('$') ? raw : ''
    if (delimiter) {
      let end = text.indexOf(delimiter, offset)
      while (end !== -1 && text[end - 1] === '\\') end = text.indexOf(delimiter, end + 1)
      if (end === -1) { out += raw; continue }
      const math = text.slice(offset, end).trim()
      out += delimiter === '$$' || delimiter === '\\]' ? '\n\n$$\n' + math + '\n$$\n\n' : '$' + math + '$'
      commands.lastIndex = offset = end + delimiter.length
      continue
    }
    const name = raw.slice(1).replace(/\*$/, '')
    if (name.length === 1 && '{}$#%_&'.includes(name)) { out += name; continue }
    if (name === '\\') { out += '  \n'; continue }
    if (name === 'hrule') { out += '\n\n---\n\n'; continue }
    if (name === 'item') {
      const n = lists.length - 1
      const prefix = lists[n] > 0 ? lists[n]++ + '.' : '-'
      if (!out.endsWith('\n')) out += '\n'
      out += '    '.repeat(Math.max(0, n)) + prefix + ' '
      commands.lastIndex = offset = offset + (text.slice(offset).match(/^[ \t]*/)?.[0].length ?? 0)
      continue
    }
    if (sections.includes(name) || name === 'chapter' || name === 'includegraphics') {
      const options = text.slice(offset).match(/^\s*\[[^\]]*\]\s*(?=\{)/)
      if (options) offset += options[0].length
    }
    const arg = argument(text, offset)
    if (!arg) { out += raw; continue }
    commands.lastIndex = offset = arg.end
    const value = arg.value
    if (name === 'begin' || name === 'end') {
      if (value === 'itemize' || value === 'enumerate') {
        if (name === 'begin') lists.push(value === 'enumerate' ? 1 : 0)
        else lists.pop()
        out += '\n'
        continue
      }
      const close = '\\end{' + value + '}'
      const end = text.indexOf(close, offset)
      if (name !== 'begin' || end < 0) { out += raw + '{' + value + '}'; continue }
      const inner = text.slice(offset, end)
      commands.lastIndex = offset = end + close.length
      if (['verbatim', 'lstlisting', 'minted'].includes(value)) {
        const language = value === 'minted' ? inner.match(/^\{([^}]+)\}/)?.[1] : inner.match(/^\[language=(\w+)/)?.[1]
        const code = value === 'verbatim' ? inner : inner.replace(/^(?:\[[^\]]*\]|\{[^}]+\})/, '')
        out += '\n\n' + fencedCode(code.replace(/^\n/, ''), language) + '\n\n'
      } else if (/^(equation|align|gather|displaymath)\*?$/.test(value)) {
        const env = value.startsWith('align') ? 'aligned' : value.startsWith('gather') ? 'gathered' : ''
        out += '\n\n$$\n' + (env ? '\\begin{' + env + '}\n' + inner.trim() + '\n\\end{' + env + '}' : inner.trim()) + '\n$$\n\n'
      } else if (value === 'quote' || value === 'quotation') {
        out += '\n\n' + readTex(inner, depth + 1).trim().replace(/^/gm, '> ') + '\n\n'
      } else if (value === 'tabular') {
        const rows = inner.slice(argument(inner, 0)?.end ?? 0).replace(/\\hline/g, '').split('\\\\').filter(r => r.trim())
        const table = rows.map(r => r.split(/(?<!\\)&/).map(c => readTex(c.trim(), depth + 1).replace(/\|/g, '\\|')))
        if (table.length) table.splice(1, 0, table[0].map(() => '---'))
        out += '\n\n' + table.map(row => '| ' + row.join(' | ') + ' |').join('\n') + '\n\n'
      } else out += raw + '{' + value + '}' + inner + close
      continue
    }
    const nested = () => readTex(value, depth + 1)
    if (sections.includes(name) || name === 'chapter') {
      out += '\n\n' + '#'.repeat(Math.max(1, sections.indexOf(name) + 1)) + ' ' + nested() + '\n\n'
    } else if (name === 'textbf') out += '**' + nested() + '**'
    else if (name === 'emph' || name === 'textit') out += '*' + nested() + '*'
    else if (name === 'texttt') out += '`' + nested() + '`'
    else if (name === 'textbackslash') out += '\\'
    else if (name === 'textasciitilde') out += '~'
    else if (name === 'textasciicircum') out += '^'
    else if (name === 'includegraphics') out += '![](' + value + ')'
    else if (name === 'url') out += '<' + nested() + '>'
    else if (name === 'href' && text[offset] === '{') {
      const label = argument(text, offset)!
      out += '[' + readTex(label.value, depth + 1) + '](' + nested() + ')'
      commands.lastIndex = offset = label.end
    } else out += raw + '{' + value + '}'
  }
  // Compact block separators without altering source code or display math.
  let fence = ''
  let blank = false
  return (out + text.slice(offset)).split('\n').filter(line => {
    if (fence) {
      if (line === fence) fence = ''
      return true
    }
    fence = line.match(/^`{3,}/)?.[0] ?? (line === '$$' ? '$$' : '')
    const keep = !blank || line !== ''
    blank = line === ''
    return keep
  }).join('\n')
}

export function importLatex(input: string): string {
  const text = input.replace(/\r\n?/g, '\n')
  const documentStart = '\\begin{document}'
  const begin = text.indexOf(documentStart)
  const end = text.lastIndexOf('\\end{document}')
  if (begin >= 0 && end <= begin) throw new Error('TEX_INVALID')
  const titleAt = text.indexOf('\\title{')
  const title = titleAt >= 0 && titleAt < begin ? argument(text, titleAt + 6)?.value : ''
  const body = begin < 0 ? text : text.slice(begin + documentStart.length, end).replace('\\maketitle', '')
  return ((title ? '# ' + readTex(title) + '\n\n' : '') + readTex(body).trim()).trim()
}
