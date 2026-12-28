import { useState, useRef, useLayoutEffect, type ReactNode } from 'react'
import { Archive, ArchiveRestore, ArrowLeft, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import type { BoardColumn, ProjectMaterialsProps } from './Projects'
import './projectBoard.css'
import { usePointerDrag } from './usePointerDrag'

type Article = ProjectMaterialsProps['articles'][number]
type Edit = { type: 'add' } | { type: 'rename' | 'remove'; column: BoardColumn }
type Props = ProjectMaterialsProps & {
  pointerDrag?: boolean
  query: string
  filter?: ReactNode
  renderCard?: (a: Article, controls: ReactNode, draggable: boolean) => ReactNode
}
const defaults = ['idea', 'writing', 'review', 'ready'] as const
const original = defaults.map(id => ({ id, name: null }))

export function ProjectBoard(props: Props) {
  const { t, articles, columns = original, query, filter, folder, moveCard, renderCard } = props
  const [archived, viewArchive] = useState(false)
  const [editing, edit] = useState<Edit>()
  const [name, setName] = useState('')
  const [destination, choose] = useState('')
  const [failed, fail] = useState(false)
  const [dragging, drag] = useState<Article>()
  const [target, highlight] = useState<string>()
  const startDrag = usePointerDrag()
  const lanes = useRef<HTMLDivElement>(null)
  const scrollToNew = useRef<number>()
  useLayoutEffect(() => {
    if (scrollToNew.current !== undefined && columns.length > scrollToNew.current) {
      scrollToNew.current = undefined
      lanes.current?.lastElementChild?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [columns.length])
  const label = (col: BoardColumn) => {
    const key = defaults.find(id => id === col.id)
    return col.name ?? (key ? t(`project.${key}`) : col.id)
  }
  const matches = articles.filter(a => (!folder || a.folder === folder || a.folder.startsWith(folder + '/')) &&
    [a.title, a.folder, a.nickname].some(value => value.toLowerCase().includes(query.trim().toLowerCase())))
  const archive = matches.filter(a => a.board_archived)
  const selected = editing && 'column' in editing ? editing.column : undefined
  const affected = selected ? articles.filter(a => a.board_stage === selected.id).length : 0
  const removing = editing?.type === 'remove'
  const duplicate = columns.some(c => c.id !== selected?.id && label(c).toLowerCase() === name.trim().toLowerCase())

  function begin(action: Edit) {
    fail(false)
    edit(action)
    choose('')
    setName(action.type === 'rename' ? label(action.column) : '')
  }

  async function save() {
    if (!editing) return
    const ok = editing.type === 'add' ? await props.addColumn?.(name.trim())
      : editing.type === 'rename' ? await props.renameColumn?.(editing.column, name.trim())
      : await props.deleteColumn?.(editing.column, destination || undefined)
    if (!ok) { fail(true); return }
    edit(undefined)
    if (editing.type === 'add') scrollToNew.current = columns.length
  }

  function card(a: Article) {
    const movable = !!moveCard && !archived
    const draggable = !archived && !!(moveCard || props.archiveCard)
    const toggle = archived ? props.restoreCard : props.archiveCard
    const stage = columns.find(c => c.id === a.board_stage)
    const action = t(archived ? 'project.restoreCard' : 'project.archiveCard')
    const controls = <div className="tc-card-controls">
      {movable ? <select aria-label={t('project.stage') + ' · ' + a.title} value={a.board_stage}
        onChange={event => moveCard?.(a, event.target.value)}>
        {columns.map(col => <option key={col.id} value={col.id}>{label(col)}</option>)}
      </select> : <small>{stage && label(stage)}</small>}
      {toggle && <button type="button" className="tc-archive-action" title={action}
        aria-label={action + ' · ' + a.title} onClick={() => toggle(a)}>
        {archived ? <><ArchiveRestore/>{t('project.restoreShort')}</> : <Archive/>}
      </button>}
    </div>
    return <div key={a.id} className="tc-card-wrap" draggable={draggable && !props.pointerDrag}
      data-pointer-drag={draggable && props.pointerDrag}
      onPointerDown={props.pointerDrag && draggable ? e => {
        const board = e.currentTarget.closest('.tc-board')
        if (!lanes.current || !board || (e.target as Element).closest('select, input, a, button:not(.tc-board-title)')) return
        startDrag(e, a.title || a.slug, {
          viewport: lanes.current, axis: 'x', highlight,
          destination(el) {
            if (!board.contains(el)) return
            if (props.archiveCard && el.closest('[data-archive-drop]')) return 'archive'
            if (moveCard) return el.closest<HTMLElement>('[data-stage]')?.dataset.stage
          },
          drop(stage) {
            if (stage === 'archive') props.archiveCard?.(a)
            else moveCard?.(a, stage)
          },
        })
      } : undefined}
      onDragStart={e => {
        if (!draggable) return
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', String(a.id))
        drag(a)
      }} onDragEnd={() => { drag(undefined); highlight(undefined) }}>
      {renderCard ? renderCard(a, controls, draggable) : <article className="tc-board-card">
        <button className="tc-board-title" onClick={() => props.open?.(a.id, query)}>
          {movable && <GripVertical/>}{a.title || a.slug}
        </button>
        <small>@{a.nickname}</small>
        {controls}
      </article>}
    </div>
  }

  return <div className="tc-board">
    <div className="tc-board-bar">
      {filter}
      <div className="tc-board-tools">
        <button className="tc-soft" aria-pressed={archived} data-archive-drop="" data-target={target === 'archive'}
          onDragOver={e => {
            if (dragging && props.archiveCard) { e.preventDefault(); highlight('archive') }
          }}
          onDrop={e => {
            if (!dragging || !props.archiveCard) return
            e.preventDefault()
            props.archiveCard(dragging)
            drag(undefined)
            highlight(undefined)
          }}
          onClick={() => { edit(undefined); viewArchive(!archived) }}>
          {archived ? <><ArrowLeft/>{t('project.backBoard')}</> : <><Archive/>{t('project.archive')} · {archive.length}</>}
        </button>
        {!archived && props.addColumn && <button onClick={() => begin({ type: 'add' })}>
          <Plus/>{t('project.addColumn')}</button>}
      </div>
    </div>
    {editing && <form className="tc-column-form" onSubmit={e => { e.preventDefault(); void save() }}
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); edit(undefined) } }}>
      {removing && selected ? <>
        <strong>{t('project.deleteColumn')} «{label(selected)}»?</strong>
        <p>{t('project.columnWarning')} · {affected}</p>
        {props.moveCard && <label>{t('project.transferCards')}
          <select value={destination} required={affected > 0} onChange={e => choose(e.target.value)}>
            <option value="">{t('project.chooseColumn')}</option>
            {columns.filter(c => c.id !== selected.id).map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}
          </select>
        </label>}
        {!!affected && !props.moveCard && <p>{t('project.needMove')}</p>}
      </> : <label>{t(selected ? 'project.renameColumn' : 'project.addColumn')}
        <input key={selected?.id ?? 'new'} autoFocus required maxLength={48} value={name}
          placeholder={t('project.columnName')} onChange={e => setName(e.target.value)}/>
      </label>}
      {!removing && duplicate && <p>{t('project.duplicateColumn')}</p>}
      {failed && <p role="alert">{t('project.columnFailed')}</p>}
      <div className="tc-actions">
        <button type="button" onClick={() => edit(undefined)}>{t('common.cancel')}</button>
        <button className={removing ? 'tc-delete-confirm' : 'tc-primary'}
          disabled={removing ? !!affected && !destination : duplicate || !name.trim()}>
          {t(removing ? 'project.deleteColumn' : 'common.save')}
        </button>
      </div>
    </form>}
    {archived ? <>
      <p className="tc-archive-info">{t('project.archiveInfo')}</p>
      {archive.length ? <div className="tc-archive-grid">{archive.map(card)}</div> :
        <p className="tc-board-empty">{t('project.archiveEmpty')}</p>}
    </> : <div className="tc-lanes" ref={lanes}>
      {columns.map(col => {
        const cards = matches.filter(a => !a.board_archived && a.board_stage === col.id)
        return <section key={col.id} data-stage={col.id} data-target={target === col.id}
          onDragOver={e => {
            if (dragging && moveCard) {
              e.preventDefault()
              highlight(col.id)
              const panel = lanes.current
              if (panel) {
                const bounds = panel.getBoundingClientRect()
                if (e.clientX > bounds.right - 42) panel.scrollLeft += 32
                if (e.clientX < bounds.left + 42) panel.scrollLeft -= 32
              }
            }
          }}
          onDrop={e => {
            if (!dragging || !moveCard) return
            e.preventDefault()
            moveCard(dragging, col.id)
            drag(undefined)
            highlight(undefined)
          }}>
          <div className="tc-lane-title">
            <strong title={label(col)}>{label(col)}</strong><small>{cards.length}</small>
            {props.renameColumn && <button title={t('project.renameColumn')} aria-label={t('project.renameColumn') + ' · ' + label(col)}
              onClick={() => begin({ type: 'rename', column: col })}><Pencil/></button>}
            {props.deleteColumn && columns.length > 1 && <button title={t('project.deleteColumn')}
              aria-label={t('project.deleteColumn') + ' · ' + label(col)}
              onClick={() => begin({ type: 'remove', column: col })}><Trash2/></button>}
          </div>
          {cards.map(card)}
          {!cards.length && <div className="tc-board-empty">{t(query ? 'project.noMatches' : 'project.emptyColumn')}</div>}
        </section>
      })}
    </div>}
  </div>
}
