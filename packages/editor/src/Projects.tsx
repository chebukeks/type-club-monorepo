import { askConfirmation } from './actionDialog'
import { useState, useLayoutEffect, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { TranslationKey } from './i18n'
import {
  Ellipsis, ArrowLeft, ChevronRight, FolderPlus, Settings2, Pencil, Copy, FilePlus, Files, FileText, Folder, FolderInput, Folders, Globe, Trash2,
  Link2, Lock, MessageCircle, Plus, RefreshCw, Reply as ReplyIcon, Search, Send, Upload, User, UserPlus, Users, X,
} from 'lucide-react'
import { PublicationReview } from './PublicationReview'
import type { Edition, PublicationInfo } from './editor/readerMarkdown'
import { ReplyPreview, type Reply } from './ReplyPreview'
import { handleSendKey } from './sendKey'
import { isProjectDocument } from './documentPaths'
import './projects.css'

type T = (key: TranslationKey) => string
type Api = {
  get<T>(path: string): Promise<T>
  post<T>(path: string, data?: unknown): Promise<T>
  patch<T>(path: string, data?: unknown): Promise<T>
  delete<T>(path: string): Promise<T>
}
type Props = { api: Api; t: T }
type Role = 'editor' | 'co_author'
type Project = { id: number; name: string; nickname: string; owner: boolean; accepted: boolean; role: Role }
export type BoardStage = 'idea' | 'writing' | 'review' | 'ready'
type Article = { id: number; author_id: number; title: string; slug: string; nickname: string; folder: string; access_state: string
  my_role?: Role | 'author'; updated_at?: string; cover_url?: string; board_stage?: BoardStage }
const permissions = ['create_articles', 'create_folders', 'manage_articles', 'manage_folders', 'invite', 'manage_members', 'board_read', 'board_move'] as const
type Permission = typeof permissions[number]
type Member = { user_id: number; nickname: string; role: Role; accepted: boolean; permissions: Permission[] }
type Detail = {
  name: string; listed: boolean; include_links: boolean; articles: Article[]; members: Member[]
  folders: string[]; permissions: Permission[]; links: Partial<Record<Role, string>>
}
type Message = { reply_to?: Reply; id: number; nickname: string; body: string; sent_at: string }

function ancestors(path: string) {
  const parts = path.split('/').filter(Boolean)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

export type ProjectMaterialsProps = {
  initialQuery?: string; articles: Article[]; t: T; open?: (id: number, query: string, suggest?: boolean) => void; move?: (a: Article) => void; remove?: (a: Article) => void
  paths?: string[]; createFolder?: () => void; editFolder?: (path: string) => void; edit?: (a: Article) => void
  folder?: string; navigate?: (path: string) => void; add?: () => void
  board?: boolean; moveCard?: (a: Article, stage: BoardStage) => void
}

function Tree({ initialQuery = '', articles, t, open, move, remove, folder = '', navigate, add, paths, createFolder, editFolder, edit }: ProjectMaterialsProps) {
  const [query, search] = useState(initialQuery)
  const [expandedRow, expandRow] = useState<number>()
  const [local, setLocal] = useState('')
  const current = navigate ? folder : local
  const visit = navigate ?? setLocal
  const filter = query.trim().toLowerCase()
  const folders = new Map<string, number>()
  const prefix = current ? current + '/' : ''
  if (!filter) for (const path of paths ?? []) {
    if (path !== current && path.startsWith(prefix)) folders.set(path.slice(prefix.length).split('/')[0], 0)
  }
  const files = articles.filter(a => {
    if (filter) return (a.folder + ' ' + a.title).toLowerCase().includes(filter)
    if (a.folder === current) return true
    if (a.folder.startsWith(prefix)) {
      const child = a.folder.slice(prefix.length).split('/')[0]
      folders.set(child, (folders.get(child) ?? 0) + 1)
    }
    return false
  })
  return <>
    <div className="tc-line">
      <label className="tc-search"><Search/><input type="search" value={query} aria-label={t('project.search')} placeholder={t('project.find')} onChange={event => search(event.target.value)} /></label>
      {createFolder && <button className="tc-soft" title={t('project.newFolder')} aria-label={t('project.newFolder')} onClick={createFolder}><FolderPlus/></button>}
      {add && <button className="tc-primary" onClick={add}><Plus/>{t('project.add')}</button>}
    </div>
    <div className="tc-path">
      {filter ? <span>{t('project.results')} · {files.length}</span> : <>
        <button onClick={() => visit('')}>{t('project.all')}</button>
        {ancestors(current).map(path => <button key={path} onClick={() => visit(path)}><ChevronRight/>{path.split('/').pop()}</button>)}
      </>}
    </div>
    {Array.from(folders, ([name, count]) => <div className="tc-row" key={name}>
      <button className="tc-title" onClick={() => visit(prefix + name)}>
        <Folder className="tc-folder"/><strong>{name}</strong><small>{count}</small><ChevronRight/>
      </button>
      {editFolder && <button title={t('project.folderSettings')} aria-label={t('project.folderSettings') + ' · ' + name} onClick={() => editFolder(prefix + name)}><Pencil/></button>}
    </div>)}
    {files.map(a => {
      const label = <><FileText/><span>{a.title}{filter && a.folder && <small>{a.folder}</small>}</span></>
      const status = a.access_state === 'public' ? 'publish.public' : a.access_state === 'link' ? 'publish.link' : 'publish.private'
      return <div className="tc-row tc-document" key={a.id}>
        {open ? <button className="tc-title" onClick={() => open(a.id, query)}>{label}</button>
          : <a className="tc-title" href={'/' + encodeURIComponent(a.nickname) + '/' + encodeURIComponent(a.slug)}>{label}</a>}
        {open && <small className="tc-status" title={t(status)}>
          {a.access_state === 'public' ? <Globe/> : a.access_state === 'link' ? <Link2/> : <Lock/>}<span>{t(status)}</span>
        </small>}
        {(edit || move || remove) && <button className="tc-row-toggle" aria-expanded={expandedRow === a.id}
          aria-label={t('project.actions') + ' · ' + a.title} onClick={() => expandRow(expandedRow === a.id ? undefined : a.id)}><Ellipsis/></button>}
        {expandedRow === a.id && <div className="tc-actions tc-row-actions">
        {edit && <button title={t('project.articleSettings')} aria-label={t('project.articleSettings') + ' · ' + a.title} onClick={() => edit(a)}><Settings2/>{t('project.articleSettings')}</button>}
        {move && <button title={t('project.move')} aria-label={t('project.move') + ' · ' + a.title} onClick={() => move(a)}><FolderInput/>{t('project.move')}</button>}
        {remove && <button title={t('project.detach')} aria-label={t('project.detach') + ' · ' + a.title} onClick={() => remove(a)}><X/>{t('project.detach')}</button>}
        </div>}
      </div>
    })}
    {!files.length && !folders.size && <p className="tc-empty">{t(filter ? 'project.noMatches' : 'project.empty')}</p>}
  </>
}

export function PublicProject({ api, t, id }: Props & { id: number }) {
  const [data, set] = useState<Pick<Detail, 'name' | 'articles'>>()
  const [error, fail] = useState(false)
  useEffect(() => {
    let current = true
    set(undefined); fail(false)
    api.get<Detail>('/projects/' + id + '/public').then(d => { if (current) set(d) }).catch(() => { if (current) fail(true) })
    return () => { current = false }
  }, [api, id])
  return <section className="tc-project tc-public">{data ? <>
    <h2>{data.name}</h2><Tree key={id} articles={data.articles} t={t} />
  </> : t(error ? 'project.error' : 'common.loading')}</section>
}

function Chat({ api, t, path, focus, onRead }: Props & { path: string; focus?: number; onRead?: (id: number) => void }) {
  const [reply, setReply] = useState<Reply>()
  const input = useRef<HTMLTextAreaElement>(null)
  const [messages, set] = useState<Message[]>([])
  const [before, page] = useState<number | undefined>(focus ? focus + 1 : undefined)
  const [text, change] = useState('')
  const [error, fail] = useState(false)
  const [version, refresh] = useState(0)
  useEffect(() => {
    let current = true
    const load = () => api.get<Message[]>(path + '/messages' + (before ? '?before=' + before : ''))
      .then(rows => { if (current) { set(rows); fail(false) } }).catch(() => { if (current) fail(true) })
    void load()
    const timer = window.setInterval(() => { if (!before && !document.hidden) void load() }, 5000)
    return () => { current = false; clearInterval(timer) }
  }, [api, path, before, version])
  const log = useRef<HTMLDivElement>(null)
  const [sending, send] = useState(false)
  const [sendError, setSendError] = useState(false)
  const latest = messages[0]?.id
  useEffect(() => {
    if (latest && !before && !document.hidden) onRead?.(latest)
  }, [messages, latest, before, onRead])
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [latest])
  return <div className="tc-chat">
    <div ref={log} className="tc-log">
      {messages.length === 50 && <button onClick={() => page(messages[49].id)}>{t('project.older')}</button>}
      {!messages.length && !error && <p className="tc-empty">{t('project.firstMessage')}</p>}
      {messages.slice().reverse().map(m => <article key={m.id} className={focus === m.id ? 'tc-highlight' : undefined}>
        <div className="tc-line">
          <b>{m.nickname}</b><small>{new Date(m.sent_at).toLocaleString()}</small>
          <button type="button" disabled={sending} onPointerDown={e => e.preventDefault()} onClick={() => {
            setReply({ id: m.id, nickname: m.nickname, text: m.body })
            input.current?.focus()
          }}><ReplyIcon/>{t('chat.reply')}</button>
        </div>
        {m.reply_to && <ReplyPreview reply={m.reply_to} t={t}/>}
        <p>{m.body}</p>
      </article>)}
    </div>
    {(error || sendError) && <p role="alert">{t('project.error')}</p>}
    {before && <button onClick={() => page(undefined)}>{t('project.latest')}</button>}
    {reply && <ReplyPreview reply={reply} t={t} cancel={() => { setReply(undefined); input.current?.focus() }}/>}
    <form className="tc-line" onSubmit={async e => {
      e.preventDefault()
      if (sending || !text.trim()) return
      send(true); setSendError(false)
      try {
        await api.post(path + '/messages', { body: text, reply_to_id: reply?.id })
        change(''); setReply(undefined); page(undefined); refresh(v => v + 1)
      } catch { setSendError(true) } finally { send(false) }
    }}>
      <textarea ref={input} title={t('chat.keys')} onKeyDown={e => {
        const form = e.currentTarget.form
        handleSendKey(e.nativeEvent, () => form?.requestSubmit())
      }} required readOnly={sending} maxLength={4000} placeholder={t('project.message')} value={text} onChange={e => change(e.target.value)} />
      <button className="tc-primary" aria-label={t('project.send')} disabled={sending || !text.trim()}><Send/></button>
    </form>
  </div>
}

function Nickname({ api, t, members, owner }: Props & { members: Member[]; owner: string }) {
  const [value, set] = useState('')
  const [items, suggest] = useState<string[]>([])
  const [index, highlight] = useState(-1)
  const [focused, focus] = useState(false)
  useEffect(() => {
    const q = value.trim()
    suggest([]); highlight(-1)
    if (!q || !focused) return
    let current = true
    const timeout = setTimeout(() => {
      api.get<{ nickname: string }[]>('/users/search?q=' + encodeURIComponent(q) + '&limit=10')
        .then(rows => {
          if (current) suggest(rows.map(r => r.nickname).filter(n =>
            n !== owner && n !== q && !members.some(m => m.nickname === n)).slice(0, 5))
        }).catch(() => {})
    }, 200)
    return () => { current = false; clearTimeout(timeout) }
  }, [value, focused, api, members, owner])
  return <div className="tc-nick">
    <input required name="nickname" autoComplete="off" maxLength={255} aria-label={t('project.nickname')}
      placeholder={t('project.nickname')} value={value} onChange={e => set(e.target.value)}
      onFocus={() => focus(true)} onBlur={() => focus(false)}
      onKeyDown={e => {
        if (!items.length || e.nativeEvent.isComposing) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          highlight(e.key === 'ArrowDown' ? (index + 1) % items.length : index <= 0 ? items.length - 1 : index - 1)
        } else if (e.key === 'Enter' && items[index]) {
          e.preventDefault(); set(items[index])
        } else if (e.key === 'Escape') { e.preventDefault(); suggest([]) }
      }}/>
    {!!items.length && <div>{items.map((n, i) => <button type="button" className={index === i ? 'tc-soft' : ''}
      key={n} onPointerDown={e => e.preventDefault()} onClick={() => set(n)}><User/>{n}</button>)}</div>}
  </div>
}

function MemberRow({ member, t, allowed, save, remove }: {
  member: Member; t: T; allowed: Permission[]
  save: (role: Role, grants: Permission[]) => Promise<void>; remove: () => void
}) {
  const [expanded, toggle] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (expanded) panel.current?.scrollIntoView({block: 'nearest'})
  }, [expanded])
  const [role, change] = useState(member.role)
  const [grants, grant] = useState(member.permissions)
  const editable = allowed.includes('manage_members') && member.permissions.every(p => allowed.includes(p))
  const label = <><User/><strong>{member.nickname}{!member.accepted && <small>{t('project.pending')}</small>}</strong>
    <small>{t(member.role === 'editor' ? 'role.editor' : 'role.co_author')}</small></>
  if (!editable) return <div className="tc-row">{label}</div>
  return <>
    <button className="tc-row" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
      {label}<ChevronRight style={{transform: expanded ? 'rotate(90deg)' : undefined}}/>
    </button>
    {expanded && <div ref={panel} className="tc-stack tc-member">
      <label>{t('project.role')}<select value={role} onChange={e => change(e.target.value as Role)}>
        <option value="editor">{t('role.editor')}</option><option value="co_author">{t('role.co_author')}</option>
      </select></label>
      <div className="tc-grants">{permissions.map(key => <label key={key} className="tc-check">
        <input type="checkbox" checked={grants.includes(key)} disabled={!allowed.includes(key) || (key === 'board_move' && !grants.includes('board_read'))}
          onChange={e => grant(e.target.checked ? [...grants, key] : grants.filter(p => p !== key && !(key === 'board_read' && p === 'board_move')))}/>
        {t(key === 'invite' ? 'project.invitePermission' : ('project.' + key) as TranslationKey)}
      </label>)}</div>
      <div className="tc-actions">
        <button className="tc-leave" onClick={remove}>{t('project.remove')}</button>
        <button onClick={() => { toggle(false); change(member.role); grant(member.permissions) }}>{t('common.cancel')}</button>
        <button className="tc-primary" onClick={() => save(role, grants)}>{t('common.save')}</button>
      </div>
    </div>}
  </>
}

type BatchEntry = Article & Edition & PublicationInfo & { selected: boolean; result?: 'ok' | 'failed' }
function BatchPublish({ api, t, userId, articles, project }: Props & { userId: number; articles: Article[]; project: number }) {
  const [items, setItems] = useState<BatchEntry[]>()
  const [busy, setBusy] = useState(false)
  async function review() {
    setBusy(true)
    const rows: BatchEntry[] = []
    try {
      for (const article of articles) {
        if (article.author_id !== userId || article.access_state === 'blocked') continue
        try {
          const current = await api.get<Article & Edition & PublicationInfo>('/articles/' + article.id)
          if (current.author_id !== userId || current.publication_status === 'blocked' ||
              current.publication_status === 'published') continue
          rows.push({ ...article, ...current, selected: current.publication_status === 'changed' })
        } catch { rows.push({ ...article, content: '', selected: false, result: 'failed' }) }
      }
      setItems(rows)
    } finally { setBusy(false) }
  }
  async function publish() {
    if (!items || !await askConfirmation(t, t('projectSync.batchConfirm'))) return
    setBusy(true)
    try {
      for (const item of items.filter(row => row.selected && !row.result)) {
        let result: BatchEntry['result'] = 'ok'
        try {
          await api.patch('/articles/' + item.id, {
            publication_project: project,
            expected_access: item.access_state,
            access_state: item.access_state === 'private' ? 'link' : item.access_state,
            publish_snapshot: { title: item.title, content: item.content },
          })
        } catch { result = 'failed' }
        setItems(old => old?.map(row => row.id === item.id ? { ...row, result, selected: false } : row))
      }
    } finally { setBusy(false) }
  }
  if (!items) return <button className="tc-soft tc-batch" disabled={busy} onClick={review}>{t(busy ? 'common.loading' : 'projectSync.reviewBatch')}</button>
  const count = items.filter(item => item.selected).length
  return <section className="tc-stack">
    <p>{t('projectSync.batchHint')}</p>
    {!items.length && <p>{t('publish.same')}</p>}
    {items.map(item => <section key={item.id}>
      <label><input type="checkbox" checked={item.selected} disabled={busy || !!item.result}
        onChange={() => setItems(items.map(row => row.id === item.id ? { ...row, selected: !row.selected } : row))}/>
        {[item.folder, item.title].filter(Boolean).join(' / ')} · {t(item.access_state === 'public' ? 'publish.public' : 'publish.link')}</label>
      {item.result ? <p role="status">{t(item.result === 'ok' ? 'publish.active' : 'publish.publishFailed')}</p> :
        <PublicationReview draft={item} previous={item.published_snapshot} t={t} date={item.publication_updated_at}
          interactive={false} tasks={item.shared_tasks}/>}
    </section>)}
    <div className="tc-actions">
      <button disabled={busy} onClick={() => setItems(undefined)}>{t('common.close')}</button>
      <button className="tc-primary" disabled={busy || !count} onClick={publish}>{t('projectSync.batch')} · {count}</button>
    </div>
  </section>
}

type ReturnPoint = { id: number; folder: string; query: string; scroll: number }
type WorkspaceProps = Props & { Materials?: React.ComponentType<ProjectMaterialsProps>; pageNavigation?: (id?: number) => void; desktop?: boolean; projectActions?: React.ReactNode; connectFolder?: (id: number) => void; initialProject?: number; chat?: number; message?: number; dismissChat?: () => void; siteUrl: string; userId: number; open: (id: number, project: number, suggest?: boolean) => void; chatUnread?: boolean; onChatRead?: (id: number) => void }
export function Projects(props: WorkspaceProps & { sidebar?: boolean; triggerClassName?: string }) {
  const [shown, show] = useState(false)
  const [resume, setResume] = useState<ReturnPoint>()
  const key = 'project-return-' + props.userId
  function returnPoint(): ReturnPoint | undefined {
    if (props.chat) return
    if (!props.initialProject) return resume
    try {
      const value = JSON.parse(sessionStorage.getItem(key) || 'null')
      if (value?.id === props.initialProject) return value
    } catch { /* Session storage may be disabled. */ }
  }
  function remember(point: ReturnPoint) {
    setResume(point)
    try { sessionStorage.setItem(key, JSON.stringify(point)) } catch { /* in-memory only */ }
  }
  if (props.pageNavigation) {
    return <Workspace key={[props.userId, props.initialProject, props.chat, props.message].join('-')}
      {...props} resume={props.initialProject ? returnPoint() : undefined} remember={remember} close={() => {}} />
  }
  const close = () => { show(false); if (props.chat || props.initialProject) props.dismissChat?.() }
  return <>
    <button type="button" className={props.triggerClassName ?? ('tc-launch' + (props.sidebar ? ' tc-sidebar' : ''))} onClick={() => show(true)}>
      <Folders size={17}/>{props.t('project.projects')}{props.sidebar && <ChevronRight size={15}/>}</button>
    {(shown || !!props.chat || !!props.initialProject) && createPortal(<Workspace key={[props.userId, props.initialProject, props.chat, props.message].join('-')} {...props} resume={returnPoint()} remember={remember} close={() => { setResume(undefined); close() }} />, document.body)}
  </>
}

export function Workspace({ Materials = Tree, api, t, pageNavigation, desktop, projectActions, connectFolder, open, close, resume, remember, userId, siteUrl, chat, message, initialProject, chatUnread, onChatRead }: WorkspaceProps & { close: () => void; resume?: ReturnPoint; remember: (point: ReturnPoint) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<Project[]>([])
  const [removed, setRemoved] = useState<{id: number; name: string}[]>()
  const [id, select] = useState<number | undefined>(chat ?? initialProject ?? resume?.id)
  const [data, setData] = useState<Detail>()
  const [optionsList, setAvailable] = useState<Pick<Article, 'id' | 'title'>[]>()
  const available = optionsList ?? []
  const [tab, switchTab] = useState<'articles' | 'people' | 'chat' | 'share'>(chat ? 'chat' : 'articles')
  const [error, fail] = useState(false)
  const [busy, working] = useState(false)
  const [version, refresh] = useState(0)
  const [moving, move] = useState<Article>()
  const [folder, setFolder] = useState('')
  const [selectedArticles, selectArticles] = useState<number[]>([])
  const selectedIds = new Set(selectedArticles)
  const selected = available.filter(a => selectedIds.has(a.id))
  const [articleQuery, filterArticles] = useState('')
  const matches = available.filter(a => a.title.toLowerCase().includes(articleQuery.trim().toLowerCase()))
  const [creating, setCreating] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [invited, resetInvite] = useState(0)
  const [inviteRole, setInviteRole] = useState<Role>('editor')
  const [currentFolder, browse] = useState(resume?.folder ?? '')
  const restore = useRef(resume)
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (body.current && data && restore.current) {
      body.current.scrollTop = restore.current.scroll
      restore.current = undefined
    }
  }, [data])
  function openDocument(article: number, query: string, folder = currentFolder, suggest = false) {
    if (!id) return
    const point = { id, folder, query, scroll: body.current?.scrollTop ?? 0 }
    close()
    remember(point)
    open(article, id, suggest)
  }
  const [subfolder, setSubfolder] = useState('')
  const [targetFolder, setTargetFolder] = useState('')
  type Action = 'settings' | 'newFolder' | 'folderSettings' | 'choose' | 'move' | 'existing' | 'draft' | 'import'
  const [action, setAction] = useState<Action>()
  const pickingArticles = action === 'existing'
  const fileInput = useRef<HTMLInputElement>(null)
  const dirInput = useRef<HTMLInputElement>(null)
  const [picked, markPicked] = useState(false)
  function start(next?: Action, article?: Article) {
    if (next === 'existing') setAvailable(undefined)
    setAction(next); move(article); setFolder(article?.folder ?? currentFolder); setSubfolder('')
    choose([]); markPicked(false); fail(false); filterArticles(''); selectArticles([])
  }
  const [files, choose] = useState<File[]>([])
  const pick = (items: FileList | null) => { markPicked(true); choose(Array.from(items ?? []).filter(file =>
    isProjectDocument(file.webkitRelativePath || file.name))) }
  const [copied, copy] = useState(false)
  const can = (key: Permission) => !!data?.permissions.includes(key)
  const project = list.find(p => p.id === id)
  const link = data?.links[inviteRole]
  const inviteUrl = siteUrl + '/projects/join/' + link
  const path = '/projects/' + id
  const url = siteUrl + '/projects/' + id
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let current = true
    async function load() {
      const rows = await api.get<Project[]>('/projects')
      if (!current) return
      setList(rows); setLoaded(true)
      if (!id) return
      if (!rows.some(p => p.id === id && (p.owner || p.accepted))) { if (desktop) { close(); return }; select(undefined); setData(undefined); return }
      const detail = await api.get<Detail>(path)
      if (!current) return
      const options = pickingArticles && detail.permissions.includes('create_articles')
        ? await api.get<Pick<Article, 'id' | 'title'>[]>('/projects/available') : []
      if (current) {
        setData(detail); setAvailable(options)
        browse(prev => ancestors(prev).reverse().find(f => detail.folders.includes(f) || detail.articles.some(a => a.folder === f || a.folder.startsWith(f + '/'))) ?? '')
      }
    }
    let pending = false
    async function update(background = false) {
      if (pending || (background && document.hidden)) return
      pending = true
      try {
        await load()
      } catch {
        if (current && !background) { fail(true); setData(undefined) }
      } finally {
        pending = false
      }
    }
    const sync = () => { void update(true) }
    void update()
    const timer = window.setInterval(sync, 10000)
    document.addEventListener('visibilitychange', sync)
    return () => {
      current = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [api, id, path, version, pickingArticles])
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    working(true); fail(false)
    try { await action() } catch { fail(true) }
    finally { working(false); refresh(v => v + 1) }
  }
  function go(next?: number) {
    if (pageNavigation) { pageNavigation(next); return }
    if (desktop && !next) { close(); return }
    restore.current = undefined
    select(next); setData(undefined); switchTab('articles'); start(); browse(''); setCreating(false); setInviteRole('editor'); copy(false)
  }
  async function leave(uid: number) {
    if (await askConfirmation(t, uid === userId ? t('project.leave') + '?' : data?.members.find(m => m.user_id === uid)?.nickname + ' · ' + t('project.confirm'))) void run(async () => {
      await api.delete(path + '/members/' + uid)
      if (uid === userId) go()
    })
  }
  const role = (p: Project) => t(p.owner ? 'project.owner' : p.role === 'editor' ? 'role.editor' : 'role.co_author')
  const invitations = list.filter(p => !p.owner && !p.accepted)
  const joined = list.filter(p => p.owner || p.accepted)
  const visible = data?.articles.filter(a => a.access_state === 'public' || (data.include_links && a.access_state === 'link')) ?? []
  const folders = Array.from(new Set([...(data?.folders ?? []), ...(data?.articles.flatMap(a => ancestors(a.folder)) ?? [])]))
  const options = [
    ['draft', FilePlus, 'project.newDraft', 'project.write'],
    ['existing', Files, 'project.existing', 'project.reuse'],
    ['import', Upload, 'project.import', 'project.preserve'],
  ] as const
  const choices = <div className="tc-options">{options.map(([key, Icon, title, hint]) =>
    <button className="tc-row" key={key} onClick={() => start(key)}>
      <Icon/><strong>{t(title)}<small>{t(hint)}</small></strong><ChevronRight/>
    </button>)}</div>
  const destination = [folder, subfolder].join('/').split('/').map(s => s.trim()).filter(Boolean).join('/')
  const publicPreview = <div className="tc-preview">
    <h3>{t('project.preview')} · {visible.length}</h3>
    {visible.length ? visible.map(a => <div key={a.id}><FileText/>{[a.folder, a.title].filter(Boolean).join(' / ')}</div>) : <p>{t('project.noPublic')}</p>}
  </div>
  const content = <>
    <header className="tc-line">
      {id && !desktop ? <button disabled={busy} onClick={() => go()} aria-label={t('project.back')} title={t('project.back')}><ArrowLeft/></button> : <Folders className="tc-folder"/>}
      {pageNavigation ? <h1>{project?.name ?? t('project.projects')}</h1> : <h2>{project?.name ?? t('project.projects')}</h2>}
      <button disabled={busy} onClick={() => { fail(false); refresh(v => v + 1) }} title={t('project.again')} aria-label={t('project.again')}><RefreshCw/></button>
      {!pageNavigation && <button disabled={busy} onClick={close} aria-label={t('project.close')}><X/></button>}
    </header>
    {error && <p role="alert">{t('project.error')}</p>}
    <fieldset disabled={busy}>
      {!id ? <div className="tc-body">
        {creating ? <form className="tc-stack" onSubmit={event => {
          event.preventDefault()
          const name = new FormData(event.currentTarget).get('name')
          void run(async () => go((await api.post<{id: number}>('/projects', { name })).id))
        }}>
          <label>{t('project.new')}<input autoFocus required pattern=".*\S.*" name="name" maxLength={120} placeholder={t('project.example')} /></label>
          <div className="tc-actions">
            <button type="button" onClick={() => setCreating(false)}>{t('common.cancel')}</button>
            <button className="tc-primary">{t('project.create')}</button>
          </div>
        </form> : <div className="tc-actions tc-intro">
          <p>{t('project.intro')}</p>
          <button className="tc-primary" onClick={() => setCreating(true)}><Plus/>{t('project.createProject')}</button>
        </div>}
        {invitations.length > 0 && <><h3>{t('project.invitations')} · {invitations.length}</h3>
          {invitations.map(p => <div className="tc-invite" key={p.id}>
            <strong>{p.name}<small>@{p.nickname} · {role(p)}</small></strong>
            <div className="tc-actions">
              <button onClick={async () => { if (await askConfirmation(t, t('project.decline') + ' · ' + p.name + '?')) void run(() => api.delete('/projects/' + p.id + '/members/' + userId)) }}>{t('project.decline')}</button>
              <button className="tc-soft" onClick={() => run(async () => { await api.post('/projects/' + p.id + '/accept'); go(p.id) })}>{t('project.accept')}</button>
            </div>
          </div>)}</>}
        {joined.length > 0 && <h3>{t('project.back')} · {joined.length}</h3>}
        <div className="tc-project-list">
          {joined.map(p => <button className="tc-row" key={p.id} onClick={() => go(p.id)}>
            {p.owner ? <Folder className="tc-folder"/> : <Users/>}
            <strong>{p.name}{!p.owner && <small>@{p.nickname}</small>}</strong>
            <small>{role(p)}</small><ChevronRight/>
          </button>)}
        </div>
        {!list.length && !error && <p className="tc-empty">{loaded ? <><Folders/>{t('project.begin')}</> : t('common.loading')}</p>}
        <button className="tc-row" onClick={() => run(async () => setRemoved(await api.get('/trash/projects')))}>
          {pageNavigation && <Trash2/>}{t('projectSync.trash')}</button>
        {removed?.length === 0 && <p>{t('projectSync.trashEmpty')}</p>}
        {removed?.map(item => <div key={item.id} className="tc-actions">
          <strong>{item.name}</strong>
          <button onClick={() => run(async () => {
            await api.post('/trash/projects/' + item.id + '/restore')
            setRemoved(undefined)
            go(item.id)
          })}>{t('trash.restore')}</button>
        </div>)}
      </div> : data && project ? <>
        <nav>{([['articles', Files], ['people', Users], ['chat', MessageCircle], ['share', Globe]] as const).map(([key, Icon]) =>
          <button key={key} aria-pressed={tab === key} onClick={() => { if (tab !== key) { start(); copy(false); switchTab(key) } }}>
            <Icon/>{t(('project.' + key) as TranslationKey)}
            {key === 'chat' && chatUnread && <span className="tc-project-unread" role="img" aria-label={t('project.chatUnread')}/>}
          </button>)}</nav>
        <div ref={body} className="tc-body" key={tab + action}>
        {tab === 'articles' && <>
          {!action && projectActions}
          {!action && connectFolder && <button className="tc-connect" onClick={() => { close(); connectFolder(project.id) }}>
            <Folder/>{t('fileSync.linkProject')}
          </button>}
          {!project.owner && <p className="tc-hint">{role(project)} · {t(project.role === 'editor' ? 'project.suggest' : 'project.edit')}</p>}
          {action === 'settings' && moving ? <form className="tc-stack" onSubmit={event => {
            event.preventDefault()
            const values = new FormData(event.currentTarget)
            void run(async () => {
              await api.post(path + '/articles/' + moving.id + '/settings', Object.fromEntries(values))
              start()
            })
          }}>
            <strong>{t('project.articleSettings')}</strong>
            <label>{t('project.draftTitle')}<input required maxLength={500} defaultValue={moving.title} name="title"/></label>
            {moving.author_id !== userId && <input type="hidden" name="access_state" value={moving.access_state}/>}
            <label>{t('project.visibility')}<select disabled={moving.author_id !== userId} defaultValue={moving.access_state} name="access_state">
              <option value="private">{t('publish.private')}</option>
              <option value="link">{t('publish.link')}</option>
              <option value="public">{t('publish.public')}</option>
            </select></label>
            {data.listed && data.include_links && <small>{t('project.include_links')}</small>}
            <div className="tc-actions"><button type="button" onClick={() => start()}>{t('common.cancel')}</button>
              <button className="tc-primary">{t('common.save')}</button></div>
          </form> : action === 'newFolder' || action === 'folderSettings' ? <form className="tc-stack" onSubmit={event => {
            event.preventDefault()
            const name = String(new FormData(event.currentTarget).get('name')).trim()
            void run(async () => {
              if (action === 'newFolder') {
                const folder = [currentFolder, name].filter(Boolean).join('/')
                await api.post(path + '/folders', {folder})
                browse(folder)
              } else await api.post(path + '/folders/change', {path: targetFolder, name})
              start()
            })
          }}>
            <label>{t(action === 'newFolder' ? 'project.newFolder' : 'project.folderSettings')}
              <input autoFocus required pattern="[^\/]+" name="name" maxLength={320} defaultValue={action === 'newFolder' ? '' : targetFolder.split('/').pop()}/>
            </label>
            <div className="tc-actions">
              {action === 'folderSettings' && <button type="button" className="tc-leave" onClick={async () => {
                if (await askConfirmation(t, t('project.lift'))) void run(async () => {
                  await api.post(path + '/folders/change', {path: targetFolder})
                  start()
                })
              }}>{t('project.deleteFolder')}</button>}
              <button type="button" onClick={() => start()}>{t('common.cancel')}</button>
              <button className="tc-primary">{t(action === 'newFolder' ? 'project.create' : 'common.save')}</button>
            </div>
          </form> : action ? <div className="tc-stack">
            <div className="tc-line">
              <button aria-label={t('common.back')} onClick={() => start(action !== 'choose' && !moving && data.articles.length ? 'choose' : undefined)}><ArrowLeft/></button>
              <strong>{moving ? t('project.move') + ' · ' + moving.title : t(options.find(([key]) => action === key)?.[2] ?? 'project.add')}</strong>
            </div>
            {action === 'choose' ? choices : <form className="tc-stack" onSubmit={event => {
              event.preventDefault()
              if (action === 'existing' && !selected.length) return
              const values = new FormData(event.currentTarget)
              void run(async () => {
                if (action === 'draft') {
                  const draft = await api.post<{id: number}>(path + '/articles', { title: values.get('title'), folder: destination })
                  openDocument(draft.id, '', destination); return
                }
                if (action === 'import') {
                  for (const file of files) {
                    const content = await file.text()
                    const title = file.name.replace(/\.(md|markdown)$/i, '') || file.name
                    const relative = file.webkitRelativePath.split('/').slice(0, -1)
                    await api.post(path + '/articles', { title, content, folder: [destination, ...relative].filter(Boolean).join('/') })
                    choose(rest => rest.slice(1))
                  }
                } else {
                  for (const article of moving ? [moving] : selected) {
                    await api.post(path + '/articles/' + article.id, { folder: destination })
                    selectArticles(ids => ids.filter(id => id !== article.id))
                  }
                }
                browse(destination); start()
              })
            }}>
              {action === 'draft' && <label>{t('project.draftTitle')}<input autoFocus required pattern=".*\S.*" name="title" maxLength={500}/></label>}
              {action === 'existing' && <>
                {!optionsList ? <p>{t('common.loading')}</p> : available.length ? <>
                  <label>{t('project.pick')} ({selected.length})
                    <input type="search" autoFocus placeholder={t('project.find')} value={articleQuery} onChange={e => filterArticles(e.target.value)}/>
                  </label>
                  {matches.length ? <div className="tc-picker">
                    {matches.map(a => <label key={a.id}>
                      <input type="checkbox" disabled={busy} checked={selectedIds.has(a.id)}
                        onChange={() => selectArticles(ids => ids.includes(a.id)
                          ? ids.filter(id => id !== a.id) : [...ids, a.id])}/>
                      {a.title}
                    </label>)}
                  </div> : <p>{t('project.noMatches')}</p>}
                </> : <p>{t('project.noneAvailable')}</p>}
              </>}
              {action === 'import' && <>
                <div className="tc-actions">
                  <button type="button" className="tc-soft" onClick={() => fileInput.current?.click()}><Files/>{t('project.files')}</button>
                  {can('create_folders') && <button type="button" className="tc-soft" onClick={() => dirInput.current?.click()}><Folder/>{t('project.directory')}</button>}
                </div>
                <input hidden ref={fileInput} type="file" multiple accept=".md,.markdown" onChange={event => { pick(event.target.files); event.target.value = '' }}/>
                <input hidden ref={dirInput} type="file" multiple {...{ webkitdirectory: '' }} onChange={event => { pick(event.target.files); event.target.value = '' }}/>
                {picked && !files.length && !busy && <p>{t('project.noFiles')}</p>}
                {!!files.length && <ul>{files.map((file, i) => <li key={i}>{file.webkitRelativePath || file.name}</li>)}</ul>}
              </>}
              <label>{t(moving ? 'project.moveTo' : 'project.destination')}
                <select value={folder} onChange={e => setFolder(e.target.value)}>
                  <option value="">{t('project.root')}</option>
                  {folders.map(f => <option key={f}>{f}</option>)}
                </select>
              </label>
              {can('create_folders') && <label>{t('project.subfolder')}<input maxLength={320} placeholder={t('project.folder')} value={subfolder} onChange={e => setSubfolder(e.target.value)}/></label>}
              {action !== 'move' && <p className="tc-hint">{t('project.grant')}</p>}
              <div className="tc-actions">
                <button type="button" onClick={() => start()}>{t('common.cancel')}</button>
                <button className="tc-primary" disabled={destination.length > 320 || moving?.folder === destination ||
                  (action === 'existing' && !selected.length) || (action === 'import' && !files.length)}>
                  {t(action === 'move' ? 'project.move' : action === 'draft' ? 'project.createOpen' : action === 'import' ? 'project.upload' : 'project.add')}
                  {action === 'import' && ' (' + files.length + ')'}
                </button>
              </div>
            </form>}
          </div> : !data.articles.length && !folders.length && can('create_articles') ? <>
            <h3>{t('project.first')}</h3>{choices}
            {can('create_folders') && <button className="tc-soft" onClick={() => start('newFolder')}><FolderPlus/>{t('project.newFolder')}</button>}
          </> : <Materials t={t} articles={data.articles} initialQuery={restore.current?.query}
            open={(aid, query, suggest) => openDocument(aid, query, currentFolder, suggest)}
            board={can('board_read')}
            moveCard={can('board_read') && can('board_move') ? (a, stage) => {
              if (a.board_stage && stage !== a.board_stage) void run(() =>
                api.patch(path + '/articles/' + a.id + '/stage', { expected: a.board_stage, stage }))
            } : undefined}
            folder={currentFolder} navigate={browse} paths={folders}
            createFolder={can('create_folders') ? () => start('newFolder') : undefined}
            editFolder={can('manage_folders') ? f => { setTargetFolder(f); start('folderSettings') } : undefined}
            edit={can('manage_articles') ? a => start('settings', a) : undefined}
            add={can('create_articles') ? () => start('choose') : undefined}
            move={can('manage_articles') ? a => start('move', a) : undefined}
            remove={can('manage_articles') ? async a => { if (await askConfirmation(t, a.title + '\n' + t('project.confirm'))) void run(() => api.delete(path + '/articles/' + a.id)) } : undefined} />}
          {!action && data.articles.some(article => article.author_id === userId) &&
            <BatchPublish key={project.id} api={api} t={t} userId={userId} project={project.id} articles={data.articles}/>}
          {!action && project.owner && <details className="tc-management">
            <summary>{t('project.actions')} · {project.name}</summary>
            <button className="tc-leave" onClick={async () => {
              if (await askConfirmation(t, t('projectSync.trashConfirm'))) void run(async () => {
                await api.post('/trash/projects/' + project.id)
                setRemoved(undefined)
                go()
              })
            }}>{t('projectSync.trashAction')}</button>
          </details>}
        </>}
        {tab === 'people' && <>
          <p className="tc-hint">{t('project.access')}</p>
          {can('invite') && <form className="tc-stack" onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            const values = new FormData(form)
            void run(async () => {
              await api.post(path + '/members', { nickname: values.get('nickname'), role: inviteRole })
              resetInvite(n => n + 1); copy(false)
              setInviteRole('editor')
            })
          }}>
            <div className="tc-actions">
              <Nickname key={invited} api={api} t={t} members={data.members} owner={project.nickname}/>
              <select aria-label={t('project.role')} value={inviteRole} onChange={e => { setInviteRole(e.target.value as Role); copy(false) }}>
                <option value="editor">{t('role.editor')}</option><option value="co_author">{t('role.co_author')}</option>
              </select>
              <button className="tc-primary"><UserPlus/>{t('project.invite')}</button>
            </div>
            <small>{t(inviteRole === 'editor' ? 'project.suggest' : 'project.edit')}</small>
            <div className="tc-actions">
              <strong>{t('project.link')} · {t(inviteRole === 'editor' ? 'role.editor' : 'role.co_author')}</strong>
              {link ? <>
                <button type="button" onClick={async () => {
                  if (await askConfirmation(t, t('project.revoke') + '?')) void run(() => api.delete(path + '/links/' + inviteRole))
                }}>{t('project.revoke')}</button>
                <button type="button" className="tc-soft" onClick={() => navigator.clipboard.writeText(inviteUrl)
                  .then(() => copy(true)).catch(() => fail(true))}><Copy/>{t(copied ? 'common.copied' : 'project.copy')}</button>
              </> : <button type="button" className="tc-soft" onClick={() => {
                copy(false); void run(() => api.post(path + '/links/' + inviteRole))
              }}><Link2/>{t('project.generate')}</button>}
            </div>
            {link && <input readOnly value={inviteUrl} onFocus={e => e.target.select()} aria-label={t('project.link')}/>}
          </form>}
          <h3>{t('project.people')}</h3>
          <div className="tc-row"><User/><strong>{project.nickname}</strong>{t('project.owner')}</div>
          {data.members.map(m => <MemberRow key={[m.user_id, m.role, ...m.permissions].join('-')}
            t={t} member={m} allowed={m.user_id === userId ? [] : data.permissions}
            remove={() => leave(m.user_id)} save={(role, permissions) =>
              run(() => api.post(path + '/members/' + m.user_id, {role, permissions}))}/>)}
          {!project.owner && <button className="tc-leave" onClick={() => leave(userId)}>{t('project.leave')}</button>}
        </>}
        {tab === 'chat' && <Chat api={api} path={path} t={t} focus={chat === id ? message : undefined} onRead={onChatRead} />}
        {tab === 'share' && <div className="tc-stack">
          <div className="tc-actions">
            <strong>{t(data.listed ? 'project.online' : 'project.hidden')}</strong>
            {project.owner && <button className={data.listed ? 'tc-soft' : 'tc-primary'} onClick={() => run(async () => {
              await api.post(path + '/visibility?listed=' + !data.listed); copy(false)
            })}>{t(data.listed ? 'project.unlist' : 'project.list')}</button>}
          </div>
          <p>{t('project.notice')}</p>
          <label className="tc-check"><input type="checkbox" checked={data.include_links} disabled={!project.owner}
            onChange={() => run(() => api.post(path + '/visibility?listed=' + data.listed + '&include_links=' + !data.include_links))}/>
            {t('project.include_links')}</label>
          {data.listed && <div className="tc-actions">
            <input readOnly value={url} onFocus={e => e.target.select()} aria-label={t('project.share')}/>
            <button className="tc-soft" onClick={() => navigator.clipboard.writeText(url).then(() => copy(true)).catch(() => fail(true))}>
              <Copy/>{t(copied ? 'common.copied' : 'project.copy')}
            </button>
          </div>}
          {publicPreview}
        </div>}
        </div>
      </> : !error && t('common.loading')}
    </fieldset>
  </>
  if (pageNavigation) return <section className={`tc-project tc-project-page${id ? "" : " tc-project-index"}`} aria-label={t('project.projects')}>{content}</section>
  return <dialog className="tc-project" ref={dialog} onCancel={e => {
    if (busy || action || creating) e.preventDefault()
    if (!busy) { start(); setCreating(false) }
  }} onClose={close} aria-label={t('project.projects')}>
    {content}
  </dialog>
}
