import type { Transaction } from 'prosemirror-state'
import { AttrStep } from 'prosemirror-transform'

export type BlockRange = { from: number; to: number }

// Step maps use coordinates of successive documents. Carry the bounds
// forward, then expand to full text blocks so token boundaries can change.
export function changedRange(tr: Transaction, pending?: BlockRange): BlockRange {
  let from = pending?.from ?? Infinity, to = pending?.to ?? -1
  for (const [i, step] of tr.steps.entries()) {
    const map = tr.mapping.maps[i]
    if (to >= 0) {
      from = map.map(from, -1)
      to = map.map(to, 1)
    }
    let located = false
    map.forEach((_oldStart, _oldEnd, start, end) => {
      located = true
      from = Math.min(from, start)
      to = Math.max(to, end)
    })
    if (!located) {
      // Changing only the language has an empty step map.
      if (!(step instanceof AttrStep)) return { from: 0, to: tr.doc.content.size }
      from = Math.min(from, step.pos)
      to = Math.max(to, step.pos + 1)
    }
  }
  // Inline math can itself have text children. Expand to the containing
  // block so a spell scan never enters a formula halfway through.
  const edge = (pos: number, start: boolean) => {
    const point = tr.doc.resolve(pos)
    for (let d = point.depth; d > 0; d--) {
      if (point.node(d).isTextblock) return start ? point.start(d) : point.end(d)
    }
    return pos
  }
  return { from: edge(from, true), to: edge(to, false) }
}
