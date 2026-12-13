import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { SidebarRow } from '../utils/sidebarRows'

const GROUP = 16
const HEIGHT = 30

interface Props {
  rows: SidebarRow[]
  viewport: RefObject<HTMLDivElement>
  keep?: (string | null | undefined)[]
  children: (row: SidebarRow) => ReactNode
}

// Keep a lightweight placeholder for each group. Observing actual positions
// accounts for pinned items, zoom and the variable-height outline above a row.
export function SidebarRows({ rows, viewport, keep = [], children }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => new Set([0, 1]))
  const [focused, setFocused] = useState<number>()
  const [dragging, setDragging] = useState<number>()
  const count = Math.ceil(rows.length / GROUP)
  const virtual = count > 6 && typeof IntersectionObserver !== 'undefined'

  useLayoutEffect(() => {
    if (!virtual || !list.current || !viewport.current) return
    const observer = new IntersectionObserver(entries => {
      setVisible(previous => {
        const next = new Set(previous)
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.group)
          if (entry.isIntersecting) next.add(index)
          else next.delete(index)
        }
        return next
      })
    }, { root: viewport.current, rootMargin: '400px 0px' })
    for (const group of list.current.children) observer.observe(group)
    return () => observer.disconnect()
  }, [virtual, count, viewport])

  if (!virtual) return <>{rows.map(children)}</>
  return (
    <div ref={list}>
      {Array.from({ length: count }, (_, index) => {
        const start = index * GROUP
        const group = rows.slice(start, start + GROUP)
        // Never substitute a placeholder for an outline or an inline input.
        const mounted = visible.has(index) || focused === index || dragging === index ||
          group.some(({ entry }) => keep.includes(entry.path))
        return (
          <div key={index} data-group={index}
            style={mounted ? undefined : { height: group.length * HEIGHT }}
            onFocusCapture={() => setFocused(index)}
            onBlurCapture={() => setFocused(undefined)}
            onDragStartCapture={() => setDragging(index)}
            onDragEndCapture={() => setDragging(undefined)}
          >
            {mounted && group.map(children)}
          </div>
        )
      })}
    </div>
  )
}
