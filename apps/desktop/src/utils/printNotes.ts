import type { PdfExportParams } from '../types'

// Chromium has no footnote area. Measure the rendered blocks after fonts,
// diagrams and images settle, reserving room for each page's own notes.
export function paginateNotes(options: PdfExportParams, gost: boolean) {
  const notes = new Map<string, HTMLElement>()
  for (const note of document.querySelectorAll<HTMLElement>('aside.md-note[data-label]')) {
    notes.set(note.dataset.label!, note)
  }
  if (!notes.size) return
  const referenced = new Set(Array.from(document.querySelectorAll<HTMLElement>('.md-ref'), ref => ref.dataset.label))
  for (const [label, note] of notes) if (referenced.has(label)) note.remove()
  const [short, long] = options.pageSize === 'Letter' ? [215.9, 279.4] : [210, 297]
  const width = (options.landscape ? long : short) - 40
  const height = (options.landscape ? short : long) - (gost ? 20 : 15) -
    (options.pageNumbers ? 16 : gost ? 20 : 15) - 1
  const css = document.createElement('style')
  css.textContent = `
    @page { margin: ${gost ? '20mm 10mm' : '15mm 20mm'} ${options.pageNumbers ? 16 : gost ? 20 : 15}mm ${gost ? 30 : 20}mm }
    body { padding: 0 !important; width: ${width}mm; max-width: none }
    .print-sheet { display: flex; flex-direction: column; min-height: ${height}mm; break-before: page }
    .print-sheet:first-child { break-before: auto }
    .print-sheet > div { display: flow-root }
    .print-sheet > footer { margin-top: auto; overflow-wrap: anywhere }
    .print-sheet > footer:not(:empty) { padding-top: 2mm; border-top: 1px solid currentColor }
    .print-sheet .md-note p { text-indent: 0 !important }
    .print-sheet nav { break-after: auto !important }
  `
  document.head.append(css)
  const blocks = Array.from(document.body.children) as HTMLElement[]
  document.body.replaceChildren()
  const printed = new Set<string>()
  function newPage() {
    const sheet = document.createElement('section')
    sheet.className = 'print-sheet'
    const main = document.createElement('div')
    const footer = document.createElement('footer')
    sheet.append(main, footer)
    document.body.append(sheet)
    const limit = sheet.getBoundingClientRect().height
    const labels = new Set<string>()
    function append(block: HTMLElement, force = false, probe = false) {
      main.append(block)
      const additions: string[] = []
      for (const ref of block.querySelectorAll<HTMLElement>('.md-ref[data-label]')) {
        const label = ref.dataset.label!
        const note = notes.get(label)
        if (!note || labels.has(label)) continue
        const copy = note.cloneNode(true) as HTMLElement
        if (printed.has(label)) copy.removeAttribute('id')
        footer.append(copy)
        labels.add(label)
        additions.push(label)
      }
      const fits = force || sheet.getBoundingClientRect().height <= limit + 0.1
      if (!fits || probe) {
        block.remove()
        for (const label of additions) {
          labels.delete(label)
          footer.lastElementChild!.remove()
        }
        return fits
      }
      for (const label of additions) printed.add(label)
      return true
    }
    return { main, append }
  }

  let page = newPage()
  let pageBreak = false
  for (let block of blocks) {
    if (pageBreak) page = newPage()
    pageBreak = block.tagName === 'NAV'
    while (!page.append(block)) {
      // Keep short paragraphs and their references together near a page boundary.
      const keep = page.main.childElementCount && block.matches('p') && (block.textContent?.length ?? 0) < 280
      const parts = keep ? undefined : splitBlock(block, page.append)
      if (!parts && page.main.childElementCount) {
        page = newPage()
        continue
      }
      if (!parts) {
        // Leave oversized indivisible objects in normal print flow without clipping.
        page.append(block, true)
        break
      }
      page.append(parts[0], true)
      block = parts[1]
      page = newPage()
    }
  }
}

function splitBlock(block: HTMLElement, append: (block: HTMLElement, force: boolean, probe: boolean) => boolean) {
  const cuts: [Node, number][] = []
  if (block.matches('p, pre')) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('.md-ref,.katex,svg')) continue
      for (const match of node.textContent!.matchAll(/\s+/g)) cuts.push([node, match.index! + match[0].length])
    }
  } else if (block.matches('ol, ul, blockquote')) {
    for (let i = 1; i < block.childNodes.length; i++) cuts.push([block, i])
  }
  const range = document.createRange()
  const part = (index: number, tail = false) => {
    range.selectNodeContents(block)
    if (tail) range.setStart(...cuts[index])
    else range.setEnd(...cuts[index])
    const copy = block.cloneNode(false) as HTMLElement
    copy.append(range.cloneContents())
    return copy
  }
  let lo = -1, hi = cuts.length
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    const candidate = part(mid)
    if (append(candidate, false, true)) {
      lo = mid
    } else hi = mid
  }
  if (lo < 0) return
  const head = part(lo), tail = part(lo, true)
  if (tail instanceof HTMLOListElement) tail.start += head.children.length
  return [head, tail]
}
