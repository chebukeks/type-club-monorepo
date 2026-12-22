// Match the backend reader projection before uploading a local document.
// Preview must not silently send an unconnected file to the server.
export function readerMarkdown(source: string) {
  if (!/suggestion-/i.test(source)) return source
  const clean = source.replace(/<span\s+class\s*=\s*["']suggestion-note["'](?:[^<>"']|"[^"]*"|'[^']*')*>(?:<\/span\s*>)?/gi, '')
  const spans = /<\/span\s*>|<span\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi
  const stack: (string | undefined)[] = []
  let hidden = 0, pos = 0, result = ''
  for (const match of clean.matchAll(spans)) {
    if (!hidden) result += clean.slice(pos, match.index)
    const tag = match[0]
    let kind
    if (tag.startsWith('</')) {
      kind = stack.pop()
      if (kind === 'insert') hidden--
    } else {
      kind = tag.match(/^<span\s+class\s*=\s*["']suggestion-(insert|delete)["']/i)?.[1].toLowerCase()
      stack.push(kind)
      if (kind === 'insert') hidden++
    }
    if (!hidden && !kind) result += tag
    pos = match.index! + tag.length
  }
  return hidden ? result : result + clean.slice(pos)
}

export type Edition = { title: string; content: string }
export type PublicationInfo = {
  access_state?: string
  publication?: import('../PublicationFields').PublicationOptions
  slug?: string
  shared_tasks?: Record<string, boolean> | null
  published_snapshot?: Edition | null
  publication_updated_at?: string | null
  publication_status?: 'draft' | 'published' | 'changed' | 'withdrawn' | 'blocked' | null
}

export function publicationLabel(info: PublicationInfo, draft: Edition) {
  if (info.publication_status === 'blocked') return 'publish.blocked'
  if (info.publication_status === 'withdrawn') return 'publish.withdrawn'
  const previous = info.published_snapshot
  if (!previous) return 'publish.draftStatus'
  if (info.publication?.auto_update) return 'publish.autoStatus'
  return previous.title !== draft.title || previous.content !== readerMarkdown(draft.content)
    ? 'publish.changed' : 'publish.active'
}
