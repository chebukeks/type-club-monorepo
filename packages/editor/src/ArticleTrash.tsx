import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import type { TranslationKey } from './i18n'
import './publication.css'

type Removed = { id: number; title: string; deleted_at: string }
type Props = {
  api: { get<T>(path: string): Promise<T>; post<T>(path: string): Promise<T> }
  t: (key: TranslationKey) => string
  desktop?: boolean
  refresh: () => void
}

export function ArticleTrash({ api, t, refresh, desktop }: Props) {
  const [projects, setProjects] = useState(false)
  const [rows, setRows] = useState<Removed[]>([])
  const [opened, open] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function load(restore?: number, project = projects) {
    setProjects(project)
    const path = project ? '/trash/projects' : '/trash/articles'
    setBusy(true)
    setFailed(false)
    open(true)
    try {
      if (restore) {
        await api.post(path + '/' + restore + '/restore')
        refresh()
      }
      setRows(project ? (await api.get<{id:number; name:string}[]>(path)).map(row => ({ id:row.id, title:row.name, deleted_at:'' })) : await api.get<Removed[]>(path))
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <>
    <button className={desktop ? 'sidebar-icon-button' : 'tc-trash-trigger'} title={t('trash.title')} aria-label={t('trash.title')} onPointerDown={e => e.preventDefault()}
      disabled={busy} onClick={() => load(undefined, false)}><Trash2 size={desktop ? 14 : 16}/></button>
    {opened && createPortal(<dialog aria-label={t('trash.title')} className={desktop ? 'tc-edition-dialog tc-desktop-trash' : 'tc-edition-dialog'} ref={el => { if (el && !el.open) el.showModal() }}
      onCancel={() => open(false)} onClick={e => e.stopPropagation()}>
      <header><strong>{t('trash.title')}</strong><button onClick={() => open(false)}>{t('common.close')}</button></header>
      {desktop && <nav>{[false, true].map(project => <button key={String(project)} disabled={busy}
        aria-pressed={projects === project} onClick={() => load(undefined, project)}>
        {t(project ? 'project.projects' : 'articles.title')}</button>)}</nav>}
      {!projects && <p>{t('trash.retention')}</p>}
      {failed ? <p role="alert">{t('trash.failed')}</p> : busy ? <p>{t('common.loading')}</p> :
        rows.length === 0 ? <p>{t(projects ? 'projectSync.trashEmpty' : 'trash.empty')}</p> :
          rows.map(row => <div key={row.id} className="flex gap-2 items-center py-2">
            <span className="truncate flex-1" title={row.title}>{row.title}</span>
            {row.deleted_at && <time dateTime={row.deleted_at}>{new Date(row.deleted_at).toLocaleDateString()}</time>}
            <button onClick={() => load(row.id)}>{t('trash.restore')}</button>
          </div>)}
    </dialog>, document.body)}
  </>
}
