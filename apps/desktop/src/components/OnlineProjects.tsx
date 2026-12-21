import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Folder, FolderKanban, Ellipsis, FolderPlus } from 'lucide-react'
import { ProjectWorkspace, ContextPopup } from '@type-club/editor'
import { api, getToken, type ArticleListItem } from '../api'
import { config } from '../config'
import { useEditor } from '../context/EditorContext'
import type { ProjectConnection } from '../utils/projectConnection'
import { syncStore } from '../utils/syncStore'
import { useDesktopSync } from './SyncCenter'

type DocumentRow = ArticleListItem & { folder: string; author_id: number; nickname?: string; sync_role?: string }
type Project = { id: number; name: string; owner: boolean; accepted: boolean; role: string; folders?: string[]; articles?: DocumentRow[] }

function ProjectActions({ project, dismiss }: { project: number; dismiss: () => void }) {
  const controller = useDesktopSync()
  const { t } = useEditor()
  const [roots, setRoots] = useState<ProjectConnection[]>()
  useEffect(() => {
    if (!controller || import.meta.env.VITE_PROJECT_SYNC !== 'true') return
    void syncStore.projects(controller.account).then(items =>
      setRoots(items.filter(item => item.project === project))
    ).catch(() => controller.sync.setError(t('fileSync.storage')))
  }, [project, controller?.account])
  if (!controller || !roots || import.meta.env.VITE_PROJECT_SYNC !== 'true') return null
  const start = (root?: string) => {
    dismiss()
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
  const { t, state, openOnlineArticle, fetchOnlineArticles } = useEditor()
  const [rows, setRows] = useState<Project[]>([])
  const [expanded, expand] = useState<Set<string>>(new Set())
  const [resume, remember] = useState<{id: number; folder: string; query: string; scroll: number}>()
  const [current, show] = useState<number>()
  const [unread, setUnread] = useState<Record<number, number>>({})
  const readThrough = useRef<Record<number, number>>({})
  const [menu, popup] = useState<{ project: Project; x: number; y: number }>()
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
  useEffect(() => { setRows([]); remember(undefined); show(undefined); popup(undefined); rename(undefined); fail(false) }, [userId])
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    async function load() {
      const projects = await api.get<Project[]>('/projects?tree=true')
      // Older servers only return the project summaries.
      for (const project of projects) {
        if (cancelled) return
        if ((project.owner || project.accepted) && !project.articles) {
          const detail = await api.get<Project>('/projects/' + project.id)
          project.folders = detail.folders
          project.articles = detail.articles
        }
      }
      if (!cancelled) { setRows(projects); fail(false) }
    }
    void load().catch(() => { if (!cancelled) fail(true) })
    return () => { cancelled = true }
  }, [userId, state.onlineArticles, revision])
  const close = () => { show(undefined); reload(); void fetchOnlineArticles() }
  async function change(action: () => Promise<unknown>) {
    if (busy) return
    working(true)
    try { await action(); reload(); void fetchOnlineArticles() }
    catch { fail(true) }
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
  const options = (id: number) => { popup(undefined); show(id) }
  const create = <button className="sidebar-icon-button" title={t('project.createProject')} aria-label={t('project.createProject')}
    onClick={() => rename('')}><FolderPlus size={14}/></button>
  const ids = new Set(rows.flatMap(p => p.articles?.map(a => a.id) ?? []))
  function branch(project: Project, path: string, articles: DocumentRow[], render: (article: ArticleListItem) => ReactNode): ReactNode {
    const key = project.id + '/' + path
    const open = expanded.has(key)
    const label = path.split('/').pop() || project.name
    const prefix = path ? path + '/' : ''
    const folders = new Set([...(state.showEmptyFolders ? project.folders ?? [] : []), ...articles.map(a => a.folder)]
      .filter(f => f && f.startsWith(prefix) && f !== path).map(f => f.slice(prefix.length).split('/')[0]))
    return <div key={key}>
      <div className="tc-project-row" onContextMenu={event => {
        event.preventDefault()
        event.stopPropagation()
        popup({ project, x: event.clientX, y: event.clientY })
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
        {[...folders].sort().map(folder => branch(project, prefix + folder, articles, render))}
        {articles.filter(a => (a.folder || '') === path).map(render)}
        {!folders.size && !articles.length && <small className="text-[var(--text-dim)]">{t('project.empty')}</small>}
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
          options(result.id)
        })
      }}>
        <input autoFocus maxLength={120} required value={name} placeholder={t('project.createProject')}
          onKeyDown={e => { if (e.key === 'Escape') rename(undefined) }} onChange={e => rename(e.target.value)}/>
        <button disabled={busy || !name.trim()}>{t('project.create')}</button>
        <button type="button" onClick={() => rename(undefined)}>{t('common.cancel')}</button>
      </form>}
      {failed && <button className="p-2 text-xs" onClick={reload}>{t('articles.loadError')} · {t('articles.retry')}</button>}
      {!searching && rows.map(project => !project.owner && !project.accepted ?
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
      {current && createPortal(<ProjectWorkspace key={current} desktop initialProject={current} userId={userId} api={api} t={t}
        chatUnread={hasUnread(current)} onChatRead={markRead}
        siteUrl={config.siteUrl} open={id => void openOnlineArticle(id)} close={close} resume={resume?.id === current ? resume : undefined} remember={remember}
        projectActions={<div className="tc-project-sync-actions"><ProjectActions project={current} dismiss={close}/></div>}/>, document.body)}
      {menu && <ContextPopup className="fixed bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-1 flex flex-col text-xs" style={{ top: menu.y, left: menu.x }}>
        <button className="menu-item enabled" onClick={() => options(menu.project.id)}>{t('desktop.projectOptions')}</button>
        <ProjectActions project={menu.project.id} dismiss={() => popup(undefined)}/>
      </ContextPopup>}
    </>
  }
  return { ids, tree, create, startCreating: () => rename(''), hasProjects: !!rows.length, reload }
}
