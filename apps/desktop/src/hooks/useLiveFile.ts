import { useEffect, useRef, useState } from 'react'
import type { CollaborationConfig } from '@type-club/editor'
import { yFragmentToMarkdown } from '../../../../packages/editor/src/editor/collabSync'
import { api, getToken, type User } from '../api'
import type { Tab } from '../types'
import { useCollaboration } from './useCollaboration'
import { syncStore } from '../utils/syncStore'
import { useOffline } from '../utils/offlineMode'
import { markdownText } from '../utils/fileExchange'
import { inspectConditions, policyBlocked } from '../utils/syncPolicy'

// Only a clean, already reconciled local tab can join a room. Never bind a
// detached Y.Doc from an earlier connection to a reconnected provider.
export function useLiveFile(tab: Tab | undefined, user: User | null, enabled: boolean) {
  const offline = useOffline()
  const path = enabled && !offline && user && tab && !tab.articleId && !tab.isDraft ? tab.filePath : undefined
  const [candidate, select] = useState<{ path: string; article: number; account: number; role: 'author' | 'co_author' }>()
  const [bound, bind] = useState<CollaborationConfig>()
  const latest = useRef(tab)
  latest.current = tab
  const account = user?.id
  const article = path && candidate?.path === path && account === candidate.account ? candidate.article : null
  const room = useCollaboration(article, user, candidate?.role, true)
  const active = !!article && bound && bound === room.config && room.synced && room.connected
  const attached = useRef(false)
  attached.current = !!active
  useEffect(() => {
    if (!account || !path) { select(undefined); return }
    let generation = 0
    async function check() {
      if (!account || !path) return
      const step = ++generation
      const session = getToken()
      const clear = () => { if (step === generation) select(undefined) }
      if (!session || localStorage.getItem('sync-pause-' + account) === '1' || policyBlocked()) return clear()
      await inspectConditions()
      if (policyBlocked()) return clear()
      try {
        const row = await syncStore.byPath(account, path)
        if (!row?.article || row.role === 'editor' || row.proposal || row.rootId || row.mode !== 'auto' || row.paused || row.pending || row.imageChanges ||
            Object.keys(row.images ?? {}).length || row.base === undefined) return clear()
        if (attached.current) return
        const current = latest.current
        if (!current || current.isModified || markdownText(current.content) !== row.base ||
            await syncStore.buffer(row.id)) return clear()
        const remote = await api.get<{ content: string; role?: string }>('/file-sync/articles/' + row.article)
        if (generation !== step || getToken() !== session || latest.current !== current) return
        if (remote.content !== row.base || (remote.role ?? 'author') !== (row.role ?? 'author')) return clear()
        select({ path, account, article: row.article, role: row.role ?? 'author' })
      } catch { clear() }
    }
    const refresh = () => { void check() }
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('file-sync-changed', refresh)
    window.addEventListener('online', refresh)
    return () => {
      generation++
      window.clearInterval(timer)
      window.removeEventListener('file-sync-changed', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [path, account])
  useEffect(() => {
    if (!room.config || !room.synced || !room.connected) {
      if (room.config && room.status === 'disconnected') select(undefined)
      bind(undefined)
      return
    }
    if (bound === room.config) return
    window.dispatchEvent(new Event('editor-flush-sync'))
    const current = latest.current
    const fragment = room.config.yXmlFragment
    if (current && !current.isModified && fragment.length &&
        yFragmentToMarkdown(fragment) === markdownText(current.content)) bind(room.config)
    else select(undefined)
  }, [room.config, room.synced, room.connected, room.status, bound])
  useEffect(() => {
    if (!active || !bound || !path) return
    const fragment = bound.yXmlFragment
    const changed = () => {
      if (!fragment.length || latest.current?.filePath !== path) return
      window.dispatchEvent(new CustomEvent('file-live-content', {
        detail: { path, content: yFragmentToMarkdown(fragment) },
      }))
    }
    fragment.observeDeep(changed)
    return () => fragment.unobserveDeep(changed)
  }, [active, bound, path])
  return active ? { ...room, role: candidate?.role ?? 'author' } : null
}
