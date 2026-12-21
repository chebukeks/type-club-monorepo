// Stage 0 prototype. Ranges refer to the unchanged common source, never to
// serialized ProseMirror output. Keep ambiguous edits for a human decision.
type Edit = { from: number; to: number; text: string }
export type MergePart = { text: string } | { base: string; local: string; remote: string }

function uniqueLines(lines: string[]) {
  const positions = new Map<string, number>()
  lines.forEach((s, i) => { if (s.trim()) positions.set(s, positions.has(s) ? -1 : i) })
  return positions
}

function change(from: number, before: string, after: string): Edit {
  // Refine one modified line to whole words. Keep deletion and multi-line
  // replacement atomic so an edit within a deleted block cannot resurrect it.
  if (before && after && !before.trimEnd().includes('\n') && !after.trimEnd().includes('\n')
    && before.split('\n').length === after.split('\n').length) {
    const tokens = (s: string) => s.match(/[\p{L}\p{M}\p{N}_]+|\s+|./gu) ?? []
    const a = tokens(before), b = tokens(after)
    let start = 0, end = 0
    while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++
    while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1]) end++
    from += a.slice(0, start).join('').length
    before = a.slice(start, a.length - end).join('')
    after = b.slice(start, b.length - end).join('')
  }
  return { from, to: from + before.length, text: after }
}

export function differences(source: string, target: string): Edit[] {
  const a = source.split(/(?<=\n)/), b = target.split(/(?<=\n)/)
  const left = uniqueLines(a), right = uniqueLines(b)
  const edits: Edit[] = []
  let i = 0, j = 0, from = 0
  function block(x: number, y: number) {
    while (i < x && j < y && a[i] === b[j]) { from += a[i++].length; j++ }
    let tail = 0
    while (x - tail > i && y - tail > j && a[x - tail - 1] === b[y - tail - 1]) tail++
    if (i < x - tail || j < y - tail) {
      edits.push(change(from, a.slice(i, x - tail).join(''), b.slice(j, y - tail).join('')))
    }
    while (i < x) from += a[i++].length
    j = y
  }
  for (const [line, x] of left) {
    const y = right.get(line) ?? -1
    if (x < 0 || y < 0) continue
    // Reordered anchors indicate a move. Do not mix it with a concurrent edit.
    if (y < j) return [{ from: 0, to: source.length, text: target }]
    block(x, y)
    from += line.length
    i++; j++
  }
  block(a.length, b.length)
  return edits
}

export function reconcileMarkdown(base: string, local: string, remote: string): MergePart[] {
  if (local === remote || remote === base) return [{ text: local }]
  if (local === base) return [{ text: remote }]
  const edits = [
    ...differences(base, local).map(edit => ({ ...edit, side: 'local' })),
    ...differences(base, remote).map(edit => ({ ...edit, side: 'remote' })),
  ].sort((a, b) => a.from - b.from || a.to - b.to)
  const result: MergePart[] = []
  let pos = 0
  for (let i = 0; i < edits.length;) {
    const first = edits[i]
    const start = first.from
    let stop = first.to
    const group = [first]
    i++
    while (i < edits.length) {
      const next = edits[i]
      if (next.from > stop || (next.from === stop && next.from !== next.to && stop !== start)) break
      group.push(next)
      stop = Math.max(stop, next.to)
      i++
    }
    if (pos < start) result.push({ text: base.slice(pos, start) })
    if (group.length === 1) result.push({ text: first.text })
    else {
      const apply = (side: string) => {
        let cursor = start, value = ''
        for (const edit of group) {
          if (edit.side !== side) continue
          value += base.slice(cursor, edit.from) + edit.text
          cursor = edit.to
        }
        return value + base.slice(cursor, stop)
      }
      const a = apply('local'), b = apply('remote')
      result.push(a === b ? { text: a } : { base: base.slice(start, stop), local: a, remote: b })
    }
    pos = stop
  }
  if (pos < base.length) result.push({ text: base.slice(pos) })
  return result
}
