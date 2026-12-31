import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { ChevronRight, Folder, FolderKanban, Ellipsis, FolderPlus, FilePlus, Copy, Pencil, Settings2, Trash2 } from 'lucide-react'
import { ProjectWorkspace, ContextPopup, askConfirmation, showNotice, usePointerDrag } from '@type-club/editor'
import { api, getToken, type ArticleListItem } from '../api'
import { config } from '../config'
import { useAuth } from '../context/AuthContext'
import { useEditorPanels, useEditorTranslation } from '../context/EditorContext'
import type { ProjectConnection } from '../utils/projectConnection'
import { syncStore } from '../utils/syncStore'
import { useDesktopSync } from './SyncCenter'
import { DesktopBoard } from './DesktopBoard'

type DocumentRow = ArticleListItem & { folder: string; author_id: number; nickname?: string; sync_role?: string }
type Project = { id: number; name: string; owner: boolean; accepted: boolean; role: string; folders?: string[]; articles?: DocumentRow[]; permissions?: string[] }
type Location = { project: Project; path: string }
type Entry = Location & { kind: 'article' | 'folder' | 'rename' }
const can = (project: Project, permission: string) => project.owner || project.permissions?.includes(permission)
const join = (parent: string, name: string) => parent ? parent + '/' + name : name

function ProjectActions({ project, dismiss }: { project: number; dismiss?: () => void }) {
  const controller = useDesktopSync()
  const t = useEditorTranslation()
  const [roots, setRoots] = useState<ProjectConnection[]>()
  useEffect(() => {
    if (!controller || import.meta.env.VITE_PROJECT_SYNC !== 'true') return
    void syncStore.projects(controller.account).then(items =>
      setRoots(items.filter(item => item.project === project))
    ).catch(() => controller.sync.setError(t('fileSync.storage')))
  }, [project, controller?.account])
  if (!controller || !roots || import.meta.env.VITE_PROJECT_SYNC !== 'true') return null
  const start = (root?: string) => {
    dismiss?.()
    controller.request({ project, root })
  }
  return <>
    {roots.map(({root}) => <button className="tc-soft menu-item enabled" key={root} disabled={controller.blocked || controller.busy}
      onClick={() => start(root)} title={root}>{t('desktop.projectRun')}{roots.length > 1 && ' · ' + root}</button>)}
    {!roots.some(item => !item.remoteBase) && <button className="tc-soft menu-item enabled" disabled={controller.blocked || controller.busy}
      onClick={() => start()}>{t('desktop.projectDownload')}</button>}
  </>
}

export function useOnlineProjects(userId?: number) {
  const { t, state, dispatch, openOnlineArticle, fetchOnlineArticles, reorderPinnedOnlineArticles } = useEditorPanels()
  const { user } = useAuth()
  const [rows, setRows] = useState<Project[]>([])
  const [expanded, expand] = useState<Set<string>>(new Set())
  const current = state.tabs.find(tab => tab.id === state.activeTabId)?.projectId
  const [unread, setUnread] = useState<Record<number, number>>({})
  const readThrough = useRef<Record<number, number>>({})
  const [menu, popup] = useState<Location & { x: number; y: number }>()
  const [entry, edit] = useState<Entry>()
  const [target, highlight] = useState<string>()
  const [dragging, drag] = useState(false)
  const startDrag = usePointerDrag()
  const [name, rename] = useState<string>()
  const [failed, fail] = useState(false)
  const [revision, refresh] = useState(0)
  const [busy, working] = useState(false)
  const reload = () => refresh(n => n + 1)
  useEffect(() => {
    setUnread({})
    readThrough.current = {}
    if (!userId) return
    let active = true
    let loading = false
    const load = async () => {
      if (loading || document.hidden) return
      loading = true
      try {
        const status = await api.get<Record<number, number>>('/projects/chat/unread')
        if (active) setUnread(status)
      } catch {
        // Keep the last known status during a connection interruption.
      } finally {
        loading = false
      }
    }
    void load()
    const timer = window.setInterval(load, 5000)
    document.addEventListener('visibilitychange', load)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [userId])
  const hasUnread = (id: number) => (unread[id] ?? 0) > (readThrough.current[id] ?? 0)
  const markRead = useCallback((messageId: number) => {
    if (!current || !unread[current] || messageId <= (readThrough.current[current] ?? 0)) return
    const session = getToken()
    void api.post('/projects/' + current + '/messages/' + messageId + '/read').then(() => {
      if (getToken() !== session) return
      readThrough.current[current] = Math.max(readThrough.current[current] ?? 0, messageId)
      setUnread(status => status[current] <= messageId ? { ...status, [current]: 0 } : status)
    }).catch(() => {})
  }, [current, unread])
  useEffect(() => { setRows([]); popup(undefined); edit(undefined); rename(undefined); fail(false); expand(new Set()) }, [userId])
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    async function load() {
      const projects = await api.get<Project[]>('/projects?tree=true')
      // Older servers only return the project summaries.
      for (const project of projects) {
        if (cancelled) return
        if ((project.owner || project.accepted) && (!project.articles || (!project.owner && !project.permissions))) {
          const detail = await api.get<Project>('/projects/' + project.id)
          project.folders = detail.folders
          project.articles = detail.articles
          project.permissions = detail.permissions
        }
      }
      if (!cancelled) { setRows(projects); fail(false) }
    }
    void load().catch(() => { if (!cancelled) fail(true) })
    return () => { cancelled = true }
  }, [userId, state.onlineArticles, revision])
  const changed = () => { void fetchOnlineArticles() }
  async function change(action: () => Promise<unknown>) {
    if (busy) return
    working(true)
    try { await action(); reload(); void fetchOnlineArticles() }
    catch { await showNotice(t, t('project.error')) }
    finally { working(false) }
  }
  useEffect(() => {
    if (!menu) return
    const hide = () => popup(undefined)
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') hide() }
    document.addEventListener('click', hide)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('click', hide); document.removeEventListener('keydown', key) }
  }, [menu])
  const options = (id: number, title?: string) => {
    popup(undefined)
    dispatch({ type: 'OPEN_PROJECT', payload: {
      projectId: id, name: title || rows.find(row => row.id === id)?.name || t('desktop.projectOptions'),
    } })
  }
  const create = <button className="sidebar-icon-button" title={t('project.createProject')} aria-label={t('project.createProject')}
    onClick={() => rename('')}><FolderPlus size={14}/></button>
  const locations = new Map<number, Location>()
  for (const project of rows) {
    for (const a of project.articles ?? []) locations.set(a.id, { project, path: a.folder || '' })
  }
  function reveal(id: number, path: string) {
    expand(previous => {
      const next = new Set(previous)
      let key = id + '/'
      next.add(key)
      for (const part of path.split('/').filter(Boolean)) {
        key = key.endsWith('/') ? key + part : key + '/' + part
        next.add(key)
      }
      return next
    })
  }
  function begin({ project, path }: Location, kind: Entry['kind']) {
    popup(undefined)
    reveal(project.id, path)
    edit({ project, path, kind })
  }
  function createBeside(id: number) {
    const location = locations.get(id)
    if (location && can(location.project, 'create_articles')) return () => begin(location, 'article')
  }
  function submit({ project, path, kind }: Entry, value: string) {
    const name = value.trim()
    if (!name || (kind !== 'article' && name.includes('/'))) return
    const base = '/projects/' + project.id
    void change(async () => {
      if (kind === 'article') {
        const draft = await api.post<{ id: number }>(base + '/articles', { title: name, folder: path })
        edit(undefined)
        await openOnlineArticle(draft.id)
      } else {
        const folder = kind === 'rename' ? join(path.substring(0, path.lastIndexOf('/')), name) : join(path, name)
        if (kind === 'rename') await api.post(base + '/folders/change', { path, name })
        else await api.post(base + '/folders', { folder })
        reveal(project.id, folder)
        edit(undefined)
      }
    })
  }
  function pointerDown(event: React.PointerEvent<HTMLDivElement>, article: ArticleListItem, clearSearch: () => void) {
    if (busy || !(event.target as Element).closest('[data-article-open]')) return
    const viewport = event.currentTarget.closest<HTMLElement>('[data-online-tree]')
    if (!viewport) return
    const source = locations.get(article.id)
    const pin = event.currentTarget.closest<HTMLElement>('[data-pin]')?.dataset.pin
    const own = article.my_roles?.includes('author') ?? article.author_nickname === user?.nickname
    const allowed = (p: Project) => source
      ? p.id === source.project.id && can(p, 'manage_articles')
      : own && article.access_state !== 'blocked' && can(p, 'create_articles')
    if (!pin && !rows.some(allowed)) return
    startDrag(event, article.title, {
      viewport, axis: 'y', highlight, onDragging: drag,
      destination(el) {
        if (!viewport.contains(el)) return
        const other = el.closest<HTMLElement>('[data-pin]')?.dataset.pin
        if (pin && other && pin !== other) return 'pin:' + other
        const row = el.closest<HTMLElement>('[data-project-id]')
        const project = rows.find(p => p.id === Number(row?.dataset.projectId))
        const path = row?.dataset.folder
        if (!project || !allowed(project) || path === undefined || source?.path === path) return
        return project.id + '/' + path
      },
      async drop(key) {
        if (key.startsWith('pin:') && pin) {
          const next = [...state.pinnedOnlineArticleIds]
          const [item] = next.splice(Number(pin), 1)
          next.splice(Number(key.slice(4)), 0, item)
          reorderPinnedOnlineArticles(next)
          return
        }
        const project = rows.find(p => key.startsWith(p.id + '/'))
        if (!project) return
        const folder = key.slice(key.indexOf('/') + 1)
        if (!source && !await askConfirmation(t, article.title + ' → ' + join(project.name, folder) + '\n' + t('project.grant'), t('project.add'))) return
        await change(async () => {
          await api.post('/projects/' + project.id + '/articles/' + article.id, { folder })
          reveal(project.id, folder)
          clearSearch()
        })
      },
    })
  }
  useEffect(() => {
    if (!target || target.startsWith('pin:') || expanded.has(target)) return
    const timer = setTimeout(() => expand(prev => new Set(prev).add(target)), 550)
    return () => clearTimeout(timer)
  }, [target, expanded])
  function branch(project: Project, path: string, articles: DocumentRow[], render: (article: ArticleListItem) => ReactNode): ReactNode {
    const key = project.id + '/' + path
    const open = expanded.has(key)
    const label = path.split('/').pop() || project.name
    const prefix = path ? path + '/' : ''
    const paths = (project.folders ?? []).filter(f => state.showEmptyFolders || expanded.has(project.id + '/' + f))
    const folders = new Set([...paths, ...articles.map(a => a.folder)]
      .filter(f => f && f.startsWith(prefix) && f !== path).map(f => f.slice(prefix.length).split('/')[0]))
    return <div key={key}>
      <div className="tc-project-row" data-project-id={project.id} data-folder={path} data-drop={target === key} onContextMenu={event => {
        event.preventDefault()
        event.stopPropagation()
        popup({ project, path, x: event.clientX, y: event.clientY })
      }}>
        <button className="tc-project-label" aria-expanded={open} title={label} onClick={() => {
          const next = new Set(expanded)
          if (open) next.delete(key)
          else next.add(key)
          expand(next)
        }}>
          <ChevronRight size={12} style={{ transform: open ? 'rotate(90deg)' : undefined }}/>
          {path ? <Folder size={14}/> : <FolderKanban size={14}/>}<span className="truncate">{label}</span>
        </button>
        {!path && <button className="sidebar-icon-button tc-project-options"
          title={t('desktop.projectOptions')}
          aria-label={[t('desktop.projectOptions'), label, hasUnread(project.id) && t('project.chatUnread')].filter(Boolean).join(' · ')}
          onClick={() => options(project.id)}><Ellipsis size={14}/>
          {hasUnread(project.id) && <span className="tc-project-unread" aria-hidden="true"/>}
        </button>}
      </div>
      {open && <div style={{ paddingLeft: 12 }}>
        {entry?.project.id === project.id && entry.path === path && <form className="tc-project-create"
          key={entry.kind} onSubmit={event => {
            event.preventDefault()
            submit(entry, new FormData(event.currentTarget).get('name') as string)
          }}>
          <input autoFocus required name="name" disabled={busy} onFocus={e => e.currentTarget.select()}
            onKeyDown={e => { if (e.key === 'Escape') edit(undefined) }}
            maxLength={entry.kind === 'article' ? 500 : 320} pattern={entry.kind === 'article' ? undefined : '[^/]+'}
            defaultValue={entry.kind === 'rename' ? label : ''}
            placeholder={t(entry.kind === 'article' ? 'sidebar.articleTitlePlaceholder' : 'project.newFolder')}/>
          {entry.kind === 'article' && <small>{t('project.grant')}</small>}
          <button disabled={busy}>{t(entry.kind === 'rename' ? 'common.save' : 'project.create')}</button>
          <button disabled={busy} type="button" onClick={() => edit(undefined)}>{t('common.cancel')}</button>
        </form>}
        {[...folders].sort().map(folder => branch(project, prefix + folder, articles, render))}
        {articles.filter(a => (a.folder || '') === path).map(render)}
        {!folders.size && !articles.length && !(entry?.project.id === project.id && entry.path === path) &&
          <small className="text-[var(--text-dim)]">{t('project.empty')}</small>}
      </div>}
    </div>
  }
  const index = new Map(state.onlineArticles.map(a => [a.id, a]))
  function tree(render: (article: ArticleListItem) => ReactNode, visible: (article: ArticleListItem) => boolean, searching: boolean) {
    if (!userId) return null
    return <>
      {name !== undefined && <form className="tc-project-create" onSubmit={event => {
        event.preventDefault()
        if (name.trim()) void change(async () => {
          const result = await api.post<{id: number}>('/projects', { name: name.trim() })
          rename(undefined)
          options(result.id, name.trim())
        })
      }}>
        <input autoFocus maxLength={120} required value={name} placeholder={t('project.createProject')}
          onKeyDown={e => { if (e.key === 'Escape') rename(undefined) }} onChange={e => rename(e.target.value)}/>
        <button disabled={busy || !name.trim()}>{t('project.create')}</button>
        <button type="button" onClick={() => rename(undefined)}>{t('common.cancel')}</button>
      </form>}
      {failed && <button className="p-2 text-xs" onClick={reload}>{t('articles.loadError')} · {t('articles.retry')}</button>}
      {(!searching || dragging) && rows.map(project => !project.owner && !project.accepted ?
        <div className="tc-project-create" key={project.id}>
          <strong>{project.name} · {t('project.pending')}</strong>
          <button disabled={busy} onClick={() => change(() => api.post('/projects/' + project.id + '/accept'))}>{t('project.accept')}</button>
          <button disabled={busy} onClick={() => {
            if (confirm(t('project.decline') + ' · ' + project.name + '?')) void change(() => api.delete('/projects/' + project.id + '/members/' + userId))
          }}>{t('project.decline')}</button>
        </div> : branch(project, '', (project.articles ?? []).map(a => ({
          ...a, author_nickname: a.author_nickname || a.nickname || '', my_roles: a.my_roles?.length ? a.my_roles : [a.author_id === userId ? 'author' : project.role || 'co_author'],
          can_download: a.can_download ?? (a.author_id === userId || !!a.sync_role), ...index.get(a.id)
        })).filter(visible), render))}
      {menu && <ContextPopup className="tc-folder-menu fixed bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs" style={{ top: menu.y, left: menu.x }}>
        <small title={join(menu.project.name, menu.path)}>{menu.path.split('/').pop() || menu.project.name}</small>
        {can(menu.project, 'create_articles') && <button className="menu-item enabled" onClick={() => begin(menu, 'article')}><FilePlus/>{t('sidebar.newArticleHere')}</button>}
        {can(menu.project, 'create_folders') && <button className="menu-item enabled" onClick={() => begin(menu, 'folder')}><FolderPlus/>{t('sidebar.newFolderHere')}</button>}
        {menu.path && <>
          {can(menu.project, 'manage_folders') && <button className="menu-item enabled" onClick={() => begin(menu, 'rename')}><Pencil/>{t('sidebar.rename')}</button>}
          <button className="menu-item enabled" onClick={() => void navigator.clipboard.writeText(menu.path).catch(() => showNotice(t, t('editor.math.copyFailed')))}><Copy/>{t('sidebar.copyPath')}</button>
          {can(menu.project, 'manage_folders') && <button className="menu-item enabled tc-folder-remove" onClick={async () => {
            if (await askConfirmation(t, menu.path + '\n' + t('project.lift'), t('project.deleteFolder'))) {
              await change(() => api.post('/projects/' + menu.project.id + '/folders/change', { path: menu.path }))
            }
          }}><Trash2/>{t('project.deleteFolder')}</button>}
        </>}
        <hr/>
        <button className="menu-item enabled" onClick={() => options(menu.project.id)}><Settings2/>{t('desktop.projectOptions')}</button>
        {!menu.path && <ProjectActions project={menu.project.id} dismiss={() => popup(undefined)}/>}
      </ContextPopup>}
    </>
  }
  const workspaces = userId && state.tabs.map(tab => {
    const project = tab.projectId
    if (!project) return null
    const active = project === current
    return <div key={tab.id} hidden={!active} className="tc-project-tab">
      <ProjectWorkspace desktop Materials={DesktopBoard} initialProject={project} userId={userId} api={api} t={t}
        active={active} revision={revision} showClose={!state.tabBarOpen} onChanged={changed} chatUnread={hasUnread(project)} onChatRead={active ? markRead : undefined}
        siteUrl={config.siteUrl} open={id => void openOnlineArticle(id)}
        close={() => dispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })}
        projectActions={<div className="tc-project-sync-actions"><ProjectActions project={project}/></div>}/>
    </div>
  })
  return { workspaces, ids: locations, tree, create, createBeside, pointerDown, target, startCreating: () => rename(''), hasProjects: !!rows.length, reload }
}
