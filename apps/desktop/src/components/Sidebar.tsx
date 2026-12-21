import { useArticleSearch } from '../hooks/useArticleSearch'
import { api } from '../api'
import { SyncIndicator } from './SyncIndicator'
import { ArticleTrash, ContextPopup } from '@type-club/editor'
import { SidebarRows } from './SidebarRows'
import { folderOpen, sidebarRows } from '../utils/sidebarRows'
import { memo, useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useEditor } from '../context/EditorContext'
import { useOnlineProjects } from './OnlineProjects'
import { useDesktopSync, SyncMenu, SyncDelete } from './SyncCenter'
import { config } from '../config'
import { useAuth } from '../context/AuthContext'
import type { FileEntry, TocItem } from '../types'
import type { ArticleListItem } from '../api'
import { Search, X, Pin } from 'lucide-react'
import { StatsToast } from './StatsToast'

const articleRoleFilters = [
  ['author', 'sidebar.author'],
  ['co_author', 'sidebar.coAuthor'],
  ['editor', 'sidebar.advisor'],
] as const

const SIDEBAR_MOVE_TYPE = 'application/x-type-club-sidebar-move'
const PINNED_LOCAL_TYPE = 'application/x-type-club-pinned-local'
let sidebarFileDrag: { path: string } | null = null

function startSidebarFileDrag(e: React.DragEvent, path: string) {
  e.preventDefault()
  e.stopPropagation()
  const drag = { path }
  sidebarFileDrag = drag

  const clear = () => {
    if (sidebarFileDrag === drag) sidebarFileDrag = null
  }
  void window.api.startFileDrag(path).then(started => {
    if (!started) clear()
    // On Windows and Linux startDrag returns after the native drag loop.
    else if (window.api.platform !== 'darwin') setTimeout(clear, 150)
  }).catch(clear)
}

function getSidebarDropEffect(data: DataTransfer): 'move' | 'copy' | null {
  if (data.types.includes(SIDEBAR_MOVE_TYPE)) return 'move'
  if (sidebarFileDrag && data.types.includes('Files')) return 'copy'
  return null
}

function getSidebarFileDropPath(data: DataTransfer): string | null {
  if (!sidebarFileDrag || data.files.length !== 1) return null
  return matchSidebarDrag(window.api.getPathForFile(data.files[0]))
}

function matchSidebarDrag(droppedPath: string): string | null {
  if (!sidebarFileDrag) return null
  const normalize = (path: string) => {
    const portable = path.replace(/\\/g, '/')
    return window.api.platform === 'win32' ? portable.toLowerCase() : portable
  }
  return normalize(droppedPath) === normalize(sidebarFileDrag.path) ? sidebarFileDrag.path : null
}

function getSidebarDropPath(data: DataTransfer): string | null {
  return data.getData(SIDEBAR_MOVE_TYPE) || getSidebarFileDropPath(data)
}

export function Sidebar({ width }: { width: number }) {
  const { user } = useAuth()
  const {
    state,
    dispatch,
    openFolder,
    openFile,
    createFile,
    createFolder,
    startCreating,
    setActiveExplorerPath,
    refreshFileTree,
    setShowEmptyFolders,
    startRenaming,
    renameItem,
    deleteItem,
    showInExplorer,
    moveItem,
    setSidebarMode,
    fetchOnlineArticles,
    openOnlineArticle,
    deleteOnlineArticle,
    confirmDelete,
    renameOnlineArticle,
    duplicateOnlineArticle,
    pinLocalPath,
    unpinLocalPath,
    reorderPinnedLocalPaths,
    pinOnlineArticle,
    unpinOnlineArticle,
    reorderPinnedOnlineArticles,
    createOnlineArticle,
    t,
  } = useEditor()
  const [copied, setCopied] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedRoles, setSelectedRoles] = useState<('author' | 'co_author' | 'editor')[]>(['author', 'co_author', 'editor'])

  const toggleRoleFilter = (role: 'author' | 'co_author' | 'editor') => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    )
  }

  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [pinnedExpanded, setPinnedExpanded] = useState<Record<string, Record<string, boolean>>>({})
  const [isPinnedLocalCollapsed, setIsPinnedLocalCollapsed] = useState(false)
  const [isPinnedOnlineCollapsed, setIsPinnedOnlineCollapsed] = useState(false)

  useEffect(() => {
    window.api.storeGet('expandedFolders').then((saved) => {
      if (saved && typeof saved === 'object') {
        setExpandedFolders(saved as Record<string, boolean>)
      }
    }).catch(() => {})
    window.api.storeGet('isPinnedLocalCollapsed').then((val) => {
      if (typeof val === 'boolean') setIsPinnedLocalCollapsed(val)
    }).catch(() => {})
    window.api.storeGet('isPinnedOnlineCollapsed').then((val) => {
      if (typeof val === 'boolean') setIsPinnedOnlineCollapsed(val)
    }).catch(() => {})
  }, [])

  const toggleFolderExpanded = useCallback((path: string, defaultOpen: boolean) => {
    setExpandedFolders((prev) => {
      const currentIsOpen = prev[path] ?? defaultOpen
      const next = { ...prev, [path]: !currentIsOpen }
      window.api.storeSet('expandedFolders', next).catch(() => {})
      return next
    })
  }, [])

  const isOnline = Boolean(user) && state.sidebarMode === 'online'

  useEffect(() => {
    if (isOnline || !state.folderPath) return
    const root = state.folderPath
    const handleNativeDrop = (event: Event) => {
      const { files, x, y } = (event as CustomEvent<{ files: string[], x: number, y: number }>).detail
      const source = files.length === 1 && matchSidebarDrag(files[0])
      if (!source) return
      const row = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio)
        ?.closest<HTMLElement>('[data-sidebar-pin], [data-sidebar-folder], [data-sidebar-file], [data-sidebar-root]')
      if (!row?.closest('[data-sidebar-root]')) return
      event.preventDefault()
      sidebarFileDrag = null
      const pin = row.closest<HTMLElement>('[data-sidebar-pin]')
      if (pin) {
        const from = state.pinnedLocalPaths.indexOf(source)
        const to = Number(pin.dataset.sidebarPin)
        if (from >= 0 && from !== to) {
          const next = [...state.pinnedLocalPaths]
          next.splice(from, 1)
          next.splice(to, 0, source)
          reorderPinnedLocalPaths(next)
        }
        return
      }
      const file = row.dataset.sidebarFile
      const target = row.dataset.sidebarFolder ?? (file ? window.api.dirname(file) : root)
      void moveItem(source, target)
    }
    window.addEventListener('sidebar-file-drop', handleNativeDrop)
    return () => window.removeEventListener('sidebar-file-drop', handleNativeDrop)
  }, [isOnline, state.folderPath, state.pinnedLocalPaths, moveItem, reorderPinnedLocalPaths])

  const viewport = useRef<HTMLDivElement>(null)
  const isLocalSearching = !isOnline && searchQuery.trim() !== ''
  const rows = useMemo(() => sidebarRows(
    state.fileTree, expandedFolders, state.showEmptyFolders, searchQuery,
  ), [state.fileTree, expandedFolders, state.showEmptyFolders, searchQuery])

  const controller = useDesktopSync()
  const projects = useOnlineProjects(isOnline ? user?.id : undefined)
  const searching = isOnline && !!searchQuery.trim()
  const lookup = useArticleSearch(searching, searchQuery, user?.id)
  const visible = (article: ArticleListItem) => {
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      if (!article.title.toLowerCase().includes(q)) return false
    }

    if (selectedRoles.length === 0) return false
    if (selectedRoles.length === 3) return true

    const articleRoles = article.my_roles && article.my_roles.length > 0
      ? article.my_roles
      : (user && article.author_nickname === user.nickname ? ['author'] : ['author'])

    return articleRoles.some((r) => selectedRoles.includes(r as any))
  }
  const filteredOnlineArticles = (searching ? lookup.results : state.onlineArticles).filter(visible)
  const renderArticle = (article: ArticleListItem) => (
    <OnlineArticleItem
      key={article.id}
      article={article}
      activeTabArticleId={activeTab?.articleId}
      activeToc={activeTab?.articleId === article.id ? state.activeToc : []}
      onOpen={() => openOnlineArticle(article.id)}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setOnlineMenu({ x: e.clientX, y: e.clientY, article })
      }}
      onRename={(title) => renameOnlineArticle(article.id, title)}
    />
  )

  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const copyFile = useCallback(async (filePath: string) => {
    try {
      if (!await window.api.copyFileToClipboard(filePath)) throw new Error('Clipboard write failed')
    } catch (err) {
      console.error('Failed to copy file:', err)
      window.alert(t('sidebar.copyFileError'))
    }
  }, [t])
  const [contextMenu, setContextMenu] = useState<{ x: number, y: number, path: string, type: 'file' | 'folder', name: string } | null>(null)
  const [onlineMenu, setOnlineMenu] = useState<{ x: number, y: number, article: ArticleListItem } | null>(null)

  const [savedCtxMenu, setSavedCtxMenu] = useState<typeof contextMenu>(null)
  const [savedOnlineMenu, setSavedOnlineMenu] = useState<typeof onlineMenu>(null)
  const [contextMenuMounted, setContextMenuMounted] = useState(false)
  const [onlineMenuMounted, setOnlineMenuMounted] = useState(false)

  useEffect(() => {
    if (isOnline) return
    setOnlineMenu(null)
    setSavedOnlineMenu(null)
    setContextMenu(menu => menu?.path === '__online_empty__' ? null : menu)
    setSavedCtxMenu(menu => menu?.path === '__online_empty__' ? null : menu)
  }, [isOnline])

  useEffect(() => {
    if (contextMenu) {
      setSavedCtxMenu(contextMenu)
      setContextMenuMounted(true)
    } else {
      const timer = setTimeout(() => setContextMenuMounted(false), 100)
      return () => clearTimeout(timer)
    }
  }, [contextMenu])

  useEffect(() => {
    if (onlineMenu) {
      setSavedOnlineMenu(onlineMenu)
      setOnlineMenuMounted(true)
    } else {
      const timer = setTimeout(() => setOnlineMenuMounted(false), 100)
      return () => clearTimeout(timer)
    }
  }, [onlineMenu])

  useEffect(() => {
    const handleGlobalClick = (event: Event) => {
      if (event.type === 'scroll' && event.target instanceof Element && event.target.closest('[data-file-menu]')) return
      setContextMenu(null)
      setOnlineMenu(null)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') handleGlobalClick(event) }
    if (contextMenu || onlineMenu) {
      document.addEventListener('click', handleGlobalClick)
      document.addEventListener('keydown', escape)
      window.addEventListener('scroll', handleGlobalClick, true)
    }
    return () => {
      document.removeEventListener('click', handleGlobalClick)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', handleGlobalClick, true)
    }
  }, [contextMenu, onlineMenu])

  // Сброс выбранного файла при клике вне элементов файлов
  useEffect(() => {
    const handleGlobalMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target?.closest('[data-sidebar-file]')) {
        setSelectedFilePath(null)
      }
    }
    window.addEventListener('mousedown', handleGlobalMouseDown)
    return () => window.removeEventListener('mousedown', handleGlobalMouseDown)
  }, [])

  useEffect(() => {
    const clearFileDrag = () => { sidebarFileDrag = null }
    const clearAfterDrop = () => {
      const drag = sidebarFileDrag
      setTimeout(() => {
        if (sidebarFileDrag === drag) clearFileDrag()
      }, 0)
    }
    const clearAfterPointerReturn = (e: MouseEvent) => {
      if (e.buttons === 0) clearFileDrag()
    }
    window.addEventListener('pointerdown', clearFileDrag, true)
    window.addEventListener('mousemove', clearAfterPointerReturn, true)
    window.addEventListener('drop', clearAfterDrop, true)
    return () => {
      window.removeEventListener('pointerdown', clearFileDrag, true)
      window.removeEventListener('mousemove', clearAfterPointerReturn, true)
      window.removeEventListener('drop', clearAfterDrop, true)
      clearFileDrag()
    }
  }, [])

  // Копирование файла целиком по Ctrl+C, если после выбора файла не было других кликов
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C' || e.key === 'с' || e.key === 'С')) {
        // Если в документе или полях ввода есть выделенный текст, не перехватываем
        const selection = window.getSelection()?.toString()
        if (selection && selection.length > 0) return
        const activeTag = document.activeElement?.tagName.toLowerCase()
        if (activeTag === 'input' || activeTag === 'textarea') return

        if (selectedFilePath) {
          e.preventDefault()
          await copyFile(selectedFilePath)
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedFilePath, copyFile])

  const handleContextMenu = useCallback((e: React.MouseEvent, path: string, type: 'file' | 'folder', name: string) => {
    e.preventDefault()
    e.stopPropagation()
    if (type === 'file') {
      setSelectedFilePath(path)
    }
    setContextMenu({ x: e.clientX, y: e.clientY, path, type, name })
  }, [])

  const normalizePath = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

  const findEntryByPath = (nodes: FileEntry[], targetPath: string): FileEntry | null => {
    const targetNorm = normalizePath(targetPath)
    for (const node of nodes) {
      if (normalizePath(node.path) === targetNorm) return node
      if (node.isDirectory && node.children) {
        const found = findEntryByPath(node.children, targetPath)
        if (found) return found
      }
    }
    return null
  }

  const resolveFileEntry = (path: string): FileEntry => {
    const found = findEntryByPath(state.fileTree, path)
    if (found) return found
    const sep = path.includes('/') ? '/' : '\\'
    const name = path.substring(path.lastIndexOf(sep) + 1) || path
    const isDir = !name.includes('.')
    return { name, path, isDirectory: isDir }
  }

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId)
  const onFileClick = useCallback((filePath: string, fileName: string) => {
    setSelectedFilePath(filePath)
    void openFile(filePath, fileName)
  }, [openFile])
  // Keep the editor context out of each row. Only the active file needs its outline.
  const rowProps = (entry: FileEntry) => ({
    entry, dispatch, createFile, createFolder, setActiveExplorerPath, renameItem, moveItem,
    onFileClick, onContextMenu: handleContextMenu, toggleFolderExpanded, expandedFolders,
    isActiveFile: !entry.isDirectory && entry.path === activeTab?.filePath,
    isFolderActive: entry.isDirectory && entry.path === state.activeExplorerPath,
    activeToc: entry.path === activeTab?.filePath && state.tocLayoutMode === 'separate'
      ? state.activeToc : undefined,
    creating: state.creating?.targetPath === entry.path ? state.creating : null,
    isRenaming: state.renaming?.path === entry.path,
  })
  const onlineUsername = user?.nickname || 'username'
  return (
    <div style={{ width: `${width}px`, minWidth: '140px', maxWidth: '500px' }} className="workspace-sidebar flex flex-col h-full flex-shrink-0 select-none">
      <div
        className="flex shrink-0 items-center gap-1"
        style={{ height: '36px', paddingLeft: '12px', paddingRight: '6px' }}
      >
        <span
          className="min-w-0 flex-1 text-[11px] font-semibold uppercase tracking-widest text-[var(--text-dim)] truncate cursor-pointer select-none"
          title={isOnline ? 'Type Club' : (state.folderPath || t('sidebar.explorer'))}
          onClick={() => {
            if (!isOnline && state.folderPath) {
              navigator.clipboard.writeText(state.folderPath)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }
          }}
        >
          {copied ? t('common.copied') : (
            isOnline ? 'Type Club' : (state.folderPath ? state.folderPath.replace(/^.*[\\/]/, '') : t('sidebar.explorer'))
          )}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {isOnline && user && <>
            {projects.create}
            <ArticleTrash desktop key={user.id} api={api} t={t} refresh={async () => { projects.reload(); await fetchOnlineArticles() }} />
          </>}
          {user && (
            <button
              onClick={() => setSidebarMode(isOnline ? 'local' : 'online')}
              className="sidebar-icon-button" aria-pressed={isOnline}
              title={isOnline ? t('sidebar.localFiles') : t('sidebar.onlineArticles')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="2" y1="12" x2="22" y2="12" />
                <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
              </svg>
            </button>
          )}

              <button
                onClick={() => setShowEmptyFolders(!state.showEmptyFolders)}
                className="sidebar-icon-button"
                title={state.showEmptyFolders ? t('sidebar.hideEmptyFolders') : t('sidebar.showEmptyFolders')}
              >
                {state.showEmptyFolders ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-eye">
                    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-eye-off">
                    <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" /><line x1="2" x2="22" y1="2" y2="22" />
                  </svg>
                )}
              </button>
          {!isOnline && (
            <>


              <button
                onClick={refreshFileTree}
                className="sidebar-icon-button"
                title={t('common.refresh')}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-rotate-cw">
                  <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />
                </svg>
              </button>

              <button
                onClick={openFolder}
                className="sidebar-icon-button"
                title={t('sidebar.openFolder')}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-folder-open-icon lucide-folder-open">
                  <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
                </svg>
              </button>
            </>
          )}

          {isOnline && (
            <button
              onClick={fetchOnlineArticles}
              className="sidebar-icon-button"
              title={t('common.refresh')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0" style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div className="relative flex items-center">
          <Search size={13} className="absolute text-[var(--text-dim)] pointer-events-none" style={{ left: '10px' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isOnline ? t('sidebar.searchArticles') : t('sidebar.searchFiles')}
            style={{ paddingLeft: '30px', paddingRight: '28px', paddingTop: '6px', paddingBottom: '6px' }}
            className="w-full rounded-xl bg-[var(--bg-input)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)] transition-colors placeholder-[var(--text-dim)]"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute text-[var(--text-dim)] hover:text-[var(--text-primary)]"
              style={{ right: '8px', padding: '2px' }}
              title={t('sidebar.clearSearch')}
            >
              <X size={12} />
            </button>
          )}
        </div>

        {isOnline && (
          <div className="flex flex-wrap gap-1">
            {articleRoleFilters.map(([role, label]) => (
              <button
                key={role}
                type="button"
                aria-pressed={selectedRoles.includes(role)}
                onClick={() => toggleRoleFilter(role)}
                className="tc-role-filter"
              >
                {t(label)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Content */}
      <div ref={viewport} className="min-h-0 flex-1 overflow-y-auto py-2"
        data-sidebar-root={isOnline ? undefined : state.folderPath}
        onClick={(e) => { if (e.target === e.currentTarget) setActiveExplorerPath(null) }}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault()
            if (isOnline) {
              setOnlineMenu(null)
              // Empty space context menu for online — show at mouse position
              setContextMenu({ x: e.clientX, y: e.clientY, path: '__online_empty__', type: 'file', name: '' })
            } else if (state.folderPath) {
              setContextMenu({ x: e.clientX, y: e.clientY, path: '__empty__', type: 'folder', name: '' })
            }
          }
        }}
        onDragOver={isOnline ? undefined : (e) => {
          const effect = getSidebarDropEffect(e.dataTransfer)
          if (!effect) return
          e.preventDefault()
          e.dataTransfer.dropEffect = effect
        }}
        onDrop={isOnline ? undefined : (e) => {
          e.preventDefault()
          const sourcePath = getSidebarDropPath(e.dataTransfer)
          if (sourcePath && state.folderPath) moveItem(sourcePath, state.folderPath)
        }}
      >
        {isOnline ? (
          /* --- Online Articles --- */
          <div className="px-1">
            {state.creating && (
              <OnlineCreateInput
                onSubmit={async (name) => {
                  try {
                    await createOnlineArticle(name)
                  } catch (err) {
                    console.error('Failed to create online article:', err)
                  }
                  dispatch({ type: 'STOP_CREATING' })
                }}
                onCancel={() => dispatch({ type: 'STOP_CREATING' })}
              />
            )}

            {projects.tree(renderArticle, visible, searching)}
            {/* Pinned online articles */}
            {state.pinnedOnlineArticleIds.length > 0 && !searchQuery.trim() && (
              <div
                style={{
                  paddingLeft: '6px',
                  paddingRight: '6px',
                  marginBottom: '8px',
                  paddingBottom: '4px',
                  borderBottom: '1px solid var(--border-default)',
                }}
              >
                <div
                  onClick={() => {
                    setIsPinnedOnlineCollapsed((prev) => {
                      const next = !prev
                      window.api.storeSet('isPinnedOnlineCollapsed', next).catch(() => {})
                      return next
                    })
                  }}
                  className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-[var(--text-dim)] uppercase tracking-wider select-none cursor-pointer hover:text-[var(--text-primary)] rounded transition-colors"
                  style={{ marginBottom: '2px' }}
                >
                  <div className="flex items-center gap-1.5">
                    <Pin size={11} className="opacity-70 rotate-45" />
                    <span>{t('sidebar.pinned')}</span>
                    <span className="text-[10px] opacity-60">({state.pinnedOnlineArticleIds.length})</span>
                  </div>
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 12 12"
                    style={{
                      transform: isPinnedOnlineCollapsed ? 'rotate(90deg)' : 'rotate(0deg)',
                      transition: 'transform 0.15s',
                    }}
                    fill="currentColor"
                    className="opacity-70"
                  >
                    <path d="M2 4l4 4 4-4z" />
                  </svg>
                </div>
                {!isPinnedOnlineCollapsed && (
                  <div className="flex flex-col gap-0.5">
                    {state.pinnedOnlineArticleIds.map((articleId, idx) => {
                      const article = state.onlineArticles.find((a) => a.id === articleId)
                      if (!article) return null
                      return (
                        <div
                          key={`pinned-online-${article.id}`}
                          draggable
                          onDragStart={(e) => {
                            e.stopPropagation()
                            e.dataTransfer.setData('application/x-type-club-pinned-online', String(idx))
                            e.dataTransfer.effectAllowed = 'move'
                          }}
                          onDragOver={(e) => {
                            if (e.dataTransfer.types.includes('application/x-type-club-pinned-online')) {
                              e.preventDefault()
                              e.stopPropagation()
                              e.dataTransfer.dropEffect = 'move'
                            }
                          }}
                          onDrop={(e) => {
                            if (e.dataTransfer.types.includes('application/x-type-club-pinned-online')) {
                              e.preventDefault()
                              e.stopPropagation()
                              const fromIdx = Number(e.dataTransfer.getData('application/x-type-club-pinned-online'))
                              if (!isNaN(fromIdx) && fromIdx !== idx) {
                                const next = [...state.pinnedOnlineArticleIds]
                                const [item] = next.splice(fromIdx, 1)
                                next.splice(idx, 0, item)
                                reorderPinnedOnlineArticles(next)
                              }
                            }
                          }}
                        >
                          <OnlineArticleItem
                            article={article}
                            activeTabArticleId={activeTab?.articleId}
                            activeToc={activeTab?.articleId === article.id ? state.activeToc : []}
                            onOpen={() => openOnlineArticle(article.id)}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              setOnlineMenu({ x: e.clientX, y: e.clientY, article })
                            }}
                            onRename={(title) => renameOnlineArticle(article.id, title)}
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {searching && lookup.failed ? <button className="p-3" onClick={lookup.next}>{t('articles.loadError')} · {t('articles.retry')}</button>
            : searching && lookup.loading && !lookup.results.length ? <p className="p-3">{t('common.loading')}</p>
            : !searching && !projects.hasProjects && state.onlineArticles.length === 0 && !state.creating ? (
              <EmptyState
                isOnline
                onCreateArticle={() => startCreating('file')}
              />
            ) : filteredOnlineArticles.length === 0 && (searching || !projects.hasProjects) ? (
              <div style={{ padding: '16px', textAlign: 'center' }} className="text-xs text-[var(--text-dim)] italic">
                {t('sidebar.articlesNotFound')}
              </div>
            ) : (
              filteredOnlineArticles
                .filter((article) => searchQuery.trim() ? true : !state.pinnedOnlineArticleIds.includes(article.id))
                .filter(article => searching || !projects.ids.has(article.id))
                .map(renderArticle)
            )}
            {searching && lookup.more && !lookup.failed && <button className="p-3" disabled={lookup.loading} onClick={lookup.next}>{t('toolbar.more')}</button>}
          </div>
        ) : (
          /* --- Local Files --- */
          <>
            {isLocalSearching ? (
              rows.length === 0 ? (
                <div style={{ padding: '16px', textAlign: 'center' }} className="text-xs text-[var(--text-dim)] italic">
                  {t('sidebar.filesNotFound')}
                </div>
              ) : (
                <div style={{ padding: '4px 6px' }}>
                  <SidebarRows rows={rows} viewport={viewport}>{({ entry: file }) => (
                    <button type="button"
                      key={file.path}
                      data-sidebar-file={file.path}
                      draggable
                      onDragStart={(e) => startSidebarFileDrag(e, file.path)}
                      onClick={() => {
                        setSelectedFilePath(file.path)
                        openFile(file.path, file.name)
                      }}
                      onContextMenu={(e) => handleContextMenu(e, file.path, 'file', file.name)}
                      style={{ width: '100%', height: 30, padding: '6px 10px', display: 'flex', alignItems: 'center', gap: '8px' }}
                      className={`rounded text-xs cursor-pointer hover:bg-[var(--bg-hover)] ${
                        activeTab?.filePath === file.path ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium' : 'text-[var(--text-primary)]'
                      }`}
                      title={`${file.name}\n${file.path}`}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                      <span className="truncate">{file.name}</span>
                      {import.meta.env.VITE_FILE_SYNC === 'true' && <SyncIndicator path={file.path}/>}
                    </button>
                  )}</SidebarRows>
                </div>
              )
            ) : rows.length === 0 && !state.creating ? (
              <div className="px-1 min-h-full flex flex-col">
                {state.tocLayoutMode === 'separate' && activeTab?.filePath === '__draft__' && state.activeToc && state.activeToc.length > 0 && (
                  <DraftTocSidebarItem
                    title={activeTab.fileName || 'Без названия'}
                    activeToc={state.activeToc}
                    t={t}
                  />
                )}
                <EmptyState 
                  onOpenFolder={openFolder} 
                  isFolderOpen={!!state.folderPath} 
                  onCreateFile={() => startCreating('file')} 
                />
              </div>
            ) : (
              <div className="px-1" onClick={(e) => {
                if (e.target === e.currentTarget) setActiveExplorerPath(null)
              }}>
                {state.tocLayoutMode === 'separate' && activeTab?.filePath === '__draft__' && state.activeToc && state.activeToc.length > 0 && (
                  <DraftTocSidebarItem
                    title={activeTab.fileName || 'Без названия'}
                    activeToc={state.activeToc}
                    t={t}
                  />
                )}
                {/* Pinned local items */}
                {state.pinnedLocalPaths.length > 0 && !isLocalSearching && (
                  <div
                    style={{
                      paddingLeft: '6px',
                      paddingRight: '6px',
                      marginBottom: '8px',
                      paddingBottom: '4px',
                      borderBottom: '1px solid var(--border-default)',
                    }}
                  >
                    <div
                      onClick={() => {
                        setIsPinnedLocalCollapsed((prev) => {
                          const next = !prev
                          window.api.storeSet('isPinnedLocalCollapsed', next).catch(() => {})
                          return next
                        })
                      }}
                      className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-[var(--text-dim)] uppercase tracking-wider select-none cursor-pointer hover:text-[var(--text-primary)] rounded transition-colors"
                      style={{ marginBottom: '2px' }}
                    >
                      <div className="flex items-center gap-1.5">
                        <Pin size={11} className="opacity-70 rotate-45" />
                        <span>{t('sidebar.pinned')}</span>
                        <span className="text-[10px] opacity-60">({state.pinnedLocalPaths.length})</span>
                      </div>
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 12 12"
                        style={{
                          transform: isPinnedLocalCollapsed ? 'rotate(90deg)' : 'rotate(0deg)',
                          transition: 'transform 0.15s',
                        }}
                        fill="currentColor"
                        className="opacity-70"
                      >
                        <path d="M2 4l4 4 4-4z" />
                      </svg>
                    </div>
                    {!isPinnedLocalCollapsed && (
                      <div className="flex flex-col gap-0.5">
                        {state.pinnedLocalPaths.map((pinnedPath, idx) => {
                          const entry = resolveFileEntry(pinnedPath)
                          const expanded = pinnedExpanded[pinnedPath] ?? { [entry.path]: false }
                          const pinnedRows = sidebarRows([entry], expanded, true, '')
                          const togglePinned = (path: string, defaultOpen: boolean) => {
                            setPinnedExpanded(prev => {
                              const current = prev[pinnedPath] ?? expanded
                              return { ...prev, [pinnedPath]: {
                                ...current, [path]: !(current[path] ?? defaultOpen),
                              } }
                            })
                          }
                          return (
                            <div
                              key={`pinned-local-${pinnedPath}`}
                              data-sidebar-pin={idx}
                              draggable
                              onDragStart={(e) => {
                                if (!entry.isDirectory) {
                                  startSidebarFileDrag(e, entry.path)
                                  return
                                }
                                e.stopPropagation()
                                e.dataTransfer.setData(PINNED_LOCAL_TYPE, String(idx))
                                e.dataTransfer.effectAllowed = 'move'
                              }}
                              onDragOver={(e) => {
                                const isPinnedMove = e.dataTransfer.types.includes(PINNED_LOCAL_TYPE)
                                const isFileDrag = sidebarFileDrag && state.pinnedLocalPaths.includes(sidebarFileDrag.path) && e.dataTransfer.types.includes('Files')
                                if (isPinnedMove || isFileDrag) {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  e.dataTransfer.dropEffect = isPinnedMove ? 'move' : 'copy'
                                }
                              }}
                              onDrop={(e) => {
                                const fromIdx = e.dataTransfer.types.includes(PINNED_LOCAL_TYPE)
                                  ? Number(e.dataTransfer.getData(PINNED_LOCAL_TYPE))
                                  : state.pinnedLocalPaths.indexOf(getSidebarFileDropPath(e.dataTransfer) || '')
                                if (!Number.isInteger(fromIdx) || fromIdx < 0 || fromIdx >= state.pinnedLocalPaths.length) return
                                e.preventDefault()
                                e.stopPropagation()
                                if (fromIdx === idx) return
                                const next = [...state.pinnedLocalPaths]
                                const [item] = next.splice(fromIdx, 1)
                                next.splice(idx, 0, item)
                                reorderPinnedLocalPaths(next)
                              }}
                            >
                              {pinnedRows.map(({ entry: item, depth }) => (
                                <FileTreeItem key={item.path} {...rowProps(item)} depth={depth}
                                  expandedFolders={expanded} toggleFolderExpanded={togglePinned}
                                  isPinned={depth === 0} />
                              ))}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
                {state.creating && state.creating.targetPath === state.folderPath && (
                  <InlineCreateInput
                    type={state.creating.type}
                    depth={0}
                    onSubmit={(name) => {
                      if (state.creating?.type === 'file') createFile(name, state.folderPath!)
                      else createFolder(name, state.folderPath!)
                    }}
                    onCancel={() => dispatch({ type: 'STOP_CREATING' })}
                  />
                )}
                <SidebarRows rows={rows} viewport={viewport}
                  keep={[activeTab?.filePath, state.creating?.targetPath, state.renaming?.path]}
                >
                  {({ entry, depth }) => (
                    <FileTreeItem key={entry.path} {...rowProps(entry)} depth={depth} />
                  )}
                </SidebarRows>
              </div>
            )}
          </>
        )}
      </div>

      {state.showStats && state.statsLayoutMode === 'sidebar' && (
        <StatsToast mode="sidebar" sidebarWidth={width} />
      )}

      {/* Context menu — local */}
      {contextMenuMounted && (contextMenu || savedCtxMenu) && (() => {
        const menu = contextMenu || savedCtxMenu!
        const link = controller?.sync.links.find(item => item.path === menu.path)
        return (
          <ContextPopup data-file-menu
            className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-0.5 flex flex-col text-[12px] text-[var(--text-secondary)] ${
              contextMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
            }`}
            style={{ top: menu.y, left: menu.x, minWidth: '150px' }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {menu.path === '__empty__' ? (
              <>
                {state.folderPath && controller && import.meta.env.VITE_PROJECT_SYNC === 'true' &&
                  <button className="menu-item enabled" onClick={() => {
                    setContextMenu(null)
                    controller?.request({ root: state.folderPath! })
                  }}>{t('fileSync.linkFolder')}</button>}
                <button className="menu-item enabled" onClick={() => { startCreating('file'); setContextMenu(null) }}>
                  {t('menu.file.newFile')}
                </button>
                <button className="menu-item enabled" onClick={() => { startCreating('folder'); setContextMenu(null) }}>
                  {t('menu.file.newFolder')}
                </button>
              </>
            ) : menu.path === '__online_empty__' ? (<>
              <button className="menu-item enabled" onClick={() => { projects.startCreating(); setContextMenu(null) }}>
                {t('project.createProject')}
              </button>
              <button className="menu-item enabled" onClick={() => { startCreating('file'); setContextMenu(null) }}>
                {t('sidebar.newArticle')}
              </button>
            </>) : menu.type === 'folder' ? (
              <>
                {controller && import.meta.env.VITE_PROJECT_SYNC === 'true' &&
                  <button className="menu-item enabled" onClick={() => {
                    setContextMenu(null)
                    controller?.request({ root: menu.path })
                  }}>{t('fileSync.linkFolder')}</button>}
                <button className="menu-item enabled" onClick={() => {
                  startCreating('file', menu.path)
                  setContextMenu(null)
                }}>
                  {t('sidebar.newFileHere')}
                </button>
                <button className="menu-item enabled" onClick={() => {
                  startCreating('folder', menu.path)
                  setContextMenu(null)
                }}>
                  {t('sidebar.newFolderHere')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" onClick={() => { startRenaming(menu.path, menu.type); setContextMenu(null) }}>
                  {t('sidebar.rename')}
                </button>
                <button className="menu-item enabled" onClick={() => {
                  navigator.clipboard.writeText(menu.path)
                  setContextMenu(null)
                }}>
                  {t('sidebar.copyPath')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" onClick={() => {
                  const isPinned = state.pinnedLocalPaths.some(p => normalizePath(p) === normalizePath(menu.path))
                  if (isPinned) unpinLocalPath(menu.path)
                  else pinLocalPath(menu.path)
                  setContextMenu(null)
                }}>
                  {state.pinnedLocalPaths.some(p => normalizePath(p) === normalizePath(menu.path)) ? t('sidebar.unpin') : t('sidebar.pin')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" style={{ color: 'var(--text-danger)' }} onClick={() => { deleteItem(menu.path, menu.type, menu.name); setContextMenu(null) }}>
                  {t('common.delete')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" onClick={() => { showInExplorer(menu.path); setContextMenu(null) }}>
                  {t('sidebar.showInExplorer')}
                </button>
              </>
            ) : (
              <>
                {link ? <SyncMenu from="local" link={link} dismiss={() => setContextMenu(null)}/> : controller && /\.(md|markdown)$/i.test(menu.name) &&
                  <button className="menu-item enabled" onClick={async () => {
                    setContextMenu(null)
                    await openFile(menu.path, menu.name)
                    controller?.request({ path: menu.path })
                  }}>{t('fileSync.linkArticle')}</button>}
                <button className="menu-item enabled" onClick={async () => {
                  setContextMenu(null)
                  await copyFile(menu.path)
                }}>
                  {t('sidebar.copyContent')}
                </button>
                <button className="menu-item enabled" onClick={async () => {
                  try {
                    const content = await window.api.readFile(menu.path)
                    const sep = menu.path.includes('/') ? '/' : '\\'
                    const ext = menu.name.includes('.') ? menu.name.substring(menu.name.lastIndexOf('.')) : ''
                    const baseName = ext ? menu.name.substring(0, menu.name.lastIndexOf('.')) : menu.name
                    const dir = menu.path.substring(0, menu.path.lastIndexOf(sep))
                    const copyPath = dir + sep + baseName + ' копия' + ext
                    await window.api.writeFile(copyPath, content)
                    refreshFileTree()
                  } catch (err) { console.error('Ошибка дублирования файла:', err) }
                  setContextMenu(null)
                }}>
                  {t('sidebar.duplicate')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                {(() => {
                  const sep = menu.path.includes('/') ? '/' : '\\'
                  const parentDir = menu.path.substring(0, menu.path.lastIndexOf(sep)) || state.folderPath
                  return (
                    <>
                      <button className="menu-item enabled" onClick={() => {
                        if (parentDir) startCreating('file', parentDir)
                        setContextMenu(null)
                      }}>
                        {t('sidebar.newFileHere')}
                      </button>
                      <button className="menu-item enabled" onClick={() => {
                        if (parentDir) startCreating('folder', parentDir)
                        setContextMenu(null)
                      }}>
                        {t('sidebar.newFolderHere')}
                      </button>
                    </>
                  )
                })()}
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" onClick={() => { startRenaming(menu.path, menu.type); setContextMenu(null) }}>
                  {t('sidebar.rename')}
                </button>
                <button className="menu-item enabled" onClick={() => {
                  navigator.clipboard.writeText(menu.path)
                  setContextMenu(null)
                }}>
                  {t('sidebar.copyPath')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" onClick={() => {
                  const isPinned = state.pinnedLocalPaths.some(p => normalizePath(p) === normalizePath(menu.path))
                  if (isPinned) unpinLocalPath(menu.path)
                  else pinLocalPath(menu.path)
                  setContextMenu(null)
                }}>
                  {state.pinnedLocalPaths.some(p => normalizePath(p) === normalizePath(menu.path)) ? t('sidebar.unpin') : t('sidebar.pin')}
                </button>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                {link ? <SyncDelete link={link} dismiss={() => setContextMenu(null)}/> :
                <button className="menu-item enabled" style={{ color: 'var(--text-danger)' }} onClick={() => { deleteItem(menu.path, menu.type, menu.name); setContextMenu(null) }}>
                  {t('common.delete')}
                </button>}
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" onClick={() => { showInExplorer(menu.path); setContextMenu(null) }}>
                  {t('sidebar.showInExplorer')}
                </button>
              </>
            )}
          </ContextPopup>
        )
      })()}

      {/* Context menu — online articles */}
      {isOnline && onlineMenuMounted && (onlineMenu || savedOnlineMenu) && (() => {
        const menu = onlineMenu || savedOnlineMenu!
        const link = controller?.sync.links.find(item => item.article === menu.article.id)
        const isAuthor = !menu.article.my_roles || menu.article.my_roles.includes('author')
        const isPinned = state.pinnedOnlineArticleIds.includes(menu.article.id)
        return (
          <ContextPopup data-file-menu
            className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-0.5 flex flex-col text-[12px] text-[var(--text-secondary)] ${
              onlineMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
            }`}
            style={{ top: menu.y, left: menu.x, minWidth: '150px' }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {link ? <SyncMenu from="online" link={link} dismiss={() => setOnlineMenu(null)}/> : controller &&
              <button className="menu-item enabled" disabled={!menu.article.can_download && !menu.article.my_roles?.includes('author')}
                onClick={async () => {
                  setOnlineMenu(null)
                  controller?.request({ article: menu.article.id, title: menu.article.title })
                }}>{t('fileSync.linkLocal')}</button>}
            <button className="menu-item enabled" onClick={() => {
              if (isPinned) unpinOnlineArticle(menu.article.id)
              else pinOnlineArticle(menu.article.id)
              setOnlineMenu(null)
            }}>
              {isPinned ? t('sidebar.unpin') : t('sidebar.pin')}
            </button>
            <button className="menu-item enabled" onClick={() => {
              startCreating('file')
              setOnlineMenu(null)
            }}>
              {t('sidebar.createArticle')}
            </button>
            <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
            {isAuthor && (
              <button className="menu-item enabled" onClick={() => {
                startRenaming(`__online__/${menu.article.id}`, 'file')
                setOnlineMenu(null)
              }}>
                {t('sidebar.rename')}
              </button>
            )}
            <button className="menu-item enabled" onClick={() => {
              const authorNick = menu.article.author_nickname || onlineUsername
              navigator.clipboard.writeText(`${config.siteUrl}/${authorNick}/${menu.article.slug}`)
              setOnlineMenu(null)
            }}>
              {t('sidebar.copyLink')}
            </button>
            {isAuthor && (
              <button className="menu-item enabled" onClick={() => {
                duplicateOnlineArticle(menu.article.id)
                setOnlineMenu(null)
              }}>
                {t('sidebar.duplicate')}
              </button>
            )}
            {link ? <SyncDelete link={link} dismiss={() => setOnlineMenu(null)}/> : isAuthor && (
              <>
                <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
                <button className="menu-item enabled" style={{ color: 'var(--text-danger)' }} onClick={async () => {
                  setOnlineMenu(null)
                  if (await confirmDelete(menu.article.title, t('fileSync.cloudConfirm'))) await deleteOnlineArticle(menu.article.id)
                }}>
                  {t('common.delete')}
                </button>
              </>
            )}
            <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />
            <button className="menu-item enabled" onClick={() => {
              const authorNick = menu.article.author_nickname || onlineUsername
              window.api.openExternal(`${config.siteUrl}/${authorNick}/${menu.article.slug}`)
              setOnlineMenu(null)
            }}>
              {t('sidebar.openInBrowser')}
            </button>
            {menu.article.can_download && <button className="menu-item enabled" onClick={async () => {
              try {
                const { articlesApi } = await import('../api')
                const article = await articlesApi.download(menu.article.id)
                await window.api.saveFileAs(
                  article.content,
                  menu.article.title + '.md'
                )
              } catch (err) {
                console.error('Ошибка скачивания:', err)
                alert(t('publish.downloadDenied'))
              }
              setOnlineMenu(null)
            }}>
              {t('sidebar.download')}
            </button>}
          </ContextPopup>
        )
      })()}
    </div>
  )
}

// ── Draft TOC Item (for separate mode) ──

function DraftTocSidebarItem({
  title,
  activeToc,
  t,
}: {
  title: string
  activeToc: TocItem[]
  t: (key: any) => string
}) {
  const [isOpen, setIsOpen] = useState(true)

  return (
    <div className="mb-2 px-1">
      <div
        className="w-full flex items-center gap-1.5 text-[13px] rounded transition-colors bg-[var(--bg-hover)] text-[var(--text-primary)]"
        style={{ paddingLeft: '8px', paddingRight: '8px', paddingTop: '5px', paddingBottom: '5px' }}
      >
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="p-1 rounded hover:bg-[var(--border-default)]"
          title={isOpen ? t('sidebar.collapseToc') || 'Свернуть оглавление' : t('sidebar.expandToc') || 'Развернуть оглавление'}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 12 12"
            className={`transition-transform flex-shrink-0 text-[var(--text-dim)] ${isOpen ? 'rotate-90' : ''}`}
            fill="currentColor"
          >
            <path d="M4 2l4 4-4 4z" />
          </svg>
        </button>
        <div className="flex-1 flex items-center gap-1.5 overflow-hidden font-medium">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          <span className="truncate">{title}</span>
          <span className="text-[10px] text-[var(--text-dim)] ml-auto px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-default)]">
            {t('sidebar.draft') || 'черновик'}
          </span>
        </div>
      </div>

      <div className={`grid transition-all duration-200 ease-out ${isOpen ? 'grid-rows-[1fr] opacity-100 mt-0.5' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="overflow-hidden">
          {activeToc.map((toc) => (
            <button
              key={toc.id}
              aria-current={toc.active ? 'location' : undefined}
              onClick={() => window.dispatchEvent(new CustomEvent('editor-scroll-to', { detail: { pos: toc.pos } }))}
              className="w-full text-left truncate text-[12px] text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded transition-colors"
              style={{
                paddingTop: '3px',
                paddingBottom: '3px',
                paddingLeft: `${26 + (toc.level - 1) * 12}px`,
                paddingRight: '8px',
              }}
              title={toc.text}
            >
              {toc.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Online Article Item ──

function OnlineArticleItem({ article, activeTabArticleId, activeToc, onOpen, onContextMenu, onRename }: {
  article: ArticleListItem
  activeTabArticleId: number | undefined
  activeToc: TocItem[]
  onOpen: () => void
  onContextMenu: (e: React.MouseEvent) => void
  onRename: (title: string) => void
}) {
  const { state, dispatch, t } = useEditor()
  const isActive = activeTabArticleId === article.id
  const isRenaming = state.renaming?.path === `__online__/${article.id}`
  const [isTocOpen, setIsTocOpen] = useState(true)

  if (isRenaming) {
    return (
      <InlineRenameInput
        initialValue={article.title}
        depth={0}
        iconType="globe"
        onSubmit={(name) => { onRename(name); dispatch({ type: 'STOP_RENAMING' }) }}
        onCancel={() => dispatch({ type: 'STOP_RENAMING' })}
      />
    )
  }

  return (
    <div>
      <div className={`w-full flex items-center gap-1.5 text-[13px] rounded transition-colors group ${
        isActive ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
      }`} style={{ paddingLeft: isActive && state.tocLayoutMode === 'separate' && activeToc.length > 0 ? '8px' : '26px', paddingRight: '8px' }}>
        {isActive && state.tocLayoutMode === 'separate' && activeToc.length > 0 && (
          <button onClick={() => setIsTocOpen(!isTocOpen)} className="p-1 rounded hover:bg-[var(--border-default)]">
            <svg width="10" height="10" viewBox="0 0 12 12" className={`transition-transform text-[var(--text-dim)] ${isTocOpen ? 'rotate-90' : ''}`} fill="currentColor">
              <path d="M4 2l4 4-4 4z" />
            </svg>
          </button>
        )}
        <button
          onContextMenu={onContextMenu}
          onClick={onOpen}
          className="flex-1 flex items-center gap-1.5 overflow-hidden"
          style={{ paddingTop: '5px', paddingBottom: '5px' }}
          title={`${article.title}\n${article.author_nickname && article.slug ? `${config.siteUrl}/${article.author_nickname}/${article.slug}` : `${config.siteUrl}/articles/${article.id}`}`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
            <circle cx="12" cy="12" r="10" />
            <line x1="2" y1="12" x2="22" y2="12" />
            <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
          </svg>
          <span className="truncate">{article.title}</span>
          {article.my_roles?.includes('co_author') && (
            <span className="role-badge co_author ml-auto flex-shrink-0">{t('role.co_author')}</span>
          )}
          {!article.my_roles?.includes('co_author') && article.my_roles?.includes('editor') && (
            <span className="role-badge editor ml-auto flex-shrink-0">{t('role.editor')}</span>
          )}
        </button>
      </div>
      <div className={`grid transition-all duration-200 ease-out ${isActive && state.tocLayoutMode === 'separate' && isTocOpen && activeToc.length > 0 ? 'grid-rows-[1fr] opacity-100 mt-0.5' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="overflow-hidden">
          {activeToc.map((toc) => (
            <button
              key={toc.id}
              aria-current={toc.active ? 'location' : undefined}
              onClick={() => window.dispatchEvent(new CustomEvent('editor-scroll-to', { detail: { pos: toc.pos } }))}
              className="w-full text-left truncate text-[12px] text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded transition-colors"
              style={{
                paddingTop: '3px', paddingBottom: '3px',
                paddingLeft: `${26 + (toc.level - 1) * 12}px`,
                paddingRight: '8px'
              }}
              title={toc.text}
            >
              {toc.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Online Create Input ──

function OnlineCreateInput({ onSubmit, onCancel }: {
  onSubmit: (name: string) => void; onCancel: () => void
}) {
  const { t } = useEditor()
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.focus() }, [])
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { const name = e.currentTarget.value.trim(); if (name) onSubmit(name); else onCancel() }
    else if (e.key === 'Escape') onCancel()
  }
  return (
    <div className="flex items-center gap-1.5 rounded" style={{ paddingTop: '2px', paddingBottom: '2px', paddingLeft: '26px', paddingRight: '8px' }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
      </svg>
      <input ref={inputRef} type="text"
        className="flex-1 bg-[var(--bg-hover)] text-[var(--text-primary)] text-[13px] border border-[var(--accent)] rounded px-1.5 py-0.5 outline-none"
        placeholder={t('sidebar.articleTitlePlaceholder')}
        onKeyDown={handleKeyDown} onBlur={onCancel}
      />
    </div>
  )
}

// ── Shared Components ──

function EmptyState({ onOpenFolder, onCreateFile, isFolderOpen, isOnline, onCreateArticle }: {
  onOpenFolder?: () => void; onCreateFile?: () => void; isFolderOpen?: boolean;
  isOnline?: boolean; onCreateArticle?: () => void;
}) {
  const { t } = useEditor()
  if (isOnline) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center" style={{ gap: '20px', padding: '0 24px' }}>
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--text-disabled)' }}>
          <circle cx="12" cy="12" r="10" />
          <line x1="2" y1="12" x2="22" y2="12" />
          <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
        </svg>
        <p style={{ fontSize: '13px', color: 'var(--text-dim)', margin: 0 }}>{t('sidebar.noArticles')}</p>
        {onCreateArticle && (
          <button
            onClick={onCreateArticle}
            style={{
              padding: '8px 20px', fontSize: '13px', fontWeight: 500,
              background: 'var(--accent)', color: 'white', border: 'none',
              borderRadius: '6px', cursor: 'pointer', transition: 'background 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--accent-hover)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'var(--accent)')}
          >
            {t('sidebar.createArticle')}
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center justify-center flex-1 text-center" style={{ gap: '20px', padding: '12px 24px' }}>
      <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--text-disabled)' }}>
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      </svg>
      <p style={{ fontSize: '13px', color: 'var(--text-dim)', margin: 0 }}>
        {isFolderOpen ? t('sidebar.folderEmpty') : t('sidebar.noOpenFolder')}
      </p>
      <button
        onClick={isFolderOpen ? onCreateFile : onOpenFolder}
        style={{
          padding: '8px 20px', fontSize: '13px', fontWeight: 500,
          background: 'var(--accent)', color: 'white', border: 'none',
          borderRadius: '6px', cursor: 'pointer', transition: 'background 0.15s',
        }}
        onMouseEnter={e => (e.currentTarget.style.background = 'var(--accent-hover)')}
        onMouseLeave={e => (e.currentTarget.style.background = 'var(--accent)')}
      >
        {isFolderOpen ? t('sidebar.createFile') : t('sidebar.openFolder')}
      </button>
    </div>
  )
}

function InlineRenameInput({ initialValue, depth, iconType = 'file', onSubmit, onCancel }: {
  initialValue: string; depth: number; iconType?: 'file' | 'folder' | 'globe'; onSubmit: (name: string) => void; onCancel: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initialValue)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { const name = value.trim(); if (name) onSubmit(name); else onCancel() }
    else if (e.key === 'Escape') onCancel()
  }
  return (
    <div className="flex items-center gap-1.5 rounded" style={{ paddingTop: '2px', paddingBottom: '2px', paddingLeft: `${depth * 12 + 26}px`, paddingRight: '8px' }}>
      {iconType === 'folder' ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--text-dim)]">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
      ) : iconType === 'globe' ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
          <circle cx="12" cy="12" r="10" />
          <line x1="2" y1="12" x2="22" y2="12" />
          <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
      )}
      <input ref={inputRef} type="text"
        value={value} onChange={e => setValue(e.target.value)}
        className="flex-1 bg-[var(--bg-hover)] text-[var(--text-primary)] text-[13px] border border-[var(--accent)] rounded px-1.5 py-0.5 outline-none"
        onKeyDown={handleKeyDown} onBlur={() => { const name = value.trim(); if (name && name !== initialValue) onSubmit(name); else onCancel() }}
      />
    </div>
  )
}

function InlineCreateInput({ type, depth, onSubmit, onCancel }: {
  type: 'file' | 'folder'; depth: number; onSubmit: (name: string) => void; onCancel: () => void
}) {
  const { t } = useEditor()
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.focus() }, [])
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { const name = e.currentTarget.value.trim(); if (name) onSubmit(name); else onCancel() }
    else if (e.key === 'Escape') onCancel()
  }
  return (
    <div className="flex items-center gap-1.5 rounded" style={{ paddingTop: '2px', paddingBottom: '2px', paddingLeft: `${depth * 12 + 26}px`, paddingRight: '8px' }}>
      {type === 'folder' ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--text-dim)]">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--accent)]">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
      )}
      <input ref={inputRef} type="text"
        className="flex-1 bg-[var(--bg-hover)] text-[var(--text-primary)] text-[13px] border border-[var(--accent)] rounded px-1.5 py-0.5 outline-none"
        placeholder={type === 'folder' ? t('sidebar.folderNamePlaceholder') : t('sidebar.fileNamePlaceholder')}
        onKeyDown={handleKeyDown} onBlur={onCancel}
      />
    </div>
  )
}

const FileTreeItem = memo(function FileTreeItem({
  entry, depth, onFileClick, onContextMenu, isActiveFile, activeToc = [], expandedFolders,
  toggleFolderExpanded, isPinned = false, isFolderActive, creating, isRenaming,
  dispatch, createFile, createFolder, setActiveExplorerPath, renameItem, moveItem,
}: Pick<ReturnType<typeof useEditor>, 'dispatch' | 'createFile' | 'createFolder' | 'setActiveExplorerPath' | 'renameItem' | 'moveItem'> & {
  entry: FileEntry; depth: number;
  onFileClick: (filePath: string, fileName: string) => void;
  onContextMenu: (e: React.MouseEvent, path: string, type: 'file' | 'folder', name: string) => void;
  isActiveFile: boolean;
  isFolderActive: boolean;
  isRenaming: boolean;
  creating: ReturnType<typeof useEditor>['state']['creating'];
  activeToc?: TocItem[];
  expandedFolders: Record<string, boolean>;
  toggleFolderExpanded: (path: string, defaultOpen: boolean) => void;
  isPinned?: boolean;
}) {
  const defaultOpen = depth < 1
  const isOpen = folderOpen(entry.path, depth, expandedFolders)
  const [isTocOpen, setIsTocOpen] = useState(true)
  const [isDragOver, setIsDragOver] = useState(false)

  const handleDragStart = (e: React.DragEvent) => {
    if (!entry.isDirectory) {
      startSidebarFileDrag(e, entry.path)
      return
    }
    e.stopPropagation()
    e.dataTransfer.setData(SIDEBAR_MOVE_TYPE, entry.path)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDragOver = (e: React.DragEvent) => {
    const effect = getSidebarDropEffect(e.dataTransfer)
    if (!effect) return
    e.preventDefault()
    e.dataTransfer.dropEffect = effect
  }

  const handleDragEnter = (e: React.DragEvent) => {
    if (!getSidebarDropEffect(e.dataTransfer)) return
    e.preventDefault()
    setIsDragOver(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
    const sourcePath = getSidebarDropPath(e.dataTransfer)
    if (sourcePath && sourcePath !== entry.path) {
      if (entry.isDirectory) {
        moveItem(sourcePath, entry.path)
      } else {
        const sep = entry.path.includes('/') ? '/' : '\\'
        const dirPath = entry.path.substring(0, entry.path.lastIndexOf(sep))
        moveItem(sourcePath, dirPath)
      }
    }
  }

  useEffect(() => {
    if (creating && !isOpen) {
      toggleFolderExpanded(entry.path, defaultOpen)
    }
  }, [creating, entry.path, isOpen, toggleFolderExpanded, defaultOpen])

  if (entry.isDirectory) {
    return (
      <div>
        {isRenaming ? (
          <InlineRenameInput
            initialValue={entry.name}
            depth={depth}
            iconType="folder"
            onSubmit={(name) => renameItem(entry.path, name, 'folder')}
            onCancel={() => dispatch({ type: 'STOP_RENAMING' })}
          />
        ) : (
          <button
            data-sidebar-folder={entry.path}
            draggable={!isPinned}
            onDragStart={!isPinned ? handleDragStart : undefined}
            onDragOver={!isPinned ? handleDragOver : undefined}
            onDragEnter={!isPinned ? handleDragEnter : undefined}
            onDragLeave={!isPinned ? handleDragLeave : undefined}
            onDrop={!isPinned ? handleDrop : undefined}
            onContextMenu={(e) => onContextMenu(e, entry.path, 'folder', entry.name)}
            onClick={() => {
              setActiveExplorerPath(entry.path)
              toggleFolderExpanded(entry.path, defaultOpen)
            }}
            className={`w-full flex items-center gap-1.5 text-[13px] rounded transition-colors ${
               isDragOver ? 'bg-[var(--accent)] text-white' : isFolderActive ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            style={{ height: 30, paddingLeft: `${depth * 12 + 8}px`, paddingRight: '8px' }}
            title={`${entry.name}\n${entry.path}`}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" className={`transition-transform flex-shrink-0 ${isOpen ? 'rotate-90' : ''}`} fill="currentColor">
              <path d="M4 2l4 4-4 4z" />
            </svg>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-[var(--text-dim)]">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
            </svg>
            <span className="truncate">{entry.name}</span>
            {import.meta.env.VITE_FILE_SYNC === 'true' && <SyncIndicator path={entry.path}/>}
          </button>
        )}
        {isOpen && (
          <div>
            {creating && (
              <InlineCreateInput
                type={creating.type}
                depth={depth}
                onSubmit={(name) => {
                  if (creating.type === 'file') createFile(name, entry.path)
                  else createFolder(name, entry.path)
                }}
                onCancel={() => dispatch({ type: 'STOP_CREATING' })}
              />
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div>
      {isRenaming ? (
        <InlineRenameInput
          initialValue={entry.name.replace(/\.(md|markdown)$/i, '')}
          depth={depth}
          iconType="file"
          onSubmit={(name) => renameItem(entry.path, name, 'file')}
          onCancel={() => dispatch({ type: 'STOP_RENAMING' })}
        />
      ) : (
        <div 
          draggable={!isPinned}
          data-sidebar-file={entry.path}
          onDragStart={!isPinned ? handleDragStart : undefined}
          onDragOver={!isPinned ? handleDragOver : undefined}
          onDragEnter={!isPinned ? handleDragEnter : undefined}
          onDragLeave={!isPinned ? handleDragLeave : undefined}
          onDrop={!isPinned ? handleDrop : undefined}
          className={`w-full flex items-center gap-1.5 text-[13px] rounded transition-colors group ${
            isDragOver ? 'bg-[var(--accent)] text-white' : isActiveFile ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`} style={{ height: 30, paddingLeft: `${depth * 12 + (isActiveFile && activeToc.length > 0 ? 8 : 26)}px`, paddingRight: '8px' }}>
          {isActiveFile && activeToc.length > 0 && (
            <button onClick={() => setIsTocOpen(!isTocOpen)} className={`p-1 rounded ${isDragOver ? 'hover:bg-white/20' : 'hover:bg-[var(--border-default)]'}`}>
              <svg width="10" height="10" viewBox="0 0 12 12" className={`transition-transform flex-shrink-0 ${isDragOver ? 'text-white' : 'text-[var(--text-dim)]'} ${isTocOpen ? 'rotate-90' : ''}`} fill="currentColor">
                <path d="M4 2l4 4-4 4z" />
              </svg>
            </button>
          )}
          <button
            onContextMenu={(e) => onContextMenu(e, entry.path, 'file', entry.name)}
            onClick={() => onFileClick(entry.path, entry.name)}
            className="flex-1 flex items-center gap-1.5 overflow-hidden"
            style={{ paddingTop: '5px', paddingBottom: '5px' }}
            title={`${entry.name}\n${entry.path}`}
          >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`flex-shrink-0 ${isDragOver ? 'text-white' : 'text-[var(--accent)]'}`}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          <span className="truncate">{entry.name}</span>
          {import.meta.env.VITE_FILE_SYNC === 'true' && <SyncIndicator path={entry.path}/>}
        </button>
      </div>
      )}
      {isActiveFile && activeToc.length > 0 && (
        <div className={`grid transition-all duration-200 ease-out ${isTocOpen ? 'grid-rows-[1fr] opacity-100 mt-0.5' : 'grid-rows-[0fr] opacity-0'}`}>
          <div className="overflow-hidden">
            {activeToc.map((toc) => (
              <button
                key={toc.id}
              aria-current={toc.active ? 'location' : undefined}
                onClick={() => window.dispatchEvent(new CustomEvent('editor-scroll-to', { detail: { pos: toc.pos } }))}
                className="w-full text-left truncate text-[12px] text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded transition-colors"
                style={{
                  paddingTop: '3px', paddingBottom: '3px',
                  paddingLeft: `${depth * 12 + 26 + (toc.level - 1) * 12}px`,
                  paddingRight: '8px'
                }}
                title={toc.text}
              >
                {toc.text}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})
