import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importNotebook, exportNotebook } from '../notebook'
import { importLatex, exportLatex } from '../latex'

test('Jupyter v4 reads split sources, respects per-cell languages and skips executable output', () => {
  const notebook = { nbformat: 4, metadata: { kernelspec: { language: 'python' } }, cells: [
    { cell_type: 'markdown', source: ['# Глава\n', 'Формула $a^2$'] },
    { cell_type: 'code', source: ['print("```")\n', 'x = 2'], outputs: [{ data: { 'text/html': '<script>unsafe()</script>' } }] },
    { cell_type: 'code', source: 'a <- 1', metadata: { vscode: { languageId: 'r' } } },
    { cell_type: 'raw', source: 'literal' },
  ] }
  const md = importNotebook(JSON.stringify(notebook))
  assert.match(md, /````python/)
  assert.doesNotMatch(md, /unsafe/)
  const result = JSON.parse(exportNotebook(md))
  assert.equal(result.nbformat, 4)
  assert.equal(result.metadata.language_info.name, 'python')
  assert.deepEqual(result.cells.map((c: { source: string }) => c.source), [
    '# Глава\nФормула $a^2$', 'print("```")\nx = 2', 'a <- 1', 'literal',
  ])
  assert.equal(result.cells[1].execution_count, null)
  assert.deepEqual(result.cells[1].outputs, [])
  assert.equal(result.cells[2].metadata.vscode.languageId, 'r')
  assert.equal(result.cells[3].cell_type, 'raw')
})

test('notebook validation rejects malformed inputs and keeps nested fences in Markdown', () => {
  assert.throws(() => importNotebook('{}'))
  assert.throws(() => importNotebook('{"nbformat":4,"cells":[{"cell_type":"code","source":[1]}]}'))
  const md = '> ```js\n> 1\n> ```'
  assert.equal(JSON.parse(exportNotebook(md)).cells[0].source, md)
})

test('LaTeX round trip keeps Russian text, math, escaped symbols, links, lists and code', () => {
  const md = '# Глава\n\n**Тест** 100% & a_b [ссылка](https://example.com) $x_i$\n\n' +
    '$$\n\\frac{x}{y}\n$$\n\n- один\n- два\n\n```\n# 100%\n\n\nprint(1)\n```'
  const tex = exportLatex(md)
  assert.match(tex, /\\begin\{document\}/)
  assert.match(tex, /100\\% \\& a\\_b/)
  assert.equal(importLatex(tex), md)
})

test('LaTeX imports nested markup and equations without expanding directives', () => {
  const md = importLatex('\\title{Test}\n\\begin{document}\\maketitle\n' +
    '\\section{One}\\textbf{a \\emph{b}} % ignored\n\\begin{equation}x^2\\end{equation}\n' +
    '\\input{other.tex}\\end{document}')
  assert.match(md, /^# Test\n\n# One\n\n\*\*a \*b\*\*\*/)
  assert.match(md, /\$\$\nx\^2\n\$\$/)
  assert.match(md, /\\input\{other.tex\}/)
  assert.doesNotMatch(md, /ignored|maketitle/)
  assert.throws(() => importLatex('\\begin{document}missing end'))
})

test('each table exports its own column count', () => {
  const tex = exportLatex('| A | B |\n|---|---|\n| x | y |\n\n| C |\n|---|\n| z |')
  assert.match(tex, /\\begin\{tabular\}\{ll\}/)
  assert.match(tex, /\\begin\{tabular\}\{l\}/)
  assert.match(importLatex(tex), /\| A \| B \|\n\| --- \| --- \|\n\| x \| y \|/)
})
