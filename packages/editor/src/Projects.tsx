import { useState, useLayoutEffect, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { TranslationKey } from './i18n'
import {
  ArrowLeft, ChevronRight, Copy, FilePlus, Files, FileText, Folder, FolderInput, Folders, Globe,
  Link2, Lock, MessageCircle, Plus, RefreshCw, Reply as ReplyIcon, Search, Send, Upload, User, UserPlus, Users, X,
} from 'lucide-react'
import { ReplyPreview, type Reply } from './ReplyPreview'
import { handleSendKey } from './sendKey'
import './projects.css'

type T = (key: TranslationKey) => string
type Api = {
  get<T>(path: string): Promise<T>
  post<T>(path: string, data?: unknown): Promise<T>
  delete<T>(path: string): Promise<T>
}
type Props = { api: Api; t: T }
type Role = 'editor' | 'co_author'
type Project = { id: number; name: string; nickname: string; owner: boolean; accepted: boolean; role: Role }
type Article = { id: number; title: string; slug: string; nickname: string; folder: string; access_state: string }
type Detail = { name: string; listed: boolean; articles: Article[]; members: { user_id: number; nickname: string; role: Role; accepted: boolean }[] }
type Message = { reply_to?: Reply; id: number; nickname: string; body: string; sent_at: string }

function ancestors(path: string) {
  const parts = path.split('/').filter(Boolean)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

function Tree({ articles, t, open, move, remove, folder = '', navigate, add }: {
  articles: Article[]; t: T; open?: (id: number) => void; move?: (a: Article) => void; remove?: (a: Article) => void
  folder?: string; navigate?: (path: string) => void; add?: () => void
}) {
  const [query, search] = useState('')
  const [local, setLocal] = useState('')
  const current = navigate ? folder : local
  const visit = navigate ?? setLocal
  const filter = query.trim().toLowerCase()
  const folders = new Map<string, number>()
  const files = articles.filter(a => {
    if (filter) return (a.folder + ' ' + a.title).toLowerCase().includes(filter)
    if (a.folder === current) return true
    const prefix = current ? current + '/' : ''
    if (a.folder.startsWith(prefix)) {
      const child = a.folder.slice(prefix.length).split('/')[0]
      folders.set(child, (folders.get(child) ?? 0) + 1)
    }
    return false
  })
  return <>
    <div className="tc-line">
      <label className="tc-search"><Search/><input type="search" value={query} aria-label={t('project.search')} placeholder={t('project.find')} onChange={event => search(event.target.value)} /></label>
      {add && <button className="tc-primary" onClick={add}><Plus/>{t('project.add')}</button>}
    </div>
    <div className="tc-path">
      {filter ? <span>{t('project.results')} · {files.length}</span> : <>
        <button onClick={() => visit('')}>{t('project.all')}</button>
        {ancestors(current).map(path => <button key={path} onClick={() => visit(path)}><ChevronRight/>{path.split('/').pop()}</button>)}
      </>}
    </div>
    {Array.from(folders, ([name, count]) => <button className="tc-row" key={name}
      onClick={() => visit([current, name].filter(Boolean).join('/'))}>
      <Folder className="tc-folder"/><strong>{name}</strong><small>{count}</small><ChevronRight/>
    </button>)}
    {files.map(a => {
      const label = <><FileText/><span>{a.title}{filter && a.folder && <small>{a.folder}</small>}</span></>
      const status = a.access_state === 'public' ? 'publish.public' : a.access_state === 'link' ? 'publish.link' : 'publish.private'
      return <div className="tc-row" key={a.id}>
        {open ? <button className="tc-title" onClick={() => open(a.id)}>{label}</button>
          : <a className="tc-title" href={'/' + encodeURIComponent(a.nickname) + '/' + encodeURIComponent(a.slug)}>{label}</a>}
        {open && <small className="tc-status" title={t(status)} aria-label={t(status)}>
          {a.access_state === 'public' ? <Globe/> : a.access_state === 'link' ? <Link2/> : <Lock/>}<span>{t(status)}</span>
        </small>}
        {move && <button title={t('project.move')} aria-label={t('project.move') + ' · ' + a.title} onClick={() => move(a)}><FolderInput/></button>}
        {remove && <button title={t('project.detach')} aria-label={t('project.detach') + ' · ' + a.title} onClick={() => remove(a)}><X/></button>}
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
    <h2>{data.name}</h2><Tree key={id} articles={data.articles.filter(a => a.access_state === 'public')} t={t} />
  </> : t(error ? 'project.error' : 'common.loading')}</section>
}

function Chat({ api, t, path, focus }: Props & { path: string; focus?: number }) {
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

type WorkspaceProps = Props & { chat?: number; message?: number; dismissChat?: () => void; siteUrl: string; userId: number; open: (id: number) => void }
export function Projects(props: WorkspaceProps & { sidebar?: boolean; triggerClassName?: string }) {
  const [shown, show] = useState(false)
  const close = () => { show(false); if (props.chat) props.dismissChat?.() }
  return <>
    <button type="button" className={props.triggerClassName ?? ('tc-launch' + (props.sidebar ? ' tc-sidebar' : ''))} onClick={() => show(true)}>
      <Folders size={17}/>{props.t('project.projects')}{props.sidebar && <ChevronRight size={15}/>}</button>
    {(shown || !!props.chat) && createPortal(<Workspace key={[props.userId, props.chat, props.message].join('-')} {...props} close={close} />, document.body)}
  </>
}

function Workspace({ api, t, open, close, userId, siteUrl, chat, message }: WorkspaceProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<Project[]>([])
  const [id, select] = useState<number | undefined>(chat)
  const [data, setData] = useState<Detail>()
  const [available, setAvailable] = useState<Pick<Article, 'id' | 'title'>[]>([])
  const [tab, switchTab] = useState<'articles' | 'people' | 'chat' | 'share'>(chat ? 'chat' : 'articles')
  const [error, fail] = useState(false)
  const [busy, working] = useState(false)
  const [version, refresh] = useState(0)
  const [moving, move] = useState<Article>()
  const [folder, setFolder] = useState('')
  const [selectedArticle, selectArticle] = useState<number>()
  const [articleQuery, filterArticles] = useState('')
  const matches = available.filter(a => a.title.toLowerCase().includes(articleQuery.trim().toLowerCase()))
  const [creating, setCreating] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [inviteRole, setInviteRole] = useState<Role>('editor')
  const [currentFolder, browse] = useState('')
  const [subfolder, setSubfolder] = useState('')
  type Action = 'choose' | 'move' | 'existing' | 'draft' | 'import'
  const [action, setAction] = useState<Action>()
  const fileInput = useRef<HTMLInputElement>(null)
  const dirInput = useRef<HTMLInputElement>(null)
  const [picked, markPicked] = useState(false)
  function start(next?: Action, article?: Article) {
    setAction(next); move(article); setFolder(article?.folder ?? currentFolder); setSubfolder('')
    choose([]); markPicked(false); fail(false); filterArticles(''); selectArticle(undefined)
  }
  const [files, choose] = useState<File[]>([])
  const pick = (items: FileList | null) => { markPicked(true); choose(Array.from(items ?? []).filter(file =>
    /\.(md|markdown)$/i.test(file.name) && !(file.webkitRelativePath || file.name).split('/').some(part => part.startsWith('.')))) }
  const [copied, copy] = useState(false)
  const project = list.find(p => p.id === id)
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
      if (!rows.some(p => p.id === id && (p.owner || p.accepted))) { select(undefined); setData(undefined); return }
      const [detail, options] = await Promise.all([api.get<Detail>(path),
        rows.some(p => p.id === id && p.owner) ? api.get<Pick<Article, 'id' | 'title'>[]>('/projects/available') : []])
      if (current) {
        setData(detail); setAvailable(options)
        browse(prev => ancestors(prev).reverse().find(f => detail.articles.some(a => a.folder === f || a.folder.startsWith(f + '/'))) ?? '')
      }
    }
    load().catch(() => { if (current) { fail(true); setData(undefined) } })
    return () => { current = false }
  }, [api, id, path, version])
  async function run(action: () => Promise<unknown>) {
    if (busy) return
    working(true); fail(false)
    try { await action() } catch { fail(true) }
    finally { working(false); refresh(v => v + 1) }
  }
  function go(next?: number) {
    select(next); setData(undefined); switchTab('articles'); start(); browse(''); setCreating(false); setInviteRole('editor'); copy(false)
  }
  function leave(uid: number) {
    if (confirm(uid === userId ? t('project.leave') + '?' : data?.members.find(m => m.user_id === uid)?.nickname + ' · ' + t('project.confirm'))) void run(async () => {
      await api.delete(path + '/members/' + uid)
      if (uid === userId) go()
    })
  }
  const role = (p: Project) => t(p.owner ? 'project.owner' : p.role === 'editor' ? 'role.editor' : 'role.co_author')
  const invitations = list.filter(p => !p.owner && !p.accepted)
  const joined = list.filter(p => p.owner || p.accepted)
  const visible = data?.articles.filter(a => a.access_state === 'public') ?? []
  const folders = Array.from(new Set(data?.articles.flatMap(a => ancestors(a.folder))))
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
  return <dialog className="tc-project" ref={dialog} onCancel={e => {
    if (busy || action || creating) e.preventDefault()
    if (!busy) { start(); setCreating(false) }
  }} onClose={close} aria-label={t('project.projects')}>
    <header className="tc-line">
      {id ? <button disabled={busy} onClick={() => go()} aria-label={t('project.back')} title={t('project.back')}><ArrowLeft/></button> : <Folders className="tc-folder"/>}
      <h2>{project?.name ?? t('project.projects')}</h2>
      <button disabled={busy} onClick={() => { fail(false); refresh(v => v + 1) }} title={t('project.again')} aria-label={t('project.again')}><RefreshCw/></button>
      <button disabled={busy} onClick={close} aria-label={t('project.close')}><X/></button>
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
              <button onClick={() => { if (confirm(t('project.decline') + ' · ' + p.name + '?')) void run(() => api.delete('/projects/' + p.id + '/members/' + userId)) }}>{t('project.decline')}</button>
              <button className="tc-soft" onClick={() => run(async () => { await api.post('/projects/' + p.id + '/accept'); go(p.id) })}>{t('project.accept')}</button>
            </div>
          </div>)}</>}
        {joined.length > 0 && <h3>{t('project.back')} · {joined.length}</h3>}
        {joined.map(p => <button className="tc-row" key={p.id} onClick={() => go(p.id)}>
          {p.owner ? <Folder className="tc-folder"/> : <Users/>}
          <strong>{p.name}{!p.owner && <small>@{p.nickname}</small>}</strong>
          <small>{role(p)}</small><ChevronRight/>
        </button>)}
        {!list.length && !error && <p className="tc-empty">{loaded ? <><Folders/>{t('project.begin')}</> : t('common.loading')}</p>}
      </div> : data && project ? <>
        <nav>{([['articles', Files], ['people', Users], ['chat', MessageCircle], ['share', Globe]] as const).map(([key, Icon]) =>
          <button key={key} aria-pressed={tab === key} onClick={() => { if (tab !== key) { start(); switchTab(key) } }}>
            <Icon/>{t(('project.' + key) as TranslationKey)}
          </button>)}</nav>
        <div className="tc-body" key={tab + action}>
        {tab === 'articles' && <>
          {!project.owner && <p className="tc-hint">{role(project)} · {t(project.role === 'editor' ? 'project.suggest' : 'project.edit')}</p>}
          {project.owner && action ? <div className="tc-stack">
            <div className="tc-line">
              <button aria-label={t('common.back')} onClick={() => start(action !== 'choose' && !moving && data.articles.length ? 'choose' : undefined)}><ArrowLeft/></button>
              <strong>{moving ? t('project.move') + ' · ' + moving.title : t(options.find(([key]) => action === key)?.[2] ?? 'project.add')}</strong>
            </div>
            {action === 'choose' ? choices : <form className="tc-stack" onSubmit={event => {
              event.preventDefault()
              if (action === 'existing' && !matches.some(a => a.id === selectedArticle)) return
              const values = new FormData(event.currentTarget)
              void run(async () => {
                if (action === 'draft') {
                  const draft = await api.post<{id: number}>(path + '/articles', { title: values.get('title'), folder: destination })
                  close(); open(draft.id); return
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
                  await api.post(path + '/articles/' + (moving?.id ?? selectedArticle), { folder: destination })
                }
                browse(destination); start()
              })
            }}>
              {action === 'draft' && <label>{t('project.draftTitle')}<input autoFocus required pattern=".*\S.*" name="title" maxLength={500}/></label>}
              {action === 'existing' && <>
                {available.length ? <>
                  <label>{t('project.pick')}
                    <input type="search" autoFocus placeholder={t('project.find')} value={articleQuery} onChange={e => { filterArticles(e.target.value); selectArticle(undefined) }}/>
                  </label>
                  {matches.length ? <div className="tc-picker">
                    {matches.map(a => <label key={a.id}>
                      <input type="radio" name="article" checked={selectedArticle === a.id} onChange={() => selectArticle(a.id)}/>
                      {a.title}
                    </label>)}
                  </div> : <p>{t('project.noMatches')}</p>}
                </> : <p>{t('project.noneAvailable')}</p>}
              </>}
              {action === 'import' && <>
                <div className="tc-actions">
                  <button type="button" className="tc-soft" onClick={() => fileInput.current?.click()}><Files/>{t('project.files')}</button>
                  <button type="button" className="tc-soft" onClick={() => dirInput.current?.click()}><Folder/>{t('project.directory')}</button>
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
              <label>{t('project.subfolder')}<input maxLength={320} placeholder={t('project.folder')} value={subfolder} onChange={e => setSubfolder(e.target.value)}/></label>
              {action !== 'move' && <p className="tc-hint">{t('project.grant')}</p>}
              <div className="tc-actions">
                <button type="button" onClick={() => start()}>{t('common.cancel')}</button>
                <button className="tc-primary" disabled={destination.length > 320 || moving?.folder === destination ||
                  (action === 'existing' && !matches.some(a => a.id === selectedArticle)) || (action === 'import' && !files.length)}>
                  {t(action === 'move' ? 'project.move' : action === 'draft' ? 'project.createOpen' : action === 'import' ? 'project.upload' : 'project.add')}
                  {action === 'import' && ' (' + files.length + ')'}
                </button>
              </div>
            </form>}
          </div> : !data.articles.length && project.owner ? <>
            <h3>{t('project.first')}</h3>{choices}
          </> : <Tree t={t} articles={data.articles} open={aid => { close(); open(aid) }}
            folder={currentFolder} navigate={browse} add={project.owner ? () => start('choose') : undefined}
            move={project.owner ? a => start('move', a) : undefined}
            remove={project.owner ? a => { if (confirm(a.title + '\n' + t('project.confirm'))) void run(() => api.delete(path + '/articles/' + a.id)) } : undefined} />}
        </>}
        {tab === 'people' && <>
          <p className="tc-hint">{t('project.access')}</p>
          {project.owner && <form className="tc-stack" onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            const values = new FormData(form)
            void run(async () => {
              await api.post(path + '/members', { nickname: values.get('nickname'), role: inviteRole })
              form.reset()
              setInviteRole('editor')
            })
          }}>
            <div className="tc-actions">
              <input name="nickname" required aria-label={t('project.nickname')} placeholder={t('project.nickname')} />
              <select aria-label={t('project.role')} value={inviteRole} onChange={e => setInviteRole(e.target.value as Role)}>
                <option value="editor">{t('role.editor')}</option><option value="co_author">{t('role.co_author')}</option>
              </select>
              <button className="tc-primary"><UserPlus/>{t('project.invite')}</button>
            </div>
            <small>{t(inviteRole === 'editor' ? 'project.suggest' : 'project.edit')}</small>
          </form>}
          <h3>{t('project.people')}</h3>
          <div className="tc-row"><User/><strong>{project.nickname}</strong>{t('project.owner')}</div>
          {data.members.map(m => <div className="tc-row" key={m.user_id}>
            <User/><strong>{m.nickname}{!m.accepted && <small>{t('project.pending')}</small>}</strong>
            {t(m.role === 'editor' ? 'role.editor' : 'role.co_author')}
            {project.owner && <button aria-label={t('project.remove') + ' · ' + m.nickname} title={t('project.remove')} onClick={() => leave(m.user_id)}><X/></button>}
          </div>)}
          {!project.owner && <button className="tc-leave" onClick={() => leave(userId)}>{t('project.leave')}</button>}
        </>}
        {tab === 'chat' && <Chat api={api} path={path} t={t} focus={chat === id ? message : undefined} />}
        {tab === 'share' && <div className="tc-stack">
          <div className="tc-actions">
            <strong>{t(data.listed ? 'project.online' : 'project.hidden')}</strong>
            {project.owner && <button className={data.listed ? 'tc-soft' : 'tc-primary'} onClick={() => run(async () => {
              await api.post(path + '/visibility?listed=' + !data.listed); copy(false)
            })}>{t(data.listed ? 'project.unlist' : 'project.list')}</button>}
          </div>
          <p>{t('project.notice')}</p>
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
  </dialog>
}
