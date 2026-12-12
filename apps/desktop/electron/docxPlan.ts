export interface ExportToken {
  type: string
  content: string
  tag?: string
  children?: ExportToken[]
}

type Mark = 'bold' | 'italic' | 'strike'
export type Run =
  | { kind: 'text', text: string, marks: Mark[] }
  | { kind: 'math' | 'code', text: string }
interface Row { header: boolean, cells: Run[][] }
export type Block =
  | { kind: 'heading', level: number, text: string }
  | { kind: 'code' | 'math', text: string }
  | { kind: 'paragraph' | 'quote' | 'bullet' | 'ordered', quote: boolean, runs: Run[] }
  | { kind: 'table', rows: Row[] }
  | { kind: 'hr' }

export function cleanExportMarkdown(markdown: string): string {
  return markdown
    .replace(/^---[\s\S]*?---\r?\n*/, '')
    .replace(/^\+\+\+[\s\S]*?\+\+\+\r?\n*/, '')
    .replace(/<span[^>]*class="[^"]*suggestion-delete[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<span[^>]*class="[^"]*suggestion-insert[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, '$1')
    .replace(/<span[^>]*class="[^"]*suggestion-note[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
}

function inline(tokens: ExportToken[]): Run[] {
  const runs: Run[] = []
  const marks: Mark[] = []
  for (const { type, content } of tokens) {
    switch (type) {
      case 'strong_open': marks.push('bold'); break
      case 'em_open': marks.push('italic'); break
      case 's_open': marks.push('strike'); break
      case 'strong_close':
      case 'em_close':
      case 's_close': marks.pop(); break
      case 'code_inline': runs.push({ kind: 'code', text: content }); break
      case 'math_inline':
      case 'math_inline_double': runs.push({ kind: 'math', text: content.trim() }); break
      case 'link_open':
      case 'link_close': break
      default:
        if (content) runs.push({ kind: 'text', text: content, marks: [...marks] })
    }
  }
  return runs
}

export function planDocx(tokens: ExportToken[], gost: boolean): Block[] {
  const blocks: Block[] = []
  let list: 'bullet' | 'ordered' | undefined
  let quote = false
  let header = false
  let rows: Row[] = []
  let cells: Run[][] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const next = tokens[i + 1]
    switch (token.type) {
      case 'heading_open': {
        const level = Number(token.tag?.slice(1)) || 1
        const title = next?.type === 'inline' ? next.content : ''
        blocks.push({ kind: 'heading', level, text: gost ? title.replace(/\.$/, '') : title })
        i += 2
        break
      }
      case 'code_block':
      case 'fence':
        for (const line of token.content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')) {
          blocks.push({ kind: 'code', text: line || ' ' })
        }
        break
      case 'math_block': blocks.push({ kind: 'math', text: token.content.trim() }); break
      case 'hr': blocks.push({ kind: 'hr' }); break
      case 'bullet_list_open': list = 'bullet'; break
      case 'ordered_list_open': list = 'ordered'; break
      case 'bullet_list_close':
      case 'ordered_list_close': list = undefined; break
      case 'blockquote_open': quote = true; break
      case 'blockquote_close': quote = false; break
      case 'paragraph_open':
        if (next?.type === 'inline') {
          const children = next.children || []
          if (children.length === 1 && ['math_inline_double', 'math_block'].includes(children[0].type)) {
            blocks.push({ kind: 'math', text: children[0].content.trim() })
          } else {
            blocks.push({ kind: list ?? (quote ? 'quote' : 'paragraph'), quote, runs: inline(children) })
          }
          i += 2
        }
        break
      case 'table_open': rows = []; break
      case 'table_close':
        if (rows.length) blocks.push({ kind: 'table', rows })
        break
      case 'thead_open': header = true; break
      case 'thead_close': header = false; break
      case 'tr_open': cells = []; break
      case 'tr_close': rows.push({ header, cells }); break
      case 'th_open':
      case 'td_open':
        if (next?.type === 'inline') {
          cells.push(inline(next.children || []))
          i += 2
        }
        break
    }
  }
  return blocks
}
