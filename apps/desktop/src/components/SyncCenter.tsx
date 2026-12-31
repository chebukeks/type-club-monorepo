import { MergeBlocks } from './MergeBlocks'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X, GitMerge, ChevronDown } from 'lucide-react'
import { useArticleSearch } from '../hooks/useArticleSearch'
import { useAuth } from '../context/AuthContext'
import { localEvents, report } from '../utils/syncReport'
import { syncStore, type SavedReview } from '../utils/syncStore'
import { assetsFolder } from '../utils/syncImages'
import { cacheImages } from '../utils/syncCache'
import { useOffline, setOffline } from '../utils/offlineMode'
import { useEditor, useEditorTranslation } from '../context/EditorContext'
import { cloudFile, useFileSync } from '../hooks/useFileSync'
import { markdownText, type Link, type Mode, type Review } from '../utils/fileExchange'
import { ProjectSync } from './ProjectSync'
import { SyncPreferences } from './SyncPreferences'
import { inspectConditions, policyBlocked } from '../utils/syncPolicy'
import { updateBadges } from './SyncIndicator'
import './syncCenter.css'


type Request = { path?: string; article?: number; root?: string; project?: number; title?: string }
type Controller = {
  account: number
  sync: ReturnType<typeof useFileSync>
  blocked: boolean
  busy: boolean
  request: (target: Request) => void
  action: (fn: () => Promise<unknown>) => Promise<void>
  run: (link: Link) => Promise<void>
  view: (link: Link, review: Review) => Promise<void>
  settings: ReactNode
}
const SyncContext = createContext<Controller | null>(null)
export const useDesktopSync = () => useContext(SyncContext)

export function SyncProvider({ children }: { children: ReactNode }) {
  const { localAccount } = useAuth()
  if (!localAccount || import.meta.env.VITE_FILE_SYNC !== 'true') return <>{children}</>
  return <SyncCenter key={localAccount} account={localAccount}>{children}</SyncCenter>
}

export function SyncCenter({ account, children }: { account: number; children?: ReactNode }) {
  const { state, t, saveActiveFile, fetchOnlineArticles } = useEditor()
  const { user, logout } = useAuth()
  const intro = 'sync-intro-' + account
  const [welcome, showWelcome] = useState(!localStorage.getItem(intro))
  const [leaving, setLeaving] = useState(false)
  const offline = useOffline()
  const sync = useFileSync(account, user?.id === account)
  const [network, setNetwork] = useState(navigator.onLine)
  const [restricted, restrict] = useState(policyBlocked)
  useEffect(() => {
    const refresh = () => { setNetwork(navigator.onLine); restrict(policyBlocked()) }
    const events = ['online', 'offline', 'file-sync-changed']
    events.forEach(event => window.addEventListener(event, refresh))
    return () => events.forEach(event => window.removeEventListener(event, refresh))
  }, [])
  const blocked = !network || offline || sync.paused || user?.id !== account
  useEffect(() => {
    updateBadges(sync.links, sync.statuses, blocked)
  }, [sync.links, sync.statuses, blocked])
  useEffect(() => () => updateBadges([], {}, false), [])
  useEffect(() => {
    const intercept = (event: Event) => {
      if (!sync.links.length) return
      event.preventDefault()
      window.dispatchEvent(new Event('editor-flush-sync'))
      setLeaving(true)

    }
    window.addEventListener('before-account-logout', intercept)
    return () => window.removeEventListener('before-account-logout', intercept)
  }, [sync.links.length])

  const [target, setTarget] = useState<Request>()
  const [message, notify] = useState('')
  const [mode, setMode] = useState<Mode>('manual')
  const [selected, select] = useState(0)
  const [query, search] = useState('')
  const [busy, setBusy] = useState(false)
  const [comparison, compare] = useState<{ link: Link; review: Review }>()
  const [text, edit] = useState<string>()
  const [previous, setPrevious] = useState<SavedReview['previous']>()
  const [choices, choose] = useState<Record<number, string>>({})
  const tab = state.tabs.find(item => item.id === state.activeTabId)

  const online = target?.article
  const project = !!(target?.root || target?.project)
  const local = target?.path && tab?.filePath === target.path ? tab : undefined
  const lookup = useArticleSearch(!!local && !blocked, query, account)
  const request = (next: Request) => {
    sync.setError('')
    notify('')
    setTarget(next)
  }
  useEffect(() => {
    if (target || comparison || (!sync.error && !message)) return
    const timer = setTimeout(() => { notify(''); sync.setError('') }, 8000)
    return () => clearTimeout(timer)
  }, [message, sync.error, target, comparison])
  function close() {
    setLeaving(false)
    setTarget(undefined)
    search('')
    setMode('manual')
    compare(undefined)
    select(0)
    sync.setError('')
  }
  async function toggleOffline() {
    if (offline) {
      let changed = 0, missing = 0
      for (const link of sync.links) {
        try {
          const disk = await window.api.readFile(link.path, { silent: true })
          if (link.pending || sync.backups[link.id] || markdownText(disk) !== link.base ||
            state.tabs.some(tab => tab.filePath === link.path && tab.isModified)) changed++
        } catch { missing++ }
      }
      if (!window.confirm(t('fileSync.resumeSummary', { changed, missing }))) return
    }
    setOffline(!offline)
    if (offline && !sync.paused) await sync.runAll()
  }

  async function view(link: Link, review: Review) {
    const saved = await syncStore.review(link.id)
    compare({ link, review })
    setPrevious(saved?.previous)
    choose(saved?.choices ?? {})
    edit(saved?.text ?? review.proposed)
  }
  function changeResult(value: string, selected = choices, undo = previous) {
    if (!comparison) return
    edit(value)
    choose(selected)
    setPrevious(undo)
    void syncStore.remember(comparison.link.id, { review: comparison.review, text: value, choices: selected, previous: undo })
      .catch(() => sync.setError(t('fileSync.storage')))
  }
  function replaceResult(value: string, selected: Record<number, string>) {
    if (text !== undefined && value !== text) {
      if (!window.confirm(t('fileSync.replace'))) return
      changeResult(value, selected, { text, choices })
    } else changeResult(value, selected)
  }
  function pickPart(index: number, value: string) {
    if (!comparison) return
    const selected = { ...choices, [index]: value }
    const parts = comparison.review.parts
    if (parts.some((part, i) => !('text' in part) && !(i in selected))) {
      choose(selected)
      void syncStore.remember(comparison.link.id, { review: comparison.review, text, choices: selected, previous })
        .catch(() => sync.setError(t('fileSync.storage')))
      return
    }
    const render = (values: Record<number, string>) =>
      parts.map((part, i) => 'text' in part ? part.text : values[i]).join('')
    // Only splice a known, unambiguous selection. Never guess where a manual edit belongs.
    const old = choices[index]
    if (text !== undefined && old && render(choices).includes(old) && text.includes(old) && text.indexOf(old) === text.lastIndexOf(old)) {
      changeResult(text.replace(old, () => value), selected, { text, choices })
    } else replaceResult(render(selected), selected)
  }
  async function action(fn: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    sync.setError('')
    try { await fn() } catch (error) {
      sync.setError(t(error instanceof DOMException && error.name === 'ConstraintError'
        ? 'fileSync.duplicate' : 'fileSync.failed'))
    } finally { setBusy(false) }
  }

  async function run(link: Link) {
    if (state.tabs.some(tab => tab.filePath === link.path && tab.isModified)) {
      sync.setError(t('desktop.saveFirst'))
      return
    }
    const result = await sync.run(link.id, true)
    if (result?.state === 'review') await view(link, result.review)
    else if (result?.state === 'synced') notify(t('desktop.done') + ' · ' + link.title)
  }
  async function connect(download = false) {
    await inspectConditions()
    const permittedOnce = policyBlocked()
    if (permittedOnce && !window.confirm(t('fileSync.override'))) return
    let path = local?.filePath
    const article = online || selected || undefined
    const cloud = article ? await cloudFile(article) : undefined
    let base: string | undefined
    if (online && cloud) {
      if (download) {
        try {
          path = (await window.api.saveFileAs(cloud.content, cloud.title + '.md', true))?.filePath
        } catch { sync.setError(t('fileSync.noReplace')); return }
        base = markdownText(cloud.content)
      } else {
        const picked = await window.api.openFile()
        if (!picked) return
        if (picked.isImported || !/\.(md|markdown)$/i.test(picked.filePath)) {
          sync.setError(t('desktop.filesOnly'))
          return
        }
        path = picked.filePath
      }
    }
    if (!path) return
    const link: Link = {
      id: crypto.randomUUID(), account, path, article, mode, base, role: cloud?.role,
      title: cloud?.title || local?.fileName.replace(/\.(md|markdown)$/i, '') || t('common.untitled'),
    }
    await sync.put(link)
    const result = await sync.run(link.id, true, undefined, permittedOnce)
    setTarget(undefined)
    search('')
    select(0)
    setMode('manual')
    void fetchOnlineArticles()
    if (result?.state === 'review') await view(link, result.review)
    else notify(t(result?.state === 'synced' ? 'desktop.done' : 'fileSync.saved') + ' · ' + link.title)
  }
  const apply = async () => {
    if (!comparison || text === undefined) return
    const result = await sync.run(comparison.link.id, true, { review: comparison.review, text })
    if (result?.state === 'review') {
      sync.setError(t('fileSync.stale'))
      await view(comparison.link, result.review)
    }
    else if (result?.state === 'synced') close()
  }
  const unresolved = comparison?.review.parts.filter((part, i) => !('text' in part) && !(i in choices)).length ?? 0

  const notice = <>
    {blocked && <p role="status">{t(offline ? 'fileSync.offlineMode' : !network ? 'fileSync.noNetwork' : sync.paused ? 'fileSync.paused' : 'fileSync.unavailable')}</p>}
    {!blocked && restricted && <p role="status">{t('fileSync.restricted')}</p>}
    {sync.error && <p role="alert">{sync.error}</p>}
  </>
  const settings = <div className="tc-sync tc-preferences">
    {notice}
    <div className="tc-sync-actions">
      <button onClick={sync.toggle}>{t(sync.paused ? 'fileSync.resume' : 'fileSync.pause')}</button>
      <button disabled={busy} onClick={() => action(toggleOffline)}>{t(offline ? 'fileSync.reconnect' : 'fileSync.goOffline')}</button>
    </div>
    {welcome && !sync.links.length && <div className="tc-sync-actions">
      <p>{t('fileSync.intro')}</p>
      <button onClick={() => { localStorage.setItem(intro, '1'); showWelcome(false) }}>{t('fileSync.skip')}</button>
    </div>}
    <div className="tc-sync-settings">
      <details>
        <summary>{t('desktop.howTo')}</summary>
        <p style={{ whiteSpace: 'pre-line' }}>{t('guide.fileSyncText')}</p>
      </details>
      <SyncPreferences account={account} paused={sync.paused} toggle={sync.toggle} />
      <label>{t('fileSync.indicators')} <select defaultValue={localStorage.getItem('sync-indicators') || 'changes'}
        onChange={event => {
          localStorage.setItem('sync-indicators', event.target.value)
          updateBadges(sync.links, sync.statuses, blocked)
        }}>
        <option value="changes">{t('fileSync.changes')}</option>
        <option value="issues">{t('fileSync.issues')}</option>
        <option value="all">{t('fileSync.showAll')}</option>
      </select></label>
      <label>{t('fileSync.assets')} <input defaultValue={assetsFolder()} maxLength={60}
        onBlur={event => {
          localStorage.setItem('sync-assets-folder', event.target.value.trim())
          event.target.value = assetsFolder()
        }}/></label>
      <details>
        <summary>{t('fileSync.events')}</summary>
        {report(localEvents(account), sync.links.length, blocked).recent.reverse().map((entry, index) =>
          <div key={index}>{new Date(entry.time).toLocaleString()} · {t(`fileSync.${entry.code}` as Parameters<typeof t>[0])}</div>)}
      </details>
      <button onClick={() => action(() => navigator.clipboard.writeText(JSON.stringify(
        report(localEvents(account), sync.links.length, blocked), null, 2)))}>{t('fileSync.report')}</button>

    </div>
    <SyncInventory/>
  </div>
  const modal = <dialog aria-labelledby="sync-title" className={'tc-sync ' + (comparison ? 'tc-merge' : project ? 'tc-project-setup' : 'tc-connect-article')}
    ref={el => { if (el && !el.open) el.showModal() }} onCancel={event => { if (busy) event.preventDefault(); else close() }}>
    <header>
      {comparison && <GitMerge size={18}/>}
      <h2 id="sync-title">{t(leaving ? 'fileSync.title' : comparison ? 'fileSync.resolve' : project ? target?.root && target.project ? 'desktop.projectRun' : 'projectSync.connect' : 'fileSync.article')}</h2>
      <button className="icon" disabled={busy} onClick={close} aria-label={t('common.close')}><X size={16}/></button>
    </header>
    {notice}
    {leaving ? <>
      <p>{t('fileSync.logoutInfo')}</p>
      <button disabled={busy || blocked} onClick={() => action(async () => {
        for (const link of sync.links) {
          if (link.mode === 'manual' || link.paused) continue
          const result = await sync.run(link.id)
          if (result?.state !== 'synced') {
            setLeaving(false)
            sync.setError(t('fileSync.pending'))
            return
          }
        }
        logout()
      })}>{t('fileSync.sendLogout')}</button>
      <button disabled={busy} onClick={logout}>{t('fileSync.logout')}</button>
      <button onClick={close}>{t('common.cancel')}</button>
    </> : comparison ? <>
      <div className="tc-merge-file"><strong>{comparison.link.title}</strong><small>{comparison.link.path}</small></div>
      {comparison.review.remote.role === 'editor' && <p>{t('fileSync.advisor')}</p>}
      <MergeBlocks parts={comparison.review.parts} choices={choices} pickPart={pickPart}
        showBase={comparison.link.base !== undefined} t={t}/>
      <details><summary>{t('desktop.versions')}</summary>
        <div className="tc-sync-sides">
          <label>{t('fileSync.local')}<textarea readOnly value={comparison.review.disk}/>
            <button onClick={() => replaceResult(comparison.review.disk, {})}>{t('fileSync.useDisk')}</button></label>
          <label>{t('fileSync.online')}<textarea readOnly value={comparison.review.remote.content}/>
            <button onClick={() => replaceResult(comparison.review.remote.content, {})}>{t('fileSync.useCloud')}</button></label>
        </div>
      </details>
      <label>{t('fileSync.result')}<textarea value={text ?? ''} onChange={e => changeResult(e.target.value)}/></label>
      {previous && <button className="tc-undo" onClick={() => changeResult(previous.text, previous.choices, text === undefined ? previous : { text, choices })}>{t('fileSync.undo')}</button>}
      <footer>
        {unresolved > 0 && text === undefined && <span>{t('fileSync.unresolved')} · {unresolved}</span>}
        <button onClick={close}>{t('fileSync.later')}</button>
        <button className="primary" disabled={busy || text === undefined || blocked} onClick={() => action(apply)}>
          {t(comparison.review.remote.role === 'editor' && text !== comparison.review.remote.content ? 'fileSync.propose' : 'fileSync.apply')}</button>
      </footer>
    </> : project ? <ProjectSync account={account} request={target!} sync={sync} blocked={blocked} close={close}
      completed={name => { setTarget(undefined); notify(t('projectSync.ready') + ' · ' + name); void fetchOnlineArticles() }}/>
    : <section className="tc-sync-form">
      <strong>{target?.title || local?.fileName}</strong>
      <label>{t('fileSync.mode')}<select value={mode} onChange={e => setMode(e.target.value as Mode)}>
        <option value="manual">{t('fileSync.manual')}</option>
        <option value="auto">{t('fileSync.auto')}</option>
      </select></label>
      <small className="text-[var(--text-secondary)]">{t(mode === 'auto' ? 'fileSync.autoInfo' : 'fileSync.manualInfo')}</small>
      {online ? <>
        <button className="primary" disabled={busy || blocked} onClick={() => action(() => connect(true))}>{t('fileSync.download')}</button>
        <button disabled={busy || blocked} onClick={() => action(() => connect())}>{t('desktop.connectExisting')}</button>
      </> : local ? <>

          <input type="search" aria-label={t('fileSync.find')} placeholder={t('fileSync.find')} value={query} onChange={event => { search(event.target.value); select(0) }}/>
          {lookup.failed ? <button onClick={lookup.next}>{t('articles.loadError')} · {t('articles.retry')}</button> :
            lookup.loading ? <p role="status">{t('common.loading')}</p> :
              query && !lookup.results.length ? <p>{t('sidebar.articlesNotFound')}</p> : null}
          <label>{t('fileSync.destination')}<select aria-label={t('fileSync.pick')} value={selected} onChange={e => select(Number(e.target.value))}>
          <option value={0}>{t('fileSync.new')}</option>
          {lookup.results.map(item => {
            const denied = !item.can_download && !item.my_roles?.includes('author')
            return <option key={item.id} disabled={denied} value={item.id}>{item.title} · {item.author_nickname}/{item.slug}{denied ? ' · ' + t('fileSync.noPermission') : ''}</option>
          })}
        </select></label>
        {lookup.more && !lookup.failed && <button disabled={lookup.loading} onClick={lookup.next}>{t('toolbar.more')}</button>}

        {local.isModified ? <button className="primary" onClick={() => action(saveActiveFile)}>{t('common.save')}</button> :
          <button className="primary" disabled={busy || blocked || (!!query && !selected)} onClick={() => action(() => connect())}>
            {t(selected ? 'fileSync.connect' : 'fileSync.createArticle')}</button>}
      </> : <p role="alert">{t('fileSync.pendingTarget')}</p>}
    </section>}
  </dialog>
  return <SyncContext.Provider value={{ account, sync, blocked, busy, request, view, run, action, settings }}>
    {children}
    {target || comparison || leaving ? createPortal(modal, document.body) :
      (sync.error || message) && <aside className="tc-sync-intro" role="status">{sync.error || message}</aside>}
  </SyncContext.Provider>
}

export function SyncInventory() {
  const { account, sync, busy, blocked, request, action } = useDesktopSync()!
  const t = useEditorTranslation()
  const [roots, setRoots] = useState<import('../utils/projectConnection').ProjectConnection[]>([])
  const refresh = async () => setRoots(await syncStore.projects(account))
  useEffect(() => { void refresh().catch(() => sync.setError(t('fileSync.storage'))) }, [account, sync.links])
  const links = [...sync.links].sort((a,b) => Number(!!sync.reviews[b.id]) - Number(!!sync.reviews[a.id]))
  return <>
    <h3>{t('fileSync.connections')} · {links.length}</h3>
    {!links.length && !roots.length && <p>{t('desktop.noLinks')}</p>}
    {!!roots.length && <div className="tc-sync-roots">
    {roots.map(root => <details className="tc-sync-root" key={root.id}>
      <summary>{root.name} · {t(root.paused ? 'fileSync.paused' : `fileSync.${root.mode}`)} · {sync.links.filter(link => link.rootId === root.id).length}</summary>
      <p>{root.root}</p>
      <button disabled={busy || blocked} onClick={() => { request({ root: root.root }) }}>
        {t('projectSync.review')}</button>
      <button disabled={busy} onClick={() => action(async () => {
        await syncStore.putProject({ ...root, paused: !root.paused })
        await refresh()
      })}>{t(root.paused ? 'fileSync.resume' : 'fileSync.pause')}</button>
      <button disabled={busy} onClick={() => action(async () => {
        const children = sync.links.filter(link => link.rootId === root.id)
        if (children.some(link => link.pending || sync.backups[link.id])) { sync.setError(t('fileSync.pending')); return }
        if (!window.confirm(t('fileSync.confirm'))) return
        await syncStore.putProject({ ...root, paused: true })
        for (const link of children) await sync.remove(link, true)
        await syncStore.removeProject(root.id)
        await window.api.syncGrant?.(root.id, null, false)
        await refresh()
      })}>{t('fileSync.unlink')}</button>
    </details>)}
    </div>}

    <div className="tc-sync-actions">
      {links.some(link => link.mode === 'auto' && !link.paused) && <button disabled={busy || blocked} onClick={() => action(sync.runAll)}>{t('fileSync.all')}</button>}
      {links.some(link => link.mode === 'manual' && !link.paused) && <button disabled={busy || blocked} onClick={() => action(async () => {
        const manual = links.filter(link => link.mode === 'manual' && !link.paused)
        if (!window.confirm(t('fileSync.includeManual') + '\n\n' + manual.map(item => item.path).join('\n'))) return
        for (const link of manual) await sync.run(link.id, true)
      })}>{t('fileSync.manualBatch')}</button>}
    </div>
    {links.map(link => <div key={link.id} className="tc-device-link">
      <strong>{link.title}</strong><p>{link.path}</p>
      <SyncMenu link={link} dismiss={() => {}}/>
    </div>)}
  </>
}

function collapseSibling(event: React.SyntheticEvent<HTMLDetailsElement>) {
  const panel = event.currentTarget
  if (!panel.open) return
  panel.parentElement?.querySelectorAll<HTMLDetailsElement>(':scope > details.tc-submenu').forEach(item => {
    if (item !== panel) item.open = false
  })
}

type MenuProps = { link: Link; dismiss: () => void }
export function SyncMenu({ link, dismiss, from }: MenuProps & { from?: 'online' | 'local' }) {
  const { sync, busy, blocked, run, action, view } = useDesktopSync()!
  const { t, state, dispatch, openFile, openOnlineArticle } = useEditor()
  const disabled = busy || sync.statuses[link.id] === 'busy'
  const review = sync.reviews[link.id]
  const localTab = state.tabs.find(tab => tab.filePath === link.path)
  const onlineTab = link.article && state.tabs.find(tab => tab.articleId === link.article)
  const status = link.paused || sync.paused ? 'paused' : sync.statuses[link.id] ?? 'waiting'
  return <details className="tc-submenu" onToggle={collapseSibling} onClick={event => event.stopPropagation()}>
    <summary className="menu-item enabled">{t('fileSync.title')} · {t(`fileSync.${status}`)}<ChevronDown size={14}/></summary>
    <div className="tc-subitems">
      {link.proposal && <p>{t('fileSync.pendingProposal')}</p>}
      {sync.backups[link.id] && <button onClick={() => action(() => sync.recover(link))}>{t('fileSync.recovery')}</button>}
      {review && <button className="tc-review" onClick={() => { dismiss(); void action(() => view(link, review)) }}>{t('fileSync.review')}</button>}
      <button disabled={disabled || blocked || link.paused} onClick={() => { dismiss(); void action(() => run(link)) }}>{t('fileSync.run')}</button>
          {localTab && onlineTab && !localTab.isModified && !onlineTab.isModified && !link.pending && !review &&
            link.mode === 'auto' && markdownText(localTab.content) === link.base &&
            markdownText(onlineTab.content) === link.base &&
            <button onClick={() => {
              dispatch({ type: 'CLOSE_TAB', payload: { tabId: onlineTab.id } })
              dispatch({ type: 'SET_ACTIVE_TAB', payload: { tabId: localTab.id } })
              dismiss()
            }}>{t('fileSync.joinTabs')}</button>}
            {from !== 'online' && link.article && <button onClick={() => { dismiss(); void openOnlineArticle(link.article!) }}>{t('fileSync.openArticle')}</button>}
            <select aria-label={t('fileSync.mode')} disabled={disabled} value={link.mode} onChange={e => action(() => sync.put({ ...link, customMode: true, mode: e.target.value as Mode }))}>
              <option value="manual">{t('fileSync.manual')}</option><option value="auto">{t('fileSync.auto')}</option>
            </select>
            {link.article && <button disabled={disabled || blocked || link.paused} onClick={() => action(() => cacheImages(link, true))}>
              {t('fileSync.loadImages')}</button>}
            <button disabled={disabled} onClick={() => action(() => sync.put({ ...link, paused: !link.paused }))}>
              {t(link.paused ? 'fileSync.resume' : 'fileSync.pause')}</button>
            {from !== 'local' && <button onClick={() => { dismiss(); void openFile(link.path, link.path.split(/[/\\]/).pop()!) }}>{t('fileSync.open')}</button>}
            <button disabled={disabled || !!link.pending} onClick={() => action(async () => {
              const picked = await window.api.openFile()
              if (!picked || picked.isImported || picked.filePath === link.path) return
              if (!window.confirm(t('projectSync.relink') + '\n' + link.path + '\n→ ' + picked.filePath)) return
              await sync.relocate({ ...link, base: undefined }, picked.filePath)
            })}>{t('projectSync.locate')}</button>
            <button disabled={disabled} onClick={() => action(() => sync.remove(link))}>{t('fileSync.unlink')}</button>

    </div>
  </details>
}

export function SyncDelete({ link, dismiss }: MenuProps) {
  const { sync, busy, blocked, action } = useDesktopSync()!
  const { t, fetchOnlineArticles } = useEditor()
  return <details className="tc-submenu" onToggle={collapseSibling} onClick={event => event.stopPropagation()}>
    <summary className="menu-item enabled" style={{ color: 'var(--text-danger)' }}>{t('common.delete')}<ChevronDown size={14}/></summary>
    <div className="tc-subitems">
      {(['device','cloud','everywhere'] as const).map(scope =>
        <button key={scope} disabled={busy || !!link.pending || sync.statuses[link.id] === 'busy' ||
          (scope !== 'device' && (blocked || !link.article || (!!link.role && link.role !== 'author')))}
          onClick={() => { dismiss(); void action(async () => { await sync.trash(link, scope); await fetchOnlineArticles() }) }}>{t(`fileSync.${scope}`)}</button>)}
    </div>
  </details>
}
