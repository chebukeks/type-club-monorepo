import { lazy, Suspense, useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { GuidePanel } from './GuidePanel'
import { ChevronRight } from 'lucide-react'
import { runShortcut, useShortcuts } from '../context/ShortcutContext'
import { formatBinding, getBinding, shortcuts } from '../utils/shortcuts'
import { useEditor } from '../context/EditorContext'
import { Locale, splitContents } from '@type-club/editor'
import type { Tab, ThemeMode, FocusMode } from '../types'

const ExportModal = lazy(() => import('./ExportModal').then(m => ({ default: m.ExportModal })))

function RadioIcon({ active }: { active: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="flex-shrink-0">
      <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.5" className={active ? 'text-[var(--accent)]' : 'text-[var(--text-dim)]'} />
      {active && <circle cx="7" cy="7" r="3" fill="currentColor" className="text-[var(--accent)]" />}
    </svg>
  )
}

function AnimatedMenu({
  isOpen,
  children,
  className = '',
  style,
  onMouseEnter,
  onMouseLeave,
  isSubmenu = false
}: {
  isOpen: boolean
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  isSubmenu?: boolean
}) {
  const [mounted, setMounted] = useState(isOpen)

  useEffect(() => {
    if (isOpen) {
      setMounted(true)
    } else {
      if (isSubmenu) {
        setMounted(false)
      } else {
        const timer = setTimeout(() => setMounted(false), 100)
        return () => clearTimeout(timer)
      }
    }
  }, [isOpen, isSubmenu])

  if (!mounted) return null

  return (
    <div
      style={style}
      ref={node => { if (node) node.inert = !isOpen }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`${className} ${
        isOpen
          ? 'animate-in fade-in zoom-in-95 duration-100 ease-out'
          : isSubmenu
            ? ''
            : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
      }`}
    >
      {children}
    </div>
  )
}

const topics = ['files', 'modes', 'markdown', 'keys', 'code', 'tables', 'math', 'online',
  ...(import.meta.env.VITE_FILE_SYNC === 'true' ? ['fileSync'] as const : []),
  'projects', 'collab', 'messages', 'publish', 'view', 'settings'] as const
const tourKey = 'typeclub.tour.offered'

export function MenuBar() {
  const { overrides } = useShortcuts()
  const {
    state, dispatch, userRole,
    saveActiveFile, openFolder, openFile,
    openFileViaDialog, importFileViaDialog, saveActiveFileAs,
    startCreating, startRenaming,
    setTheme, setLanguage, t, refreshTab, setFocusMode,
    getRecentFiles, getRecentFolders, clearRecentFiles, clearRecentFolders,
    removeRecentFile, removeRecentFolder,
    toggleSidebar, toggleTabBar, setTocLayoutMode, setStatsLayoutMode,
  } = useEditor()
  const { activeTabId, tabs, folderPath, theme, language, focusMode } = state
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [guide, setGuide] = useState<number | null>(() => localStorage.getItem(tourKey) ? null : -1)
  const [tour, setTour] = useState(false)
  const topic = topics[guide ?? 0]
  const showGuide = (index: number | null, full = false) => {
    localStorage.setItem(tourKey, '1')
    setGuide(index)
    setTour(full)
    setOpenMenu(null)
  }
  useEffect(() => {
    if (guide == null) return
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !(event.target as Element)?.closest?.('.ProseMirror, textarea, input, dialog')) showGuide(null) }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [guide])
  const [showExportModal, setShowExportModal] = useState(false)
  const [submenu, setSubmenu] = useState<string | null>(null)
  const [recentFiles, setRecentFiles] = useState<string[]>([])
  const [recentFolders, setRecentFolders] = useState<string[]>([])
  const menuRef = useRef<HTMLDivElement>(null)

  const activeTab = activeTabId ? tabs.find((t: Tab) => t.id === activeTabId) : null

  const documentOpen = !!activeTab && !activeTab.projectId
  const canEdit = documentOpen && state.editorMode === 'seamless' && !activeTab.suggestionMode &&
    (!activeTab.articleId || (!!userRole && userRole !== 'editor'))
  const hasToc = openMenu === 'edit' && !!splitContents(activeTab?.content || '').title
  const editDocument = (action: string) => {
    closeMenu()
    window.dispatchEvent(new CustomEvent('typeclub-document-edit', { detail: { action, activeTabId } }))
  }

  // Закрытие меню при клике вне
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpenMenu(null)
        setSubmenu(null)
      }
    }
    if (openMenu) document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [openMenu])

  // Глобальные горячие клавиши
  useEffect(() => {
    const switchTab = (step: number) => {
      if (tabs.length < 2) return
      const index = tabs.findIndex(tab => tab.id === activeTabId)
      if (index === -1) return
      const next = tabs[(index + step + tabs.length) % tabs.length]
      dispatch({ type: 'SET_ACTIVE_TAB', payload: { tabId: next.id } })
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      runShortcut(event, overrides, {
        save: saveActiveFile,
        saveAs: saveActiveFileAs,
        openFile: openFileViaDialog,
        openFolder,
        sidebar: toggleSidebar,
        newWindow: () => { void window.api.newWindow?.() },
        newFile: () => {
          if (folderPath) startCreating('file')
          else dispatch({
            type: 'CREATE_DRAFT_TAB',
            payload: { content: '', fileName: language === 'ru' ? 'Без названия' : 'Untitled' },
          })
        },
        newFolder: () => { if (folderPath) startCreating('folder') },
        refresh: () => { if (activeTabId) refreshTab(activeTabId) },
        rename: () => { if (activeTab && !activeTab.projectId) startRenaming(activeTab.filePath, 'file') },
        nextTab: () => switchTab(1),
        previousTab: () => switchTab(-1),
      })
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [saveActiveFile, saveActiveFileAs, openFileViaDialog, openFolder, folderPath, dispatch, activeTabId, activeTab, refreshTab, startRenaming, startCreating, tabs, language, toggleSidebar, overrides])

  const closeMenu = () => { setOpenMenu(null); setSubmenu(null) }
  const toggleMenu = (name: string) => {
    if (openMenu === name) closeMenu()
    else { setOpenMenu(name); setSubmenu(null) }
  }

  // Обработчики File
  const handleOpenExportModal = () => {
    closeMenu()
    if (!activeTab) return
    setShowExportModal(true)
  }
  const handleCreateFile = () => {
    closeMenu()
    if (folderPath) {
      startCreating('file')
    } else {
      dispatch({
        type: 'CREATE_DRAFT_TAB',
        payload: {
          content: '',
          fileName: state.language === 'ru' ? 'Без названия' : 'Untitled',
        },
      })
    }
  }
  const handleCreateFolder = () => { closeMenu(); if (folderPath) startCreating('folder') }
  const handleOpenFile = () => { closeMenu(); openFileViaDialog() }
  const handleImport = () => { closeMenu(); importFileViaDialog() }
  const handleOpenFolder = () => { closeMenu(); openFolder() }
  const handleSave = () => { closeMenu(); saveActiveFile() }
  const handleSaveAs = () => { closeMenu(); saveActiveFileAs() }

  // Обработчики View
  const handleRefresh = () => { closeMenu(); if (activeTabId) refreshTab(activeTabId) }
  const handleSetTheme = (tMode: ThemeMode) => { closeMenu(); setTheme(tMode) }
  const handleSetLanguage = (lang: Locale) => { closeMenu(); setLanguage(lang) }
  const handleSetFocusMode = (m: FocusMode) => { closeMenu(); setFocusMode(m) }

  // Недавние файлы/папки — ленивая загрузка с автоочисткой несуществующих путей
  const loadRecent = async () => {
    const [files, folders] = await Promise.all([
      getRecentFiles(),
      getRecentFolders(),
    ])
    const validFiles = await filterExisting(files)
    const validFolders = await filterExisting(folders)
    setRecentFiles(validFiles)
    setRecentFolders(validFolders)
  }
  const filterExisting = async (paths: string[]): Promise<string[]> => {
    const results = await Promise.all(paths.map(async (p) => {
      try { return await window.api.exists(p) ? p : null } catch { return p }
    }))
    return results.filter((p): p is string => p !== null)
  }
  const handleOpenRecent = (filePath: string) => {
    closeMenu()
    const name = filePath.replace(/^.*[\\/]/, '') || 'untitled.md'
    openFile(filePath, name)
  }
  const handleOpenRecentFolder = async (fPath: string) => {
    closeMenu()
    try {
      const fileTree = await window.api.readDir(fPath)
      dispatch({ type: 'SET_FILE_TREE', payload: { folderPath: fPath, fileTree } })
      await window.api.storeSet('lastFolderPath', fPath)
    } catch (err) { /* ignore */ }
  }

  const itemCls = (enabled: boolean) => `menu-item ${enabled ? 'enabled' : 'disabled'}`

  const sep = <div className="border-t border-[var(--border-default)] my-1.5 mx-2 opacity-80" />

  const menuBtnCls = (name: string) =>
    `title-menu-button rounded transition-colors ${openMenu === name ? 'bg-[var(--bg-active)] text-[var(--text-primary)]' : 'hover:bg-[var(--bg-active)]'}`

  return (
    <div
      className="flex items-center text-[13px] text-[var(--text-secondary)] select-none"
      style={{ WebkitAppRegion: 'no-drag', marginLeft: '0px' } as React.CSSProperties}
      ref={menuRef}
      onKeyDown={event => {
        if (!openMenu) return
        const current = event.target as HTMLElement
        const group = current.closest('.relative:has(> .title-menu-button)')
        if (!group) return
        if (event.key === 'Escape') {
          event.preventDefault()
          closeMenu()
          group.querySelector<HTMLElement>('.title-menu-button')?.focus()
          return
        }
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
        const rows = Array.from(group.querySelectorAll<HTMLElement>('.menu-item.enabled'))
        if (!rows.length) return
        event.preventDefault()
        const index = rows.indexOf(current)
        const step = event.key === 'ArrowDown' ? 1 : -1
        rows[index < 0 ? (step === 1 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length].focus()
      }}
    >
      {/* === FILE === */}
      <div className="relative">
        <button onClick={() => toggleMenu('file')} className={menuBtnCls('file')} style={{ padding: '2px 12px' }}>{t('menu.file')}</button>
        <AnimatedMenu isOpen={openMenu === 'file'} className="absolute top-full left-0 mt-1 min-w-[240px] w-max py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50">
          {window.api.newWindow && <button className={itemCls(true)} onClick={() => { closeMenu(); void window.api.newWindow?.() }}>
            <span>{t('menu.file.newWindow')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'newWindow'))}</span>
          </button>}
          <button className={itemCls(true)} onClick={handleCreateFile}>
            <span>{t('menu.file.newFile')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'newFile'))}</span>
          </button>
          <button disabled={!folderPath} className={itemCls(!!folderPath)} onClick={folderPath ? handleCreateFolder : undefined}>
            <span>{t('menu.file.newFolder')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'newFolder'))}</span>
          </button>
          {sep}
          <button className={itemCls(true)} onClick={handleOpenFile}>
            <span>{t('menu.file.openFile')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'openFile'))}</span>
          </button>
          <button className={itemCls(true)} onClick={handleImport}>
            <span>{t('menu.file.import')}</span>
          </button>
          <button className={itemCls(true)} onClick={handleOpenFolder}>
            <span>{t('menu.file.openFolder')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'openFolder'))}</span>
          </button>
          {sep}
          {/* Недавние файлы */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => { setSubmenu('recentFiles'); loadRecent() }}
            onMouseEnter={() => { setSubmenu('recentFiles'); loadRecent() }}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.file.recentFiles')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'recentFiles'}
              isSubmenu
              onMouseEnter={() => setSubmenu('recentFiles')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-72 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              {recentFiles.length === 0 ? (
                <div className="text-[12px] text-[var(--text-dim)] italic" style={{ padding: "8px 14px" }}>{t('menu.file.empty')}</div>
              ) : (
                <>
                  {recentFiles.map((fp) => (
                    <div key={fp} className={`${itemCls(true)} group`}>
                      <span className="truncate text-[12px] flex-1" onClick={() => handleOpenRecent(fp)}>{fp.replace(/^.*[\\/]/, '')}</span>
                      <span className="text-[10px] text-[var(--text-dim)] truncate ml-auto mr-1" style={{ maxWidth: '140px' }} onClick={() => handleOpenRecent(fp)}>{fp}</span>
                      <button
                        className="opacity-0 group-hover:opacity-100 text-[var(--text-dim)] hover:text-[var(--text-danger)] px-1 text-[14px] leading-none flex-shrink-0"
                        onClick={(e) => { e.stopPropagation(); removeRecentFile(fp); setRecentFiles(prev => prev.filter(f => f !== fp)) }}
                      >×</button>
                    </div>
                  ))}
                  {sep}
                  <button className={itemCls(true)} onClick={() => { clearRecentFiles(); setRecentFiles([]) }}>
                    <span className="text-[var(--text-dim)]">{t('menu.file.clear')}</span>
                  </button>
                </>
              )}
            </AnimatedMenu>
          </div>
          {/* Недавние папки */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => { setSubmenu('recentFolders'); loadRecent() }}
            onMouseEnter={() => { setSubmenu('recentFolders'); loadRecent() }}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.file.recentFolders')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'recentFolders'}
              isSubmenu
              onMouseEnter={() => setSubmenu('recentFolders')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-72 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              {recentFolders.length === 0 ? (
                <div className="text-[12px] text-[var(--text-dim)] italic" style={{ padding: "8px 14px" }}>{t('menu.file.empty')}</div>
              ) : (
                <>
                  {recentFolders.map((fp) => (
                    <div key={fp} className={`${itemCls(true)} group`}>
                      <span className="truncate text-[12px] flex-1" onClick={() => handleOpenRecentFolder(fp)}>{fp.replace(/^.*[\\/]/, '')}</span>
                      <span className="text-[10px] text-[var(--text-dim)] truncate ml-auto mr-1" style={{ maxWidth: '140px' }} onClick={() => handleOpenRecentFolder(fp)}>{fp}</span>
                      <button
                        className="opacity-0 group-hover:opacity-100 text-[var(--text-dim)] hover:text-[var(--text-danger)] px-1 text-[14px] leading-none flex-shrink-0"
                        onClick={(e) => { e.stopPropagation(); removeRecentFolder(fp); setRecentFolders(prev => prev.filter(f => f !== fp)) }}
                      >×</button>
                    </div>
                  ))}
                  {sep}
                  <button className={itemCls(true)} onClick={() => { clearRecentFolders(); setRecentFolders([]) }}>
                    <span className="text-[var(--text-dim)]">{t('menu.file.clear')}</span>
                  </button>
                </>
              )}
            </AnimatedMenu>
          </div>
          {sep}
          <button disabled={!documentOpen} className={itemCls(documentOpen)} onClick={documentOpen ? handleSave : undefined}>
            <span>{t('menu.file.save')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'save'))}</span>
          </button>
          <button disabled={!documentOpen} className={itemCls(documentOpen)} onClick={documentOpen ? handleSaveAs : undefined}>
            <span>{t('menu.file.saveAs')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'saveAs'))}</span>
          </button>
          {sep}
          <button disabled={!documentOpen} className={itemCls(documentOpen)} onClick={documentOpen ? handleOpenExportModal : undefined}>
            <span>{t('menu.file.export')}</span>
          </button>
        </AnimatedMenu>
      </div>

      {/* === EDIT === */}
      <div className="relative">
        <button onClick={() => toggleMenu('edit')} className={menuBtnCls('edit')} style={{ padding: '2px 12px' }}>{t('menu.edit')}</button>
        <AnimatedMenu isOpen={openMenu === 'edit'} className="absolute top-full left-0 mt-1 w-48 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50">
          <button className={itemCls(canEdit)} disabled={!canEdit} onPointerDown={e => e.preventDefault()}
            onClick={() => editDocument(hasToc ? 'removeToc' : 'toc')}>{t(hasToc ? 'menu.edit.removeToc' : 'menu.edit.toc')}</button>
          <div className="border-t border-[var(--border-default)] text-[11px] text-[var(--text-dim)]" style={{ padding: '8px 12px' }}>
            {t('menu.edit.typography')}
          </div>
          {(['ru', 'en', 'es', 'de'] as const).map(lang =>
            <button key={lang} className={itemCls(canEdit)} disabled={!canEdit} onPointerDown={e => e.preventDefault()}
              onClick={() => editDocument(lang)}>{t(`menu.edit.${lang}`)}</button>
          )}
        </AnimatedMenu>
      </div>

      {/* === VIEW === */}
      <div className="relative">
        <button onClick={() => toggleMenu('view')} className={menuBtnCls('view')} style={{ padding: '2px 12px' }}>{t('menu.view')}</button>
        <AnimatedMenu isOpen={openMenu === 'view'} className="absolute top-full left-0 mt-1 min-w-[240px] w-max py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50">
          {/* Обновить */}
          <button disabled={!documentOpen} className={itemCls(documentOpen)} onClick={documentOpen ? handleRefresh : undefined}>
            <span>{t('menu.view.refresh')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'refresh'))}</span>
          </button>
          {/* Боковая панель */}
          <button className={itemCls(true)} onClick={() => { closeMenu(); toggleSidebar() }}>
            <span>{state.sidebarOpen ? t('menu.view.collapseSidebar') : t('menu.view.expandSidebar')}</span><span className="text-[11px] text-[var(--text-dim)]">{formatBinding(getBinding(overrides, 'sidebar'))}</span>
          </button>
          {/* Панель вкладок */}
          <button className={itemCls(true)} onClick={() => { closeMenu(); toggleTabBar() }}>
            <span>{state.tabBarOpen ? t('menu.view.hideTabs') : t('menu.view.showTabs')}</span>
          </button>
          {sep}

          {/* Язык — подменю */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => setSubmenu('language')}
            onMouseEnter={() => setSubmenu('language')}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.view.language')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'language'}
              isSubmenu
              onMouseEnter={() => setSubmenu('language')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-44 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetLanguage('en')}>
                <RadioIcon active={language === 'en'} />
                <span>{t('menu.view.langEnglish')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetLanguage('ru')}>
                <RadioIcon active={language === 'ru'} />
                <span>{t('menu.view.langRussian')}</span>
              </button>
            </AnimatedMenu>
          </div>

          {/* Тема — подменю */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => setSubmenu('theme')}
            onMouseEnter={() => setSubmenu('theme')}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.view.theme')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'theme'}
              isSubmenu
              onMouseEnter={() => setSubmenu('theme')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-44 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetTheme('light')}>
                <RadioIcon active={theme === 'light'} />
                <span>{t('menu.view.themeLight')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetTheme('dark')}>
                <RadioIcon active={theme === 'dark'} />
                <span>{t('menu.view.themeDark')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetTheme('system')}>
                <RadioIcon active={theme === 'system'} />
                <span>{t('menu.view.themeSystem')}</span>
              </button>
            </AnimatedMenu>
          </div>

          {/* Акцентировать — подменю */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => setSubmenu('focus')}
            onMouseEnter={() => setSubmenu('focus')}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.view.focus')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'focus'}
              isSubmenu
              onMouseEnter={() => setSubmenu('focus')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-52 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetFocusMode('none')}>
                <RadioIcon active={focusMode === 'none'} />
                <span>{t('menu.view.focusNone')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetFocusMode('paragraph')}>
                <RadioIcon active={focusMode === 'paragraph'} />
                <span>{t('menu.view.focusParagraph')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetFocusMode('lines')}>
                <RadioIcon active={focusMode === 'lines'} />
                <span>{t('menu.view.focusLines')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => handleSetFocusMode('sentence')}>
                <RadioIcon active={focusMode === 'sentence'} />
                <span>{t('menu.view.focusSentence')}</span>
              </button>
            </AnimatedMenu>
          </div>

          {/* Положение оглавления — подменю */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => setSubmenu('tocLayout')}
            onMouseEnter={() => setSubmenu('tocLayout')}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.view.tocPosition')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'tocLayout'}
              isSubmenu
              onMouseEnter={() => setSubmenu('tocLayout')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-60 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              <button className={`${itemCls(true)} gap-2`} onClick={() => { closeMenu(); setTocLayoutMode('separate') }}>
                <RadioIcon active={state.tocLayoutMode === 'separate'} />
                <span>{t('menu.view.tocSidebar')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => { closeMenu(); setTocLayoutMode('combined') }}>
                <RadioIcon active={state.tocLayoutMode === 'combined'} />
                <span>{t('menu.view.tocRight')}</span>
              </button>
            </AnimatedMenu>
          </div>

          {/* Положение статистики — подменю */}
          <div
            className="menu-item enabled relative" role="button" tabIndex={0} aria-haspopup="true"
            onFocus={() => setSubmenu('statsLayout')}
            onMouseEnter={() => setSubmenu('statsLayout')}
            onMouseLeave={() => setSubmenu(null)}
          >
            <span>{t('menu.view.statsPosition')}</span>
            <ChevronRight size={14} className="text-[var(--text-dim)]" />
            <AnimatedMenu
              isOpen={submenu === 'statsLayout'}
              isSubmenu
              onMouseEnter={() => setSubmenu('statsLayout')}
              onMouseLeave={() => setSubmenu(null)}
              className="absolute left-full top-0 ml-0.5 w-60 py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50"
            >
              <button className={`${itemCls(true)} gap-2`} onClick={() => { closeMenu(); setStatsLayoutMode('right') }}>
                <RadioIcon active={state.statsLayoutMode === 'right'} />
                <span>{t('menu.view.statsRight')}</span>
              </button>
              <button className={`${itemCls(true)} gap-2`} onClick={() => { closeMenu(); setStatsLayoutMode('sidebar') }}>
                <RadioIcon active={state.statsLayoutMode === 'sidebar'} />
                <span>{t('menu.view.statsSidebar')}</span>
              </button>
            </AnimatedMenu>
          </div>
        </AnimatedMenu>
      </div>
      <div className="relative">
        <button onClick={() => toggleMenu('help')} className={menuBtnCls('help')} style={{ padding: '2px 12px' }}>{t('guide.help')}</button>
        <AnimatedMenu isOpen={openMenu === 'help'} className="absolute top-full left-0 mt-1 min-w-[240px] w-max max-h-[calc(100dvh-64px)] overflow-y-auto py-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50">
          <button className={itemCls(true)} onClick={() => showGuide(0, true)}><span>{t('guide.tour')}</span></button>
          {sep}
          {topics.map((item, index) => <div key={item}>
            {['markdown', 'online', 'view'].includes(item) && sep}
            <button className={itemCls(true)} onClick={() => showGuide(index)}><span>{t(`guide.${item}`)}</span></button>
          </div>)}
        </AnimatedMenu>
      </div>
      {guide !== null && createPortal(
        <GuidePanel title={topic ? t(`guide.${topic}`) : 'Type Club'} hint={t('guide.drag')}
          closeTitle={t('common.close')} close={() => showGuide(null)}
          step={tour ? guide + 1 : 0} count={topics.length}>
          <p>{topic ? t(`guide.${topic}Text`) : t('guide.welcome')}</p>
          {topic === 'keys' && <dl className="guide-keys">
            {(['save', 'search', 'bold', 'italic', 'inlineCode', 'undo', 'redo'] as const).map(id => {
              const binding = formatBinding(getBinding(overrides, id))
              return binding && <div key={id}><dt>{t(id === 'search' ? 'guide.search' : shortcuts[id][1])}</dt><dd><kbd>{binding}</kbd></dd></div>
            })}
          </dl>}
          <footer>
            {tour && guide > 0 && <button onClick={() => showGuide(guide - 1, true)}>{t('common.back')}</button>}
            {guide === -1 && <button onClick={() => showGuide(null)}>{t('common.close')}</button>}
            <button className="guide-next" onClick={() => guide === -1 || (tour && guide < topics.length - 1)
              ? showGuide(guide + 1, true) : showGuide(null)}>
              {t(guide === -1 ? 'guide.start' : !tour ? 'common.close' : guide === topics.length - 1 ? 'guide.skip' : 'guide.next')}
            </button>
          </footer>
        </GuidePanel>, document.body)}
      {showExportModal && (
        <Suspense fallback={null}>
          <ExportModal onClose={() => setShowExportModal(false)} />
        </Suspense>
      )}
    </div>
  )
}
