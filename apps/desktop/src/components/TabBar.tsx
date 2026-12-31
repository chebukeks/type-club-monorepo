/**
 * TabBar.tsx — Панель вкладок открытых файлов.
 * Поддерживает Drag & Drop для изменения порядка (#35).
 */
import { useState, useRef, useLayoutEffect } from 'react'
import { outsideTabBar } from '../utils/tabTransfer'
import { SyncIndicator } from './SyncIndicator'
import { FolderKanban } from 'lucide-react'
import { useEditorPanels } from '../context/EditorContext'

export function TabBar() {
  const { state, dispatch, closeTab, moveTab, t } = useEditorPanels()
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const press = useRef<{ x: number, y: number, id: string } | null>(null)

  const preview = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = strip.current
    if (!row) return
    const reveal = () => row.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [state.activeTabId, state.tabs.length])

  // WebView2 can intercept native drag events for file drops.
  const targetIndex = (event: React.PointerEvent) => {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-tab-index]')
    return target && strip.current?.contains(target) ? Number(target.dataset.tabIndex) : null
  }

  const resetDrag = () => {
    press.current = null
    if (preview.current) preview.current.hidden = true
    setDragIndex(null)
    setDropIndex(null)
  }

  useLayoutEffect(() => {
    if (dragIndex === null) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') resetDrag()
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [dragIndex])

  if (state.tabs.length === 0) return null

  return (
    <div ref={strip} onWheel={event => {
      if (!event.ctrlKey && !event.deltaX && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY
    }} className="workspace-tabs flex items-center h-[36px] overflow-x-auto overflow-y-hidden shrink-0 select-none" style={{ paddingLeft: '10px', paddingRight: '10px', gap: '6px' }}>
      <div ref={preview} hidden aria-hidden="true"
        className="fixed top-0 left-0 z-50 pointer-events-none max-w-[220px] truncate rounded-lg border border-[var(--accent)] bg-[var(--bg-base)] px-3 py-1 text-[13px] text-[var(--text-primary)] shadow-lg" />
      {state.tabs.map((tab, index) => {
        const isActive = tab.id === state.activeTabId
        const isDropTarget = dropIndex === index && dragIndex !== null && dragIndex !== index

        return (
          <div
            key={tab.id}
            aria-current={isActive || undefined}
            data-tab-index={index}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest('button')) return
              if (preview.current) preview.current.textContent = tab.fileName
              press.current = { x: event.clientX, y: event.clientY, id: tab.id }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              const start = press.current
              if (!start || start.id !== tab.id || !event.isPrimary) return
              if (dragIndex === null && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return
              if (preview.current && strip.current) {
                const { clientX: x, clientY: y } = event
                preview.current.hidden = !outsideTabBar(strip.current.getBoundingClientRect(), x, y)
                preview.current.style.transform = `translate(${x + 12}px, ${y + 12}px)`
              }
              setDragIndex(index)
              setDropIndex(targetIndex(event))
            }}
            onPointerUp={event => {
              if (press.current?.id !== tab.id || !event.isPrimary) return
              const toIndex = targetIndex(event)
              if (dragIndex !== null && toIndex !== null && index !== toIndex) {
                dispatch({ type: 'REORDER_TABS', payload: { fromIndex: index, toIndex } })
              } else if (dragIndex !== null && strip.current &&
                outsideTabBar(strip.current.getBoundingClientRect(), event.clientX, event.clientY)) {
                void moveTab(tab.id)
              }
              resetDrag()
            }}
            onLostPointerCapture={resetDrag}
            onClick={() => dispatch({ type: 'SET_ACTIVE_TAB', payload: { tabId: tab.id } })}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                e.stopPropagation()
                closeTab(tab.id)
              }
            }}
            className={`workspace-tab group flex items-center cursor-pointer transition-colors min-w-[156px] max-w-[220px] rounded-lg font-medium ${
              isActive
                ? 'bg-[var(--bg-base)] text-[var(--text-primary)] shadow-xs border border-[var(--border-default)]'
                : 'text-[var(--text-dim)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] border border-transparent'
            }`}
            style={{
              touchAction: 'none',
              height: 'min(30px, 100%)',
              opacity: dragIndex === index ? 0.4 : 1,
              paddingBlock: '2px',
              paddingLeft: '14px',
              paddingRight: '10px',
              gap: '7px',
              borderLeftWidth: isDropTarget ? '2px' : '0px',
              borderLeftColor: isDropTarget ? 'var(--accent)' : 'transparent',
              borderLeftStyle: 'solid',
            }}
          >
            {tab.projectId ? <FolderKanban size={15} className="shrink-0 text-[var(--accent)]"/> : tab.articleId ? (
              <span
                className={`inline-flex items-center justify-center flex-shrink-0 transition-colors ${
                  isActive
                    ? state.collabStatus === 'connected'
                      ? 'text-emerald-500 opacity-100'
                      : state.collabStatus === 'connecting'
                        ? 'text-amber-500 opacity-100 animate-pulse'
                        : state.collabStatus === 'disconnected'
                          ? 'text-[var(--text-danger)] opacity-100'
                          : 'opacity-50 text-[var(--text-dim)]'
                    : 'opacity-50 text-[var(--text-dim)]'
                }`}
                title={
                  isActive
                    ? state.collabStatus === 'connected'
                      ? t('collab.statusConnected')
                      : state.collabStatus === 'connecting'
                        ? t('collab.statusConnecting')
                        : state.collabStatus === 'disconnected'
                          ? t('collab.statusDisconnected')
                          : t('publish.collabBtn')
                    : t('publish.collabBtn')
                }
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="2" y1="12" x2="22" y2="12" />
                  <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
                </svg>
              </span>
            ) : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-shrink-0 opacity-50">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            )}
            {!tab.projectId && !tab.articleId && import.meta.env.VITE_FILE_SYNC === 'true' && <SyncIndicator path={tab.filePath} tab/>}
            <span className="text-[13px] truncate">{tab.fileName}</span>
            {((!state.autosave && tab.isModified) || (tab.filePath === '__draft__' && tab.isModified)) && (
              <span className="w-2 h-2 rounded-full bg-[var(--accent)] flex-shrink-0" />
            )}
            <button
              onClick={(e) => {
                e.stopPropagation()
                if (e.altKey) {
                  // Alt+Click — закрыть все вкладки кроме текущей
                  dispatch({ type: 'CLOSE_OTHER_TABS', payload: { tabId: tab.id } })
                } else {
                  // Обычный клик — закрыть эту вкладку (с проверкой несохранённых)
                  closeTab(tab.id)
                }
              }}
              className="flex items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:bg-[var(--bg-active)] transition-all flex-shrink-0 -mr-1"
              style={{ marginLeft: 'auto', width: '22px', height: '22px' }}
              title={t('titlebar.tabCloseOthers')}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5">
                <line x1="2" y1="2" x2="8" y2="8" />
                <line x1="8" y1="2" x2="2" y2="8" />
              </svg>
            </button>
          </div>
        )
      })}
    </div>
  )
}
