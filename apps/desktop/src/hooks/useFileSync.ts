import { useEffect, useRef, useState } from 'react'
import { isOffline } from '../utils/offlineMode'
import { beginTransfer, inspectConditions, policyBlocked } from '../utils/syncPolicy'
import { api, articlesApi, getToken } from '../api'
import { config } from '../config'
import { applyProject, articlePath, guardFile, previewProject } from '../utils/projectExchange'
import { processSyncQueue, unchangedSinceSync } from '../utils/syncQueue'
import { movedPath } from '../utils/movedPath'
import { cloudFolder, folderOf, selectedPath } from '../utils/projectConnection'
import { recordEvent } from '../utils/syncReport'
import { cacheImages, cacheMode } from '../utils/syncCache'
import { sendMarkdown } from '../utils/syncTransfer'
import { imageData, inspectImage, localImages, projectImages } from '../utils/syncImages'
import { useEditor } from '../context/EditorContext'
import { exchange, markdownText, type CloudFile, type Link, type Review, type Receipt } from '../utils/fileExchange'
import { notifySyncChange, syncStore, type BufferCopy } from '../utils/syncStore'

type Status = 'paused' | 'busy' | 'waiting' | 'modified' | 'reviewNeeded' | 'synced' | 'failed' | 'unavailable' | 'offline'
export const cloudFile = (id: number) => api.get<CloudFile>('/file-sync/articles/' + id)

export function useFileSync(account: number, authenticated: boolean) {
  const verified = useRef(authenticated)
  verified.current = authenticated
  const { state, dispatch, t, confirmDelete } = useEditor()
  const [restoredAccount, setRestoredAccount] = useState<number>()
  const [links, setLinks] = useState<Link[]>([])
  const [statuses, setStatuses] = useState<Record<string, Status>>({})
  const [reviews, setReviews] = useState<Record<string, Review>>({})
  const [backups, setBackups] = useState<Record<string, BufferCopy>>({})
  const [error, setError] = useState('')
  const pauseKey = 'sync-pause-' + account
  const [paused, setPaused] = useState(() => localStorage.getItem(pauseKey) === '1')
  const current = useRef({ links, paused, tabs: state.tabs, backups, active: state.activeTabId })
  current.current = { ...current.current, paused, tabs: state.tabs, backups, active: state.activeTabId }
  const busy = useRef(new Set<string>())
  const lastActivity = useRef(0)
  const alive = useRef(false)
  const savedBuffers = useRef(new Map<string, string>())
  const savedDisks = useRef(new Map<string, string>())
  const update = (rows: Link[]) => {
    current.current.links = rows
    setLinks(rows)
  }
  const status = (id: string, value: Status) => {
    recordEvent(account, value)
    setStatuses(old => ({ ...old, [id]: value }))
  }
  const put = async (link: Link) => {
    if (link.account !== account) throw Error('Account changed')
    const newGrant = !current.current.links.some(item => item.id === link.id)
    if (newGrant) await window.api.syncGrant?.(link.id, link.path, true)
    try { await syncStore.put(link) } catch (error) {
      if (newGrant) await window.api.syncGrant?.(link.id, null, false)
      throw error
    }
    const rows = current.current.links
    update(rows.some(item => item.id === link.id)
      ? rows.map(item => item.id === link.id ? link : item) : [...rows, link])
  }
  const trashLocal = async (link: Link, propagate: boolean) => {
    const disk = await window.api.readFile(link.path, { silent: true })
    const tab = current.current.tabs.find(item => item.filePath === link.path)
    if (!alive.current || link.pending || tab?.isModified || current.current.backups[link.id] ||
        (propagate && markdownText(disk) !== link.base)) return false
    await window.api.trashSyncCopy(link.path, disk)
    if (tab) dispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })
    await syncStore.remove(link.id)
    update(current.current.links.filter(item => item.id !== link.id))
    return true
  }
  const trash = async (link: Link, scope: 'device' | 'cloud' | 'everywhere') => {
    if (link.pending || busy.current.has(link.id) || (!link.article && scope !== 'device')) return
    if (!await confirmDelete(scope === 'device' ? link.path : link.title, t(`fileSync.${scope}Confirm`))) return
    if (!alive.current || busy.current.has(link.id) || !current.current.links.includes(link)) return
    window.dispatchEvent(new Event('editor-flush-sync'))
    if (scope !== 'device') {
      await api.delete('/articles/' + link.article + (scope === 'everywhere' ? '?everywhere=true' : ''))
      status(link.id, 'unavailable')
      for (const tab of current.current.tabs) {
        if (tab.articleId === link.article && !tab.isModified) dispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })
      }
    }
    if (scope !== 'cloud' && !await trashLocal(link, scope === 'everywhere')) setError(t('fileSync.protected'))
  }
  const remove = async (link: Link, confirmed = false) => {
    if (busy.current.has(link.id) || link.pending || current.current.backups[link.id]) {
      setError(t('fileSync.pending'))
      return
    }
    if (!confirmed && !window.confirm(t('fileSync.confirm'))) return
    await syncStore.remove(link.id)
    update(current.current.links.filter(item => item.id !== link.id))
  }
  useEffect(() => {
    alive.current = true
    let cancelled = false
    void (async () => {
      const [rows, roots] = await Promise.all([syncStore.list(account), syncStore.projects(account)])
      for (const root of roots) {
        if (cancelled) return
        try { await window.api.syncGrant?.(root.id, root.root, false, true) }
        catch { setError(t('fileSync.unavailable')) }
      }
      const copies: Record<string, BufferCopy> = {}
      const deferred: Record<string, Review> = {}
      await processSyncQueue(rows, async row => {
        if (cancelled) return
        const [saved, copy] = await Promise.all([
          syncStore.review(row.id),
          syncStore.buffer(row.id),
          window.api.syncGrant?.(row.id, row.path, false).catch(() => status(row.id, 'unavailable')),
        ])
        if (saved) deferred[row.id] = saved.review
        if (copy) copies[row.id] = copy
      })
      if (cancelled) return
      setBackups(copies)
      setReviews(deferred)
      for (const id of Object.keys(deferred)) status(id, 'reviewNeeded')
      update(rows)
      setRestoredAccount(account)
    })().catch(() => setError(t('fileSync.storage')))
    return () => { alive.current = false; cancelled = true }
  }, [account])

  // This is a recovery buffer, never a disk save or permission to upload.
  useEffect(() => {
    const changed: string[] = []
    for (const link of links) {
      const tab = state.tabs.find(tab => tab.filePath === link.path)
      if (!tab || backups[link.id] || tab.diskContent === undefined) continue
      const disk = savedDisks.current.get(link.id)
      savedDisks.current.set(link.id, tab.diskContent)
      if (disk !== undefined && disk !== tab.diskContent && !tab.isModified) {
        if (link.mode === 'auto') changed.push(link.id)
        else status(link.id, 'waiting')
      }
      const previous = savedBuffers.current.get(link.id)
      const value = tab.isModified ? tab.content : undefined
      if (previous === value) continue
      if (value === undefined) savedBuffers.current.delete(link.id)
      else savedBuffers.current.set(link.id, value)
      void syncStore.checkpoint(link.id, value === undefined ? undefined : { content: value, disk: tab.diskContent })
        .catch(() => {
          savedBuffers.current.delete(link.id)
          setError(t('fileSync.storage'))
        })
    }
    for (const id of changed) void run(id)
  }, [links, state.tabs, backups])

  const relocate = async (link: Link, path: string) => {
    if (busy.current.has(link.id) || link.pending) { setError(t('fileSync.pending')); return }
    let next = { ...link, path }
    if (link.rootId && link.placement) {
      const root = await syncStore.project(link.rootId)
      if (!root) return
      const relative = path.slice(root.root.length + 1).replace(/\\/g, '/')
      if (path !== window.api.joinPath(root.root, ...relative.split('/')) || !selectedPath(root, relative)) {
        if (!window.confirm(t('projectSync.leave'))) {
          await remove(link, true)
          return
        }
        next = { ...next, rootId: undefined, placement: undefined, relative: undefined, moveFrom: undefined }
      } else {
        const folder = cloudFolder(root, folderOf(relative))
        next = { ...next, relative, placement: { ...link.placement, folder, document_name: relative.split('/').pop() },
          moveFrom: link.article ? link.moveFrom ?? link.placement.folder : link.moveFrom }
      }
    }
    await window.api.syncGrant?.(link.id, path, true)
    await put(next)
    status(link.id, 'waiting')
  }
  useEffect(() => {
    const changed = (event: Event) => {
      const { from, to } = (event as CustomEvent<{ from: string; to: string }>).detail
      for (const link of current.current.links) {
        const path = movedPath(link.path, from, to)
        if (path !== link.path) void relocate(link, path).catch(() => setError(t('fileSync.failed')))
      }
    }
    window.addEventListener('sync-path-moved', changed)
    return () => window.removeEventListener('sync-path-moved', changed)
  }, [account])

  const run = async (id: string, explicit = false, decision?: { review: Review; text: string }, permittedOnce = false) => {
    const stored = current.current.links.find(row => row.id === id)
    if (!stored || busy.current.has(id) || (!explicit && stored.mode === 'manual')) return
    let link: Link = stored
    let override = explicit && permittedOnce
    const tab = () => current.current.tabs.find(item => item.filePath === link.path)
    const token = getToken()
    const allowed = () => verified.current && !!token && alive.current && getToken() === token && navigator.onLine && !isOffline() &&
      !current.current.paused && !current.current.backups[id] && !tab()?.isModified && (override || !policyBlocked())
    if (link.paused || current.current.paused) return status(id, 'paused')
    if (explicit || !scanning.current) await inspectConditions()
    if (!override && policyBlocked() && !isOffline() && navigator.onLine) {
      if (!explicit || !window.confirm(t('fileSync.override'))) return status(id, 'paused')
      override = true
    }
    if (busy.current.has(id)) return
    if (!allowed()) return status(id, tab()?.isModified ? 'modified' : 'offline')
    busy.current.add(id)
    const done = beginTransfer()
    status(id, 'busy')
    try {
      await guardFile(link, override)
      let fresh: CloudFile | undefined
      if (link.article) {
        // A lost move acknowledgement may mean the server is already at the
        // new path. The move endpoint validates both possible placements.
        const placement = link.moveFrom !== undefined ? undefined : link.placement
        fresh = await api.get<CloudFile>(articlePath(link.article, placement))
        if (!allowed()) return status(id, 'paused')
        const role = fresh.role ?? 'author'
        if ((link.role ?? 'author') !== role) {
          link = { ...link, role, pending: undefined }
          await put(link)
          const previous = await syncStore.review(id)
          if (previous) {
            const review = { ...previous.review, remote: { ...previous.review.remote, role } }
            await syncStore.remember(id, { ...previous, review })
            setReviews(old => ({ ...old, [id]: review }))
          }
          decision = undefined
        }
        if (link.proposal) {
          const outcome = await api.get<{ status: string }>('/file-sync/articles/' + link.article + '/proposals/' + link.proposal)
          if (outcome.status === 'pending') return status(id, 'waiting')
          link = { ...link, proposal: undefined, base: outcome.status === 'accepted' ? link.base : undefined }
          await put(link)
        }
      }
      if (link.article && link.placement && link.moveFrom !== undefined && allowed()) {
        await api.post('/file-sync/articles/' + link.article + '/move', {
          ...link.placement, previous: link.moveFrom, role: link.role,
        })
        link = { ...link, moveFrom: undefined }
        await put(link)
      }
      const saved = await syncStore.review(id)
      if (saved && !decision) {
        status(id, 'reviewNeeded')
        return { state: 'review' as const, link, review: saved.review }
      }
      if (!link.pending) {
        const disk = await window.api.readFile(link.path, { silent: true })
        const changed: string[] = []
        let bytes = 0
        const approved = new Map<string, string>()
        for (const src of localImages(disk)) {
          await guardFile(link, override, src)
          const { digest, size } = await inspectImage(link.path, src)
          if (link.images?.[src]?.digest !== digest) {
            changed.push(src)
            approved.set(src, digest)
            bytes += size
          }
        }
        if (changed.length) {
          if (!explicit || !window.confirm(t('fileSync.uploadImages') + ' (' + changed.length + ' · ' +
            (bytes / 1024).toFixed(1) + ' KiB)\n\n' + changed.join('\n'))) {
            status(id, 'waiting')
            setError(t('fileSync.imageApproval'))
            return
          }
          if (!allowed() || disk !== await window.api.readFile(link.path, { silent: true })) return status(id, 'waiting')
          if (!link.article) {
            const draft = await api.post<Receipt>('/file-sync/articles', {
              operation_id: link.id, title: link.title, content: '', placement: link.placement,
            })
            link = { ...link, article: draft.article_id, base: '' }
            await put(link)
          }
          for (const src of changed) {
            const { blob, digest } = await imageData(link.path, src)
            if (!allowed() || digest !== approved.get(src)) return status(id, 'waiting')
            await guardFile(link, override, src)
            const upload = await articlesApi.uploadImage(link.article!, new File([blob],
              'image.' + blob.type.split('/')[1], { type: blob.type }), link)
            const url = new URL(upload.url, config.siteUrl).href
            link = { ...link, imageChanges: true, images: { ...link.images,
              [src]: { url, digest, previous: link.images?.[src]?.url } } }
            await put(link)
          }
        }
      }
      const result = await exchange(link, {
        allowed, save: put, fetch: async article => {
          await guardFile(link, override)
          const remote = fresh ?? await cloudFile(article)
          return { ...remote, content: projectImages(remote.content, link.images, true) }
        },
        read: () => window.api.readFile(link.path, { silent: true }),
        write: async (content, expected) => {
          const previous = tab()
          await guardFile(link, override)
          if (!allowed()) return false
          const ok = await window.api.writeFile(link.path, content, expected)
          if (previous && ok && alive.current) dispatch({ type: 'RELOAD_LOCAL_TAB', payload: { previous, content } })
          return ok
        },
        send: async (row, op) => {
          await guardFile(row, override)
          return sendMarkdown(api, async () => {
            if (!override) await inspectConditions()
            await guardFile(row, override)
            return allowed()
          }, op.id, projectImages(op.target, row.images),
            { placement: row.placement, ...(row.article ? { article: row.article, expected: op.expected, role: row.role } : { title: row.title }) })
        },
      }, explicit, decision)
      if (result.state === 'review') {
        await syncStore.remember(id, { review: result.review, text: decision?.text ?? result.review.proposed, previous: saved?.previous })
      } else if (result.state === 'synced') await syncStore.remember(id)
      setReviews(old => {
        const next = { ...old }
        if (result.state === 'review') next[id] = result.review
        else delete next[id]
        return next
      })
      status(id, result.state === 'review' ? 'reviewNeeded' : result.state === 'retry' || result.link.proposal ? 'waiting' : result.state)
      if (result.state === 'synced' && allowed()) {
        if (Date.now() - lastActivity.current > 60000) {
          lastActivity.current = Date.now()
          void api.post('/file-sync/activity?connections=' + current.current.links.length).catch(() => {})
        }
        if (cacheMode() === 'full') void cacheImages(result.link, explicit).catch(() => setError(t('fileSync.imageError')))
      }
      return result
    } catch (e) {
      const code = (e as { status?: number }).status
      if (code === 410 && allowed()) {
        status(id, 'unavailable')
        try {
          if (!await trashLocal(link, true)) setError(t('fileSync.protected'))
        } catch { setError(t('fileSync.failed')) }
        return
      }
      if (code === 403 || code === 404) await put({ ...(current.current.links.find(row => row.id === id) ?? link), paused: true })
      status(id, code === 403 || code === 404 ? 'unavailable' : 'failed')
    } finally { busy.current.delete(id); done() }
  }
  const scanning = useRef(false)
  const runAll = async (background = false) => {
    if (restoredAccount !== account || !alive.current || scanning.current || isOffline() || !verified.current || current.current.paused || !navigator.onLine) return
    scanning.current = true
    const done = beginTransfer()
    try {
      await inspectConditions()
      if (policyBlocked()) return
      const skipped = new Set<string>()
      const stamps = new Map<string, string>()
      if (import.meta.env.VITE_PROJECT_SYNC === 'true') for (const project of await syncStore.projects(account)) {
        if (!alive.current || current.current.paused) return
        if (project.paused || (project.mode === 'manual' && !Object.values(project.modes ?? {}).includes('auto') &&
            !current.current.links.some(link => link.rootId === project.id && link.mode === 'auto' && !link.paused))) {
          skipped.add(project.id)
          continue
        }
        try {
          const plan = await previewProject(project, false, current.current.links)
          for (const [id, stamp] of plan.stamps) stamps.set(id, stamp)
          if (plan.mass || plan.rows.some(row => row.direction === 'missing' || row.direction === 'ambiguous')) {
            skipped.add(project.id)
            setError(t(plan.mass ? 'projectSync.mass' : 'projectSync.review'))
            if (plan.mass) await syncStore.putProject({ ...project, paused: true })
            continue
          }
          if (project.includeNew) await applyProject(project, plan.rows, { put, run }, false)
        } catch {
          skipped.add(project.id)
          setError(t('projectSync.review'))
        }
      }
      const priority = new Map(current.current.tabs.map(tab => [tab.filePath, tab.id === current.current.active ? 2 : 1]))
      const ordered = [...current.current.links].sort((a, b) => (priority.get(b.path) ?? 0) - (priority.get(a.path) ?? 0))
      const pending: Link[] = []
      const unchanged: string[] = []
      for (const link of ordered) {
        if (link.rootId && (import.meta.env.VITE_PROJECT_SYNC !== 'true' || skipped.has(link.rootId))) continue
        if (link.paused || link.mode !== 'auto') continue
        if (background && !priority.has(link.path) && !current.current.backups[link.id] &&
            unchangedSinceSync(link, stamps.get(link.id))) unchanged.push(link.id)
        else pending.push(link)
      }
      // A fresh project scan can confirm a saved stamp before any badge exists.
      // Keep errors and deferred reviews, and don't record a fictitious transfer.
      if (unchanged.length) setStatuses(old => {
        const missing = unchanged.filter(id => !old[id])
        if (!missing.length) return old
        const next = { ...old }
        for (const id of missing) next[id] = 'synced'
        return next
      })
      await processSyncQueue(pending, async link => {
        if (!alive.current || !verified.current || current.current.paused || policyBlocked() ||
            isOffline() || !navigator.onLine) return
        const stamp = stamps.get(link.id)
        const result = await run(link.id)
        if (stamp && result?.state === 'synced' && current.current.links.find(row => row.id === link.id) === result.link)
          await put({ ...result.link, scanStamp: stamp, synced: Date.now() })
      }, background ? 4 : 1)
    } finally { scanning.current = false; done() }
  }
  useEffect(() => {
    // Account verification and recovery data can arrive in either order.
    if (!authenticated || restoredAccount !== account) return
    const scheduled = () => {
      const until = Number(localStorage.getItem(pauseKey + '-until'))
      if (until && until <= Date.now()) {
        localStorage.removeItem(pauseKey + '-until')
        localStorage.removeItem(pauseKey)
        current.current.paused = false
        setPaused(false)
        notifySyncChange()
      }
      void runAll(true).catch(() => setError(t('fileSync.failed')))
    }
    scheduled()
    const timer = window.setInterval(scheduled, 30000)
    window.addEventListener('online', scheduled)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', scheduled)
    }
  }, [account, authenticated, restoredAccount])
  const recover = async (link: Link) => {
    const copy = backups[link.id]
    if (!copy || !await window.api.saveFileAs(copy.content, link.title + '-copy.md', true)) return
    await syncStore.checkpoint(link.id)
    setBackups(old => { const next = { ...old }; delete next[link.id]; return next })
  }
  const toggle = () => {
    localStorage.removeItem(pauseKey + '-until')
    localStorage.setItem(pauseKey, paused ? '0' : '1')
    current.current.paused = !paused
    setPaused(!paused)
    notifySyncChange()
  }
  return { links, paused, toggle, statuses, reviews, backups, recover, error, setError, run, runAll, put, remove, trash, relocate }
}
