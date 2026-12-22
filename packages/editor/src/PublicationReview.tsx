import { askConfirmation } from './actionDialog'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorCore } from './EditorCore'
import type { TranslationKey } from './i18n'
import type { TocItem } from './types'
import { readerMarkdown, type Edition } from './editor/readerMarkdown'
import { differences } from './editor/reconcileMarkdown'

type Proposal = { id: string; nickname: string; original: string; proposed: string }

export function FileProposals({ article, api, t }: {
  article: number
  api: { get<T>(path: string): Promise<T>; post(path: string): Promise<unknown> }
  t: (key: TranslationKey) => string
}) {
  const [rows, setRows] = useState<Proposal[]>([])
  const [open, show] = useState(false)
  const [failed, fail] = useState(false)
  const [busy, lock] = useState(false)
  const path = '/file-sync/articles/' + article + '/proposals'
  useEffect(() => {
    let active = true
    async function refresh() {
      if (document.hidden) return
      try {
        const items = await api.get<Proposal[]>(path)
        if (active) setRows(items)
      } catch { if (active) setRows([]) }
    }
    void refresh()
    const timer = window.setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [path, api])
  async function decide(id: string, choice: string) {
    lock(true)
    fail(false)
    try {
      await api.post(path + '/' + id + '/' + choice)
      setRows(old => old.filter(row => row.id !== id))
      if (rows.length === 1) show(false)
    } catch { fail(true) } finally { lock(false) }
  }
  if (!rows.length) return null
  return <>
    <button className="text-xs" onPointerDown={e => e.preventDefault()} onClick={() => show(true)}>
      {t('fileSync.proposals')} ({rows.length})
    </button>
    {open && createPortal(<dialog className="tc-edition-dialog" ref={el => { if (el && !el.open) el.showModal() }}
      onCancel={() => show(false)}>
      <header>{t('fileSync.proposals')} <button onClick={() => show(false)}>{t('common.close')}</button></header>
      {failed && <p role="alert">{t('fileSync.proposalError')}</p>}
      {rows.map(row => <section key={row.id}>
        <strong>{row.nickname}</strong>
        <Comparison before={{ title: '', content: row.original }} after={{ title: '', content: row.proposed }}/>
        <button disabled={busy} onClick={() => decide(row.id, 'accept')}>{t('fileSync.acceptProposal')}</button>
        <button disabled={busy} onClick={() => decide(row.id, 'reject')}>{t('fileSync.rejectProposal')}</button>
      </section>)}
    </dialog>, document.body)}
  </>
}

type Props = {
  draft: Edition
  previous?: Edition | null
  date?: string | null
  t: (key: TranslationKey) => string
  interactive: boolean
  tasks?: Record<string, boolean> | null
  restore?: () => Promise<void>
  saveCopy?: () => Promise<void>
  hidePreview?: boolean
  resolveImageSrc?: (src: string) => string
}

function Comparison({ before, after }: { before: Edition; after: Edition }) {
  const spans = useMemo(() => {
    const source = before.title + '\n\n' + before.content
    const target = after.title + '\n\n' + after.content
    const parts = []
    let pos = 0
    for (const edit of differences(source, target)) {
      parts.push(source.slice(pos, edit.from))
      if (edit.to > edit.from) parts.push(<del key={'d' + edit.from}>{source.slice(edit.from, edit.to)}</del>)
      if (edit.text) parts.push(<ins key={'i' + edit.from}>{edit.text}</ins>)
      pos = edit.to
    }
    parts.push(source.slice(pos))
    return parts
  }, [before, after])
  return <pre className="tc-edition-diff">{spans}</pre>
}

export function PublicationReview({ draft, previous, date, interactive, tasks, restore, saveCopy, t, resolveImageSrc, hidePreview }: Props) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [mode, show] = useState<'preview' | 'compare' | null>(null)
  const [toc, setToc] = useState<TocItem[]>([])
  const reader = useMemo(() => ({ title: draft.title, content: readerMarkdown(draft.content) }), [draft.title, draft.content])
  const changed = previous && (previous.content !== reader.content || previous.title !== reader.title)
  if (hidePreview && !previous) return null
  return <div className="tc-edition">
    {previous && <div>{changed ? t('publish.changed') : t('publish.same')}
      {date && <time dateTime={date}> · {new Date(date).toLocaleString()}</time>}</div>}
    {!hidePreview && <button type="button" onPointerDown={e => e.preventDefault()} onClick={() => show('preview')}>{t('publish.preview')}</button>}
    {previous && (changed || previous.content !== draft.content) &&
      <button type="button" onPointerDown={e => e.preventDefault()} onClick={() => show('compare')}>{t('publish.compare')}</button>}
    {mode && createPortal(<dialog className="tc-edition-dialog" ref={el => {
      if (el && !el.open) el.showModal()
    }} onCancel={() => show(null)} onClick={event => event.stopPropagation()}>
      <header>
        <strong>{mode === 'compare' ? t('publish.compare') : t('publish.preview')}</strong>
        <button type="button" onPointerDown={e => e.preventDefault()} onClick={() => show(null)}>{t('common.close')}</button>
      </header>
      {mode === 'compare' && previous ? <>
        <Comparison before={previous} after={draft}/>
        {restore && previous.content !== draft.content && <section className="tc-edition">
          <p>{t('publish.restoreWarning')}</p>
          {saveCopy && <button type="button" disabled={busy} onPointerDown={e => e.preventDefault()}
            onClick={() => void saveCopy().catch(() => setFailed(true))}>{t('publish.backup')}</button>}
          <button type="button" disabled={busy} onPointerDown={e => e.preventDefault()}
            onClick={async () => {
              if (!await askConfirmation(t, t('publish.restoreWarning'))) return
              setBusy(true)
              setFailed(false)
              try { await restore() } catch { setFailed(true) } finally { setBusy(false) }
            }}>{t('publish.restore')}</button>
          {failed && <p role="alert">{t('publish.restoreFailed')}</p>}
        </section>}
      </> : <>
        <h1>{reader.title}</h1>
        {!!toc.length && <details><summary>{t('publish.contents')}</summary>
          {toc.map((item, index) => <button type="button" key={item.id + index} onPointerDown={e => e.preventDefault()}
            onClick={e => e.currentTarget.closest('dialog')?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index + 1]?.scrollIntoView()}>
            {item.text}
          </button>)}
        </details>}
        <EditorCore content={reader.content} onChange={() => {}} editorMode="preview" readOnly
          useDefaultCommandShortcuts={false} onTocUpdate={setToc} interactiveTasks={interactive} sharedTasks={tasks}
          resolveImageSrc={resolveImageSrc} containerStyle={{ overflow: 'visible', height: 'auto' }}/>
      </>}
    </dialog>, document.body)}
  </div>
}
