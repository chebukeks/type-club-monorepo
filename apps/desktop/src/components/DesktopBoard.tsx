import { useState } from 'react'
import { ProjectBoard, type ProjectMaterialsProps } from '@type-club/editor'
import { FolderInput, FolderPlus, GripVertical, Plus, Search, Settings2, X } from 'lucide-react'

export function DesktopBoard(props: ProjectMaterialsProps) {
  const { t, add, createFolder, editFolder, edit, move, remove, folder = '', paths = [] } = props
  const [query, search] = useState('')
  const [selected, select] = useState('')
  const selectedArticle = props.articles.find(a => String(a.id) === selected)
  function actions(a: ProjectMaterialsProps['articles'][number]) {
    return (edit || move || remove) && <div className="tc-line desktop-card-actions">
      {edit && <button title={t('project.articleSettings')} onClick={() => edit(a)}><Settings2/></button>}
      {move && <button title={t('project.move')} onClick={() => move(a)}><FolderInput/></button>}
      {remove && <button title={t('project.detach')} onClick={() => remove(a)}><X/></button>}
    </div>
  }
  const tools =
    <div className="tc-line desktop-board-actions">
      {props.board && <label className="tc-search"><Search/>
        <input type="search" value={query} aria-label={t('project.find')}
          placeholder={t('project.find')} onChange={event => search(event.target.value)}/>
      </label>}
      {!!paths.length && <select aria-label={t('project.directory')} value={folder}
        onChange={event => props.navigate?.(event.target.value)}>
        <option value="">{t('project.all')}</option>
        {paths.map(path => <option key={path} value={path}>{path}</option>)}
      </select>}
      {folder && editFolder && <button title={t('project.folderSettings')} onClick={() => editFolder(folder)}><Settings2/></button>}
      {createFolder && <button className="tc-soft" title={t('project.newFolder')} onClick={createFolder}><FolderPlus/></button>}
      {add && <button className="tc-primary" onClick={add}><Plus/>{t('project.add')}</button>}
    </div>
  if (!props.board) return <div className="tc-stack">
    {tools}
    <p className="tc-hint">{t('desktop.projectSidebar')}</p>
    {(edit || move || remove) && <div className="tc-line">
      <select aria-label={t('fileSync.pick')} value={selected} onChange={event => select(event.target.value)}>
        <option value="">{t('fileSync.pick')}</option>
        {props.articles.map(a => <option key={a.id} value={a.id}>{[a.folder, a.title || a.slug].filter(Boolean).join(' / ')}</option>)}
      </select>
      {selectedArticle && actions(selectedArticle)}
    </div>}
  </div>
  return <ProjectBoard {...props} query={query} filter={tools} pointerDrag renderCard={(a, controls, draggable) =>
        <article className="tc-board-card">
          <button className="tc-board-title" onClick={() => props.open?.(a.id, query)}>
            {draggable && <GripVertical/>}{a.title || a.slug}
          </button>
          <small>@{a.nickname}{a.folder && ' · ' + a.folder}</small>
          {actions(a)}
          {controls}
        </article>}/>
}
