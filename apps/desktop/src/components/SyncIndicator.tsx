import { useSyncExternalStore } from 'react'
import { CloudAlert, CloudCheck, CloudOff, Clock, RefreshCw } from 'lucide-react'
import { useEditorTranslation } from '../context/EditorContext'
import type { Link } from '../utils/fileExchange'

export type Status = 'paused' | 'busy' | 'waiting' | 'modified' | 'reviewNeeded' | 'synced' | 'failed' | 'unavailable' | 'offline'
type Badge = Pick<Link, 'article' | 'mode'> & { status: Status }
const subscribers = new Set<() => void>()
let badges = new Map<string, Badge>()
const subscribe = (fn: () => void) => {
  subscribers.add(fn)
  return () => { subscribers.delete(fn) }
}
export function updateBadges(links: Link[], statuses: Record<string, Status>, paused: boolean) {
  const next = new Map<string, Badge>()
  for (const link of links) {
    const status = paused || link.paused ? 'paused' : statuses[link.id] ?? 'waiting'
    const { mode, article, path } = link
    next.set(path, { mode, article, status })
    for (let i = 1; i < path.length; i++) {
      if (path[i] !== '/' && path[i] !== '\\') continue
      const directory = path.slice(0, i)
      const old = next.get(directory)
      if (!old || old.status === 'synced' || isProblem(status)) next.set(directory, { mode, status })
    }
  }
  badges = next
  for (const fn of subscribers) fn()
}
function isProblem(status: Status) {
  return status === 'failed' || status === 'unavailable' || status === 'reviewNeeded'
}

export function SyncIndicator({ path, tab }: { path: string; tab?: boolean }) {
  const badge = useSyncExternalStore(subscribe, () => badges.get(path))
  const t = useEditorTranslation()
  if (!badge) return null
  const { status, mode, article } = badge
  const visibility = localStorage.getItem('sync-indicators')
  if (!tab && !isProblem(status) && (visibility === 'issues' || (visibility !== 'all' && status === 'synced'))) return null
  const Icon = isProblem(status) ? CloudAlert : status === 'synced' ? CloudCheck :
    status === 'paused' || status === 'offline' ? CloudOff : status === 'busy' ? RefreshCw : Clock
  return <span className="shrink-0" title={[path, article && '/editor/' + article,
    t(`fileSync.${mode}`), t(`fileSync.${status}`)].filter(Boolean).join('\n')}>
    <Icon size={14} color={isProblem(status) ? 'var(--text-danger)' : 'var(--accent)'}/>
  </span>
}
