import { useLayoutEffect, useRef, useState } from 'react'
import { EditorCore, type EditorProps } from '@type-club/editor'
import type { EditorView } from 'prosemirror-view'
import type { Tab } from '../types'

interface Props extends EditorProps {
  tab?: Tab
  tabs: Tab[]
}

function tabKey(tab: Tab) {
  return JSON.stringify([tab.id, tab.filePath])
}

// Keep at most one previous local document. Never park a collaboration
// session, a draft, or a raw textarea with its own pending input buffer.
export function DesktopEditor({ tab, tabs, ...props }: Props) {
  const local = tab && props.resolveImageSrc && props.editorMode === 'seamless' && !props.readOnly &&
    !props.collaboration && !tab.isDraft && tab.articleId == null
    ? tab : undefined
  const current = local && tabKey(local)
  const [recent, setRecent] = useState<{ current?: string, previous?: string }>({})
  const previous = recent.previous && tabs.find(item => tabKey(item) === recent.previous)
  if (recent.current !== current) {
    setRecent(current ? { current, previous: recent.current } : {})
  } else if (recent.previous && !previous) {
    setRecent({ current })
  }
  if (!local) return <EditorCore key={tab?.id || 'draft'} {...props} />

  // Keep the DOM order stable when alternating between the same two tabs.
  // Moving a large document forces Chromium to lay it out again.
  const pair = previous && previous.id < local.id ? [previous, local] : [local, previous]
  return (
    <div className="relative flex-1 min-h-0 rounded-[inherit]">
      {pair.map(item => item && (
        <LocalEditor key={tabKey(item)}
          active={item === local} tab={item} options={props} />
      ))}
    </div>
  )
}

function LocalEditor({ active, tab, options }: { active: boolean, tab: Tab, options: EditorProps }) {
  // The key includes the path. Preserve the callbacks bound to this file,
  // including when another tab becomes active during the 200 ms sync delay.
  const { onChange, resolveImageSrc } = useRef({
    onChange: options.onChange, resolveImageSrc: options.resolveImageSrc,
  }).current
  const view = useRef<EditorView | null>(null)
  const outline = useRef<Parameters<NonNullable<EditorProps['onTocUpdate']>>>()
  const mount = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    // Exclude the inactive document from focus, find-in-page and accessibility.
    mount.current!.inert = !active
    if (!active) return
    if (view.current && !view.current.isDestroyed) {
      options.onEditorView?.(view.current)
      if (outline.current) options.onTocUpdate?.(...outline.current)
    }
    return () => {
      window.dispatchEvent(new Event('editor-flush-sync'))
    }
  }, [active])

  return (
    <div ref={mount} data-local-editor={active ? 'active' : 'inactive'}
      className="absolute inset-0 flex flex-col rounded-[inherit]"
      style={active ? undefined : { contentVisibility: 'hidden', opacity: 0, pointerEvents: 'none' }}>
      <EditorCore {...options}
        content={tab.content}
        scrollTop={tab.scrollTop}
        onScroll={active ? options.onScroll : undefined}
        onChange={onChange}
        resolveImageSrc={resolveImageSrc}
        onEditorView={next => {
          view.current = next
          if (active) options.onEditorView?.(next)
        }}
        onTocUpdate={(...args) => {
          outline.current = args
          if (active) options.onTocUpdate?.(...args)
        }}
      />
    </div>
  )
}
