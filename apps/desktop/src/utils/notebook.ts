import MarkdownIt from 'markdown-it'

const languageName = (value: unknown) =>
  typeof value === 'string' && /^[\w.+#-]{1,48}$/.test(value) ? value : ''

export function fencedCode(value: string, language = '') {
  let length = 3
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1)
  const fence = '`'.repeat(length)
  return fence + languageName(language) + '\n' + value.replace(/\n$/, '') + '\n' + fence
}

function sourceText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every(line => typeof line === 'string')) return value.join('')
  throw new Error('IPYNB_INVALID')
}

// Read only source cells. Never execute code or load HTML/JS from cell outputs.
export function importNotebook(input: string): string {
  const notebook = JSON.parse(input)
  if (notebook?.nbformat !== 4 || !Array.isArray(notebook.cells)) throw new Error('IPYNB_INVALID')
  const language = languageName(notebook.metadata?.language_info?.name)
    || languageName(notebook.metadata?.kernelspec?.language) || 'python'
  return notebook.cells.map((cell: {
    cell_type: string
    source: unknown
    metadata?: { vscode?: { languageId?: unknown } }
  }) => {
    const source = sourceText(cell.source).replace(/\r\n?/g, '\n')
    switch (cell.cell_type) {
      case 'markdown': return source
      case 'code': return fencedCode(source, languageName(cell.metadata?.vscode?.languageId) || language)
      case 'raw': return fencedCode(source, 'raw')
      default: throw new Error('IPYNB_INVALID')
    }
  }).join('\n\n')
}

export function exportNotebook(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const cells: object[] = []
  let language = ''
  let start = 0
  function addText(end: number) {
    const source = lines.slice(start, end).join('\n').replace(/^\n+|\n+$/g, '')
    if (source) cells.push({ id: 'cell-' + cells.length, cell_type: 'markdown', metadata: {}, source })
  }
  for (const token of new MarkdownIt().parse(lines.join('\n'), {})) {
    if (token.type !== 'fence' || token.level !== 0 || !token.map) continue
    addText(token.map[0])
    start = token.map[1]
    const lang = languageName(token.info.trim().split(/\s+/)[0])
    const cell = { id: 'cell-' + cells.length, source: token.content.replace(/\n$/, '') }
    if (lang === 'raw') {
      cells.push({ ...cell, cell_type: 'raw', metadata: {} })
    } else {
      language ||= lang
      cells.push({ ...cell, cell_type: 'code', execution_count: null, outputs: [],
        metadata: lang ? { vscode: { languageId: lang } } : {} })
    }
  }
  addText(lines.length)
  return JSON.stringify({ nbformat: 4, nbformat_minor: 5,
    metadata: { language_info: { name: language || 'python' } }, cells }, null, 2) + '\n'
}
