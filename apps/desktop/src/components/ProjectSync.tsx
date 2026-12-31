import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useEditorTranslation } from '../context/EditorContext'
import type { useFileSync } from '../hooks/useFileSync'
import { applyProject, previewProject } from '../utils/projectExchange'
import { compatibleRoot, inheritedMode, type ProjectConnection } from '../utils/projectConnection'
import { syncStore } from '../utils/syncStore'
import { compileExclusions } from '../utils/syncPlan'
import { beginTransfer, inspectConditions, policyBlocked } from '../utils/syncPolicy'

type Props = { request: { root?: string; project?: number }; close: () => void; completed: (name: string) => void; account: number; sync: ReturnType<typeof useFileSync>; blocked: boolean }
type Choice = { id: number; name: string; owner: boolean; accepted: boolean }

export function ProjectSync({ request, close, account, sync, blocked, completed }: Props) {
  const t = useEditorTranslation()
  const [roots, setRoots] = useState<ProjectConnection[]>([])
  const [choices, setChoices] = useState<Choice[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [draft, setDraft] = useState<ProjectConnection>()
  const started = useRef(false)
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof previewProject>>>()
  const [busy, setBusy] = useState(false)
  const [hideEmpty, hide] = useState(false)
  const refresh = async () => setRoots(await syncStore.projects(account))
  useEffect(() => { void refresh().catch(() => sync.setError(t('fileSync.storage'))) }, [account])
  useEffect(() => {
    let active = true
    setFolders([])
    if (draft?.project && !blocked) {
      void api.get<{ folders: string[]; articles: { folder: string }[] }>('/projects/' + draft.project)
        .then(data => {
          if (active) setFolders(Array.from(new Set([...data.folders, ...data.articles.map(item => item.folder)])).filter(Boolean).sort())
        }).catch(() => { if (active) sync.setError(t('fileSync.failed')) })
    }
    return () => { active = false }
  }, [draft?.project, blocked])

  async function perform(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    sync.setError('')
    const done = beginTransfer()
    try { await task() }
    catch (error) {
      const code = error instanceof Error ? error.message : String(error)
      sync.setError(t(code === 'branch' ? 'projectSync.branchPaused' : code === 'space' ? 'projectSync.space'
        : code === 'overlap' ? 'projectSync.overlap' : code.includes('.typeclubignore') ? 'projectSync.rulesError' : 'fileSync.failed'))
    } finally { setBusy(false); done() }
  }
  useEffect(() => {
    if (started.current || blocked) return
    started.current = true
    void perform(() => start(request.root, request.project))
  }, [request, blocked])
  async function start(path?: string, projectId?: number) {
    let root = path ?? await window.api.openFolder()
    if (!root) { close(); return }
    let info
    try {
      info = await window.api.syncRoot(root)
    } catch (error) {
      if (error !== 'SYNC_SELECT_FOLDER') throw error
      root = await window.api.openFolder(root)
      if (!root) { close(); return }
      info = await window.api.syncRoot(root)
    }
    const known = (await syncStore.projects(account)).find(item => item.root === root)
    if (known) {
      if (projectId && known.project !== projectId) throw Error('overlap')
      setPlan(undefined)
      if (known.paused) { sync.setError(t('desktop.pausedProject')); return }
      setDraft(known)
      if (projectId) setPlan(await previewProject({ ...known, ignored: [] }, true))
      return
    }
    if (info.repository && !info.branch) throw Error('branch')
    const projects = await api.get<Choice[]>('/projects')
    const available = projects.filter(item => item.owner || item.accepted)
    const project = available.find(item => item.id === projectId)
    if (projectId && !project) throw Error('unavailable')
    setChoices(available)
    setPlan(undefined)
    setDraft({ account, id: crypto.randomUUID(), project: project?.id ?? 0, name: project?.name || root.split(/[/\\]/).pop() || 'Docs',
      root, mode: 'manual', branch: info.branch, rules: '', includeNew: false })
  }
  if (!draft) return busy ? <p role="status">{t('common.loading')}</p> : blocked ? null :
    <button onClick={() => perform(() => start(request.root, request.project))}>{t('articles.retry')}</button>

  const existing = roots.some(root => root.id === draft.id)
  function change(patch: Partial<ProjectConnection>) {
    setDraft(current => current && { ...current, ...patch })
    setPlan(undefined)
  }
  async function preview() {
    if (!draft) return
    compileExclusions(draft.rules)
    if (roots.some(root => root.id !== draft.id && !compatibleRoot(root, draft))) throw Error('overlap')
    setPlan(await previewProject({ ...draft, ignored: [] }, true))
  }
  async function confirm() {
    if (!draft || !plan) return
    await inspectConditions()
    if (policyBlocked()) { sync.setError(t('fileSync.paused')); return }
    let root = draft
    if (!root.project) {
      const created = await api.post<{id: number}>('/projects', { name: root.name })
      root = { ...root, project: created.id }
      setDraft(root)
    }
    await window.api.syncGrant?.(root.id, root.root, true, true)
    await syncStore.putProject(root)
    await refresh()
    let attention = false
    const run: typeof sync.run = async (...args) => {
      const result = await sync.run(...args)
      if (result?.state !== 'synced') attention = true
      return result
    }
    await applyProject(root, plan.rows.slice(), { ...sync, run }, true)
    for (const link of sync.links.filter(link => link.rootId === root.id)) {
      if (root.ignored?.some(item => link.relative === item || link.relative?.startsWith(item + '/'))) continue
      const mode = link.customMode ? link.mode : inheritedMode(root, link.relative ?? '')
      if (link.mode !== mode || link.scanStamp !== plan.stamps.get(link.id))
        await sync.put({ ...link, mode, scanStamp: plan.stamps.get(link.id) })
      await run(link.id, true)
    }
    completed(root.name)
    if (attention) sync.setError(t('desktop.projectIssue'))
    setDraft(undefined)
    setPlan(undefined)
  }
  const ignored = draft.ignored ?? []
  const selected = plan?.rows.filter(({ direction, relative }) =>
    !['missing','ambiguous','denied'].includes(direction) &&
    !ignored.some(name => name === relative || relative.startsWith(name + '/'))) ?? []
  return <section className="tc-sync-form">
    <h3>{draft.root}</h3>
    <fieldset disabled={busy}>
      {plan ? <div className="tc-plan-heading">
        <strong>{draft.name}{draft.remoteBase ? '/' + draft.remoteBase : ''} · {t(`fileSync.${draft.mode}`)}</strong>
        <button onClick={() => setPlan(undefined)}>{t('projectSync.change')}</button>
      </div> : <>
      {existing || request.project ? <strong>{draft.name}</strong> : <label>{t('fileSync.project')}<select value={draft.project} onChange={event => {
        const project = Number(event.target.value)
        change({ project, remoteBase: '', name: choices.find(item => item.id === project)?.name || draft.root.split(/[/\\]/).pop() || 'Docs' })
      }}>
        <option value="0">{t('project.createProject')}</option>
        {choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      {!draft.project && <label>{t('fileSync.projectName')}<input value={draft.name} onChange={event => change({ name: event.target.value })}/></label>}
      {!!draft.project && <label>{t('fileSync.projectFolder')}<select disabled={existing} value={draft.remoteBase ?? ''} onChange={event => change({ remoteBase: event.target.value })}>
        <option value="">/</option>
        {folders.map(folder => <option key={folder} value={folder}>/{folder}</option>)}
      </select></label>}
      <label>{t('fileSync.mode')}<select value={draft.mode} onChange={event => change({ mode: event.target.value === 'auto' ? 'auto' : 'manual' })}>
        <option value="manual">{t('fileSync.manual')}</option>
        <option value="auto">{t('fileSync.auto')}</option>
      </select></label>
      {draft.branch && <p>Git · {draft.branch}</p>}
      <p>{t('projectSync.warning')}</p>
      <label><input type="checkbox" checked={draft.includeNew}
        onChange={event => change({ includeNew: event.target.checked })}/> {t('projectSync.new')}</label>
      <details><summary>{t('projectSync.ignore')}</summary>
        <textarea aria-label={t('projectSync.ignore')} value={draft.rules} placeholder={'private/\n**/draft-*.md'}
          onChange={event => change({ rules: event.target.value })}/></details>
      <button className="primary" disabled={blocked || !draft.name.trim()} onClick={() => perform(preview)}>{t('projectSync.review')}</button>
      </>}
      {plan && <>
        {!!plan.members.length && <p>{t('projectSync.team')} · {plan.members.join(', ')}</p>}
        {!!plan.folders.length && <details>
          <summary>{t('projectSync.subtree')}</summary>
          {plan.folders.map(folder => <div key={folder}><label>{folder} <select value={draft.modes?.[folder] ?? ''}
            onChange={event => {
              const modes = { ...draft.modes }
              const value = event.target.value
              if (value === 'manual' || value === 'auto') modes[folder] = value
              else delete modes[folder]
              setDraft({ ...draft, modes })
            }}>
            <option value="">{t('projectSync.inherit')}</option>
            <option value="manual">{t('fileSync.manual')}</option>
            <option value="auto">{t('fileSync.auto')}</option>
          </select></label></div>)}
        </details>}
        <p>{t('projectSync.count', { count: plan.documents, operations: plan.rows.length })} · {(plan.bytes / 1048576).toFixed(2)} MiB</p>
        {plan.mass && <strong>{t('projectSync.mass')}</strong>}
        <label><input type="checkbox" checked={hideEmpty} onChange={event => hide(event.target.checked)}/> {t('projectSync.hide')}</label>
        <div className="tc-sync-tree">
          {plan.rows.map(({ direction, relative, bytes }, index) => {
            const dir = direction === 'folder' || direction === 'mkdir'
            if (hideEmpty && dir && !plan.rows.some(row => row.relative.startsWith(relative + '/') &&
                row.direction !== 'folder' && row.direction !== 'mkdir')) return null
            const selectable = direction !== 'missing' && direction !== 'ambiguous' && direction !== 'denied'
            const covered = ignored.some(name => relative.startsWith(name + '/'))
            return <label key={index}>
              <input type="checkbox" disabled={!selectable || covered} checked={selectable && !covered && !ignored.includes(relative)}
                onChange={event => setDraft({ ...draft, ignored: event.target.checked
                  ? ignored.filter(name => name !== relative) : [...ignored, relative] })}/>
              <span>{t(`projectSync.${direction}`)}</span>
              <span>{relative}{dir && '/'}{bytes !== undefined && ' · ' + (bytes / 1024).toFixed(1) + ' KiB'}</span>
            </label>
          })}
        </div>
        {!!plan.rows.length && !selected.length && <p role="status">{t('projectSync.noSelection')}</p>}
        {!!selected.length && <p role="status">{(['upload','download','match','folder','mkdir','linked'] as const).map(direction => {
          const count = selected.filter(row => row.direction === direction).length
          return count ? t(`projectSync.${direction}`) + ' · ' + count : ''
        }).filter(Boolean).join(' / ')}</p>}
        <button className="primary" disabled={blocked || (!!plan.rows.length && !selected.length)} onClick={() => perform(confirm)}>
          {plan.rows.length ? t('projectSync.apply') + ' · ' + selected.length : t('projectSync.empty')}
        </button>
      </>}
      <button onClick={close}>{t('common.cancel')}</button>
    </fieldset>
  </section>
}
