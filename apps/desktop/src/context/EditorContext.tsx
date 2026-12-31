/**
 * EditorContext.tsx — Централизованное управление состоянием приложения.
 */
import React, { createContext, useContext, useReducer, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { closeAfterSync, trayEvents } from '../utils/syncPolicy'
import { panelTabs } from './panelState'
import { changedPaths, refreshBranches } from '../utils/workspaceTree'
import { acceptsTab } from '../utils/tabTransfer'
import { flushSync } from 'react-dom'
import type { AppState, AppAction, FileEntry, ThemeMode, EditorMode, WordLimit, FocusMode, TocLayoutMode, StatsLayoutMode, AppTheme, Tab } from '../types'
import { syncStore } from '../utils/syncStore'
import { diskFormat, markdownText } from '../utils/fileExchange'
import { reconcileMarkdown, type MergePart } from '../../../../packages/editor/src/editor/reconcileMarkdown'
import { projectImages } from '../utils/syncImages'
import { articlesApi, getToken } from '../api'
import { useAuth } from './AuthContext'
import { useArticleRole, type ArticleRole } from '../hooks/useArticleRole'
import { Locale, TranslationKey, getTranslation, isMarkdownFile, refreshMarkdownContents } from '@type-club/editor'
import { DARK_THEME, LIGHT_THEME, BUILTIN_THEMES, applyThemeToDOM as applyCustomThemeToDOM } from '../utils/themePresets'
import { suggestFileName } from '../utils/fileUtils'
import { movedPath } from '../utils/movedPath'
import { MergeBlocks } from '../components/MergeBlocks'
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal'
import { ConfirmExitModal } from '../components/ConfirmExitModal'

// ============================================================
// Начальное состояние
// ============================================================
const initialState: AppState = {
  tabs: [],
  activeTabId: null,
  folderPath: null,
  fileTree: [],
  creating: null,
  theme: 'dark',
  lightThemeId: 'light',
  darkThemeId: 'dark',
  customThemes: [],
  activeTheme: DARK_THEME,
  language: 'en',
  autosave: true,
  wordLimit: { enabled: false, value: 1000, type: 'chars' },
  showStats: true,
  activeToc: [],
  typewriterMode: false,
  focusMode: 'none',
  activeExplorerPath: null,
  showEmptyFolders: true,
  renaming: null,
  editorMode: 'seamless',
  textZoom: 100,
  documentZoom: 100,
  sidebarMode: 'local' as 'local' | 'online',
  onlineArticles: [] as import('../api').ArticleListItem[],
  sidebarOpen: true,
  tabBarOpen: true,
  tocLayoutMode: 'combined',
  statsLayoutMode: 'right',
  pinnedLocalPaths: [],
  pinnedLocalPathsByFolder: {},
  pinnedOnlineArticleIds: [],
  collabStatus: 'idle',
}

// ============================================================
// Вспомогательные функции для темы и языка
// ============================================================

/** Применить язык к DOM */
function applyLanguageToDOM(language: Locale) {
  document.documentElement.setAttribute('lang', language)
  document.documentElement.setAttribute('data-lang', language)
}

// ============================================================
// Редьюсер
// ============================================================
function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'OPEN_PROJECT': {
      const { projectId, name } = action.payload
      const existing = state.tabs.find(tab => tab.projectId === projectId)
      if (existing) return { ...state, activeTabId: existing.id }
      const tab: Tab = {
        id: crypto.randomUUID(), projectId, fileName: name, filePath: `__online__/projects/${projectId}`,
        content: '', isModified: false, scrollTop: 0,
      }
      return { ...state, tabs: [...state.tabs, tab], activeTabId: tab.id }
    }
    case 'RECEIVE_TAB': {
      const tab = action.payload
      return appReducer({ ...state, tabs: [...state.tabs, tab], tabBarOpen: true },
        { type: 'SET_ACTIVE_TAB', payload: { tabId: tab.id } })
    }
    case 'OPEN_FILE': {
      const { filePath, fileName, content, articleId } = action.payload
      const sep = filePath.includes('/') ? '/' : '\\'
      const dirPath = articleId ? state.folderPath || null : filePath.substring(0, filePath.lastIndexOf(sep))
      
      const existingTab = state.tabs.find((t) => t.filePath === filePath)
      if (existingTab) {
        return { ...state, activeTabId: existingTab.id, activeExplorerPath: dirPath }
      }
      const newTab: any = {
        id: crypto.randomUUID(),
        filePath, fileName, content,
        isModified: false,
        diskContent: articleId === undefined ? content : undefined,
        edition: action.payload.edition,
        scrollTop: 0,
      }
      if (articleId !== undefined) newTab.articleId = articleId
      return { ...state, tabs: [...state.tabs, newTab], activeTabId: newTab.id, activeExplorerPath: dirPath }
    }
    case 'TRASH_SUCCESS': {
      const { path } = action.payload
      const prefix = path + (path.includes('/') ? '/' : '\\')
      return state.tabs.reduce((next, tab) => {
        if (tab.filePath !== path && !tab.filePath.startsWith(prefix)) return next
        if (!tab.isModified) return appReducer(next, { type: 'CLOSE_TAB', payload: { tabId: tab.id } })
        return {
          ...next,
          tabs: next.tabs.map(t => t.id === tab.id
            ? { ...t, filePath: '__draft__', diskContent: undefined, isDraft: true }
            : t),
        }
      }, state)
    }
    case 'CLOSE_TAB': {
      const { tabId } = action.payload
      const newTabs = state.tabs.filter((t) => t.id !== tabId)
      let newActiveId = state.activeTabId
      if (state.activeTabId === tabId) {
        const closedIndex = state.tabs.findIndex((t) => t.id === tabId)
        newActiveId = newTabs.length > 0
          ? newTabs[Math.min(closedIndex, newTabs.length - 1)].id : null
      }
      return { ...state, tabs: newTabs, activeTabId: newActiveId }
    }
    case 'SET_ACTIVE_TAB': {
      const targetTab = state.tabs.find(t => t.id === action.payload.tabId)
      let dirPath = state.activeExplorerPath
      if (targetTab && !targetTab.projectId) {
        const sep = targetTab.filePath.includes('/') ? '/' : '\\'
        dirPath = targetTab.filePath.substring(0, targetTab.filePath.lastIndexOf(sep))
      }
      return { ...state, activeTabId: action.payload.tabId, activeExplorerPath: dirPath }
    }
    case 'UPDATE_CONTENT': {
      const { tabId, content } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === tabId && !t.projectId ? { ...t, content, isModified: !t.articleId && content !== t.diskContent } : t
        ),
      }
    }
    case 'OPEN_IMPORTED_DOCUMENT': {
      const { fileName, content } = action.payload
      const newTab: Tab = {
        id: `imported_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        filePath: '__draft__',
        fileName: fileName || (state.language === 'ru' ? 'Без названия.md' : 'Untitled.md'),
        content,
        isModified: true,
        scrollTop: 0,
      }
      return {
        ...state,
        tabs: [...state.tabs, newTab],
        activeTabId: newTab.id,
      }
    }
    case 'CREATE_DRAFT_TAB': {
      const { content, fileName } = action.payload
      const existingDraft = state.tabs.find((t) => t.id === 'draft')
      if (existingDraft) {
        return {
          ...state,
          tabs: state.tabs.map((t) =>
            t.id === 'draft' ? { ...t, content, isModified: true } : t
          ),
          activeTabId: 'draft',
        }
      }
      const draftTab: Tab = {
        id: 'draft',
        filePath: '__draft__',
        fileName: fileName || (state.language === 'ru' ? 'Без названия' : 'Untitled'),
        content,
        isModified: true,
        scrollTop: 0,
        isDraft: true,
      }
      return {
        ...state,
        tabs: [...state.tabs, draftTab],
        activeTabId: draftTab.id,
      }
    }
    case 'SAVE_DRAFT_SUCCESS': {
      const { tabId, filePath, fileName, content } = action.payload
      const sep = filePath.includes('/') ? '/' : '\\'
      const dirPath = filePath.substring(0, filePath.lastIndexOf(sep))
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === tabId ? { ...t, filePath, fileName, diskContent: content, isModified: t.content !== content, isDraft: false } : t
        ),
        activeExplorerPath: dirPath,
      }
    }
    case 'SET_FILE_TREE': {
      const folderKey = action.payload.folderPath || '__default__'
      const folderPinned = state.pinnedLocalPathsByFolder[folderKey] || []
      return {
        ...state,
        folderPath: action.payload.folderPath,
        fileTree: action.payload.fileTree,
        pinnedLocalPaths: folderPinned,
      }
    }
    case 'REFRESH_FILE_TREE':
      return state.folderPath === action.payload.folderPath ? { ...state, fileTree: action.payload.fileTree } : state
    case 'SET_PUBLICATION': {
      const { articleId, title, edition } = action.payload
      return { ...state, tabs: state.tabs.map(tab => tab.articleId === articleId
        ? { ...tab, fileName: title, edition } : tab) }
    }
    case 'MARK_SAVED': {
      const { tabId, filePath, content } = action.payload
      return { ...state, tabs: state.tabs.map((t) =>
        t.id !== tabId || (filePath !== undefined && filePath !== t.filePath) ? t
          : { ...t, diskContent: content ?? t.diskContent, isModified: content !== undefined && t.content !== content }
      )}
    }
    case 'START_CREATING':
      return { ...state, creating: { type: action.payload.itemType, targetPath: action.payload.targetPath } }
    case 'STOP_CREATING':
      return { ...state, creating: null }
    case 'START_RENAMING':
      return { ...state, renaming: { path: action.payload.path, type: action.payload.itemType, pinnedRoot: action.payload.pinnedRoot } }
    case 'STOP_RENAMING':
      return { ...state, renaming: null }
    case 'RENAME_TAB_PATHS': {
      const { oldPath, newPath } = action.payload
      const sep = oldPath.includes('/') ? '/' : '\\'
      const newTabs = state.tabs.map(tab => {
        if (tab.filePath === oldPath) {
          const newName = newPath.substring(newPath.lastIndexOf(sep) + 1)
          return { ...tab, filePath: newPath, fileName: newName }
        }
        if (tab.filePath.startsWith(oldPath + sep)) {
          const updatedPath = movedPath(tab.filePath, oldPath, newPath)
          return { ...tab, filePath: updatedPath }
        }
        return tab
      })
      const remap = (path: string) => movedPath(path, oldPath, newPath)
      const active = newTabs.find(tab => tab.id === state.activeTabId)
      const activeExplorerPath = active?.filePath === newPath
        ? window.api.dirname(newPath)
        : state.activeExplorerPath && remap(state.activeExplorerPath)
      const pinnedLocalPaths = state.pinnedLocalPaths.map(remap)
      const next = { ...state, tabs: newTabs, activeExplorerPath }
      if (!state.folderPath || pinnedLocalPaths.every((p, i) => p === state.pinnedLocalPaths[i])) return next
      const pinnedLocalPathsByFolder = { ...state.pinnedLocalPathsByFolder, [state.folderPath]: pinnedLocalPaths }
      window.api.storeSet('pinnedLocalPathsByFolder', pinnedLocalPathsByFolder).catch(() => {})
      return { ...next, pinnedLocalPaths, pinnedLocalPathsByFolder }
    }
    case 'SET_ACTIVE_EXPLORER_PATH':
      return { ...state, activeExplorerPath: action.payload.path }
    case 'SET_THEME':
      return {
        ...state,
        theme: action.payload.theme,
        activeTheme: action.payload.activeTheme || state.activeTheme,
      }
    case 'SET_THEME_SLOTS':
      return {
        ...state,
        lightThemeId: action.payload.lightThemeId ?? state.lightThemeId,
        darkThemeId: action.payload.darkThemeId ?? state.darkThemeId,
        theme: action.payload.themeMode ?? state.theme,
        activeTheme: action.payload.activeTheme ?? state.activeTheme,
      }
    case 'SET_CUSTOM_THEMES':
      return { ...state, customThemes: action.payload.customThemes }
    case 'SET_LANGUAGE':
      return { ...state, language: action.payload.language }
    case 'SET_TOC_LAYOUT_MODE':
      return { ...state, tocLayoutMode: action.payload.mode }
    case 'SET_STATS_LAYOUT_MODE':
      return { ...state, statsLayoutMode: action.payload.mode }
    case 'SET_EDITOR_MODE':
      return { ...state, editorMode: action.payload.mode }
    case 'RELOAD_LOCAL_TAB': {
      const { previous, content } = action.payload
      return { ...state, tabs: state.tabs.map(tab =>
        tab.id === previous.id && tab.filePath === previous.filePath &&
        tab.content === previous.content && tab.diskContent === previous.diskContent &&
        tab.isModified === previous.isModified
          ? { ...tab, content, diskContent: content, isModified: false } : tab
      ) }
    }
    case 'SET_AUTOSAVE':
      return { ...state, autosave: action.payload.enabled }
    case 'SET_SHOW_STATS':
      return { ...state, showStats: action.payload.enabled }
    case 'SET_WORD_LIMIT':
      return { ...state, wordLimit: action.payload }
    case 'SET_ACTIVE_TOC':
      if (state.activeToc.length === action.payload.length && action.payload.every((item, index) => {
        const old = state.activeToc[index]
        return item.id === old.id && item.text === old.text && item.level === old.level &&
          item.pos === old.pos && item.active === old.active
      })) return state
      return { ...state, activeToc: action.payload }
    case 'SET_TYPEWRITER_MODE':
      return { ...state, typewriterMode: action.payload.enabled }
    case 'SET_FOCUS_MODE':
      return { ...state, focusMode: action.payload.mode }
    case 'SET_SHOW_EMPTY_FOLDERS':
      return { ...state, showEmptyFolders: action.payload.enabled }
    case 'CLOSE_OTHER_TABS': {
      const keepTab = state.tabs.find(t => t.id === action.payload.tabId)
      if (!keepTab) return state
      return { ...state, tabs: [keepTab], activeTabId: keepTab.id }
    }
    case 'SAVE_SCROLL_POSITION':
      return { ...state, tabs: state.tabs.map(t =>
        t.id === action.payload.tabId ? { ...t, scrollTop: action.payload.scrollTop } : t
      )}
    case 'SET_TEXT_ZOOM':
      return { ...state, textZoom: action.payload.zoom }
    case 'SET_DOCUMENT_ZOOM':
      return { ...state, documentZoom: action.payload.zoom }
    case 'REORDER_TABS': {
      const { fromIndex, toIndex } = action.payload
      const newTabs = [...state.tabs]
      const [moved] = newTabs.splice(fromIndex, 1)
      newTabs.splice(toIndex, 0, moved)
      return { ...state, tabs: newTabs }
    }
    case 'SET_SIDEBAR_MODE':
      return { ...state, sidebarMode: action.payload.mode }
    case 'SET_ONLINE_ARTICLES':
      return { ...state, onlineArticles: action.payload.articles }
    case 'CLEAR_ONLINE_WORKSPACE': {
      const tabs = state.tabs.filter(isLocalTab)
      const current = tabs.find(tab => tab.id === state.activeTabId)
      const activeIndex = state.tabs.findIndex(tab => tab.id === state.activeTabId)
      const next = current ?? state.tabs.slice(activeIndex + 1).find(isLocalTab) ?? tabs[tabs.length - 1]
      const nextPath = next?.filePath
      const nextFolder = nextPath && nextPath !== '__draft__'
        ? nextPath.slice(0, Math.max(nextPath.lastIndexOf('/'), nextPath.lastIndexOf('\\')))
        : state.folderPath
      return {
        ...state,
        tabs,
        activeTabId: next?.id ?? null,
        activeExplorerPath: current ? state.activeExplorerPath : nextFolder,
        sidebarMode: 'local',
        onlineArticles: [],
        collabStatus: 'idle',
        creating: state.creating?.targetPath === '__online__' ? null : state.creating,
        renaming: state.renaming?.path.startsWith('__online__/') ? null : state.renaming,
      }
    }
    case 'SET_SUGGESTION_MODE':
      return {
        ...state,
        tabs: state.tabs.map(t =>
          t.id === action.payload.tabId ? { ...t, suggestionMode: t.articleId ? action.payload.active : false } : t
        ),
      }
    case 'TOGGLE_SIDEBAR': {
      const nextOpen = !state.sidebarOpen
      window.api.storeSet('sidebarOpen', nextOpen).catch(() => {})
      return { ...state, sidebarOpen: nextOpen }
    }
    case 'SET_SIDEBAR_OPEN': {
      window.api.storeSet('sidebarOpen', action.payload.open).catch(() => {})
      return { ...state, sidebarOpen: action.payload.open }
    }
    case 'TOGGLE_TAB_BAR': {
      const nextOpen = !state.tabBarOpen
      window.api.storeSet('tabBarOpen', nextOpen).catch(() => {})
      return { ...state, tabBarOpen: nextOpen }
    }
    case 'SET_TAB_BAR_OPEN': {
      window.api.storeSet('tabBarOpen', action.payload.open).catch(() => {})
      return { ...state, tabBarOpen: action.payload.open }
    }
    case 'PIN_LOCAL_PATH': {
      const folderKey = state.folderPath || '__default__'
      const currentPinned = state.pinnedLocalPathsByFolder[folderKey] || []
      const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      if (currentPinned.some(p => norm(p) === norm(action.payload.path))) return state
      const nextForFolder = [...currentPinned, action.payload.path]
      const nextByFolder = { ...state.pinnedLocalPathsByFolder, [folderKey]: nextForFolder }
      window.api.storeSet('pinnedLocalPathsByFolder', nextByFolder).catch(() => {})
      return { ...state, pinnedLocalPathsByFolder: nextByFolder, pinnedLocalPaths: nextForFolder }
    }
    case 'UNPIN_LOCAL_PATH': {
      const folderKey = state.folderPath || '__default__'
      const currentPinned = state.pinnedLocalPathsByFolder[folderKey] || []
      const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      const nextForFolder = currentPinned.filter(p => norm(p) !== norm(action.payload.path))
      const nextByFolder = { ...state.pinnedLocalPathsByFolder, [folderKey]: nextForFolder }
      window.api.storeSet('pinnedLocalPathsByFolder', nextByFolder).catch(() => {})
      return { ...state, pinnedLocalPathsByFolder: nextByFolder, pinnedLocalPaths: nextForFolder }
    }
    case 'REORDER_PINNED_LOCAL_PATHS': {
      const folderKey = state.folderPath || '__default__'
      const nextByFolder = { ...state.pinnedLocalPathsByFolder, [folderKey]: action.payload.paths }
      window.api.storeSet('pinnedLocalPathsByFolder', nextByFolder).catch(() => {})
      return { ...state, pinnedLocalPathsByFolder: nextByFolder, pinnedLocalPaths: action.payload.paths }
    }
    case 'PIN_ONLINE_ARTICLE': {
      if (state.pinnedOnlineArticleIds.includes(action.payload.articleId)) return state
      const next = [...state.pinnedOnlineArticleIds, action.payload.articleId]
      window.api.storeSet('pinnedOnlineArticleIds', next).catch(() => {})
      return { ...state, pinnedOnlineArticleIds: next }
    }
    case 'UNPIN_ONLINE_ARTICLE': {
      const next = state.pinnedOnlineArticleIds.filter(id => id !== action.payload.articleId)
      window.api.storeSet('pinnedOnlineArticleIds', next).catch(() => {})
      return { ...state, pinnedOnlineArticleIds: next }
    }
    case 'REORDER_PINNED_ONLINE_ARTICLES': {
      window.api.storeSet('pinnedOnlineArticleIds', action.payload.articleIds).catch(() => {})
      return { ...state, pinnedOnlineArticleIds: action.payload.articleIds }
    }
    case 'SET_PINNED_ITEMS': {
      const folderKey = state.folderPath || '__default__'
      const byFolder = action.payload.localPathsByFolder ?? state.pinnedLocalPathsByFolder
      const folderPinned = byFolder[folderKey] ?? action.payload.localPaths ?? state.pinnedLocalPaths
      return {
        ...state,
        pinnedLocalPathsByFolder: byFolder,
        pinnedLocalPaths: folderPinned,
        pinnedOnlineArticleIds: action.payload.onlineArticleIds ?? state.pinnedOnlineArticleIds,
      }
    }
    case 'SET_COLLAB_STATUS':
      return { ...state, collabStatus: action.payload.status }
    default:
      return state
  }
}

// ============================================================
// Контекст
// ============================================================
interface EditorContextValue {
  userRole: ArticleRole | null
  state: AppState
  dispatch: React.Dispatch<AppAction>
  openFile: (filePath: string, fileName: string) => Promise<void>
  saveActiveFile: () => Promise<void>
  hasUnsavedChanges: () => boolean
  openFolder: () => Promise<void>
  openFileViaDialog: () => Promise<void>
  importFileViaDialog: () => Promise<void>
  saveActiveFileAs: () => Promise<void>
  createFile: (fileName: string, targetPath: string) => Promise<void>
  createFolder: (folderName: string, targetPath: string) => Promise<void>
  refreshFileTree: () => Promise<void>
  startCreating: (type: 'file' | 'folder', customTargetPath?: string) => void
  setActiveExplorerPath: (path: string | null) => void
  renameItem: (oldPath: string, newName: string, type: 'file' | 'folder') => Promise<void>
  deleteItem: (path: string, type: 'file' | 'folder', name: string) => Promise<void>
  showInExplorer: (path: string) => void
  startRenaming: (path: string, type: 'file' | 'folder', pinnedRoot?: string) => void
  moveItem: (sourcePath: string, targetDirPath: string) => Promise<void>
  moveTab: (tabId: string) => Promise<void>
  closeTab: (tabId: string) => Promise<void>
  setLanguage: (language: Locale) => Promise<void>
  t: (key: TranslationKey, params?: Record<string, string | number>) => string
  setEditorMode: (mode: EditorMode) => Promise<void>
  refreshTab: (tabId: string) => void
  setAutosave: (enabled: boolean) => Promise<void>
  setShowStats: (enabled: boolean) => Promise<void>
  setWordLimit: (limit: WordLimit) => Promise<void>
  setTypewriterMode: (enabled: boolean) => Promise<void>
  setFocusMode: (mode: FocusMode) => Promise<void>
  setShowEmptyFolders: (enabled: boolean) => Promise<void>
  setTextZoom: (zoom: number) => void
  setDocumentZoom: (zoom: number) => void
  getRecentFiles: () => Promise<string[]>
  getRecentFolders: () => Promise<string[]>
  clearRecentFiles: () => Promise<void>
  clearRecentFolders: () => Promise<void>
  removeRecentFile: (filePath: string) => Promise<void>
  removeRecentFolder: (folderPath: string) => Promise<void>
  pinLocalPath: (path: string) => void
  unpinLocalPath: (path: string) => void
  reorderPinnedLocalPaths: (paths: string[]) => void
  pinOnlineArticle: (articleId: number) => void
  unpinOnlineArticle: (articleId: number) => void
  reorderPinnedOnlineArticles: (articleIds: number[]) => void
  createOnlineArticle: (title: string) => Promise<any>
  // --- Online articles ---
  fetchOnlineArticles: () => Promise<void>
  openOnlineArticle: (id: number) => Promise<void>
  saveOnlineArticle: (tabId: string) => Promise<void>
  deleteOnlineArticle: (id: number) => Promise<void>
  renameOnlineArticle: (id: number, title: string) => Promise<void>
  duplicateOnlineArticle: (id: number) => Promise<void>
  downloadOnlineArticle: (tabId: string) => Promise<void>
  setSidebarMode: (mode: 'local' | 'online') => void
  toggleSidebar: () => void
  setSidebarOpen: (open: boolean) => void
  toggleTabBar: () => void
  setTabBarOpen: (open: boolean) => void
  setTocLayoutMode: (mode: TocLayoutMode) => void
  setStatsLayoutMode: (mode: StatsLayoutMode) => void
  setTheme: (theme: ThemeMode, customThemeObj?: AppTheme) => Promise<void>
  setThemeMode: (mode: ThemeMode) => Promise<void>
  setLightThemeId: (themeId: string) => Promise<void>
  setDarkThemeId: (themeId: string) => Promise<void>
  saveCustomTheme: (theme: AppTheme) => Promise<boolean>
  deleteCustomTheme: (themeId: string) => Promise<boolean>
  exportTheme: (theme: AppTheme) => Promise<boolean>
  importThemes: () => Promise<AppTheme[] | null>
  applyLiveTheme: (theme: AppTheme) => void
  confirmDelete: (itemName: string, detail?: string) => Promise<boolean>
  confirmExit: (fileNames: string[]) => Promise<'save' | 'discard' | 'cancel'>
}

const EditorContext = createContext<EditorContextValue | null>(null)
const TranslationContext = createContext<EditorContextValue['t'] | null>(null)

// These subscriptions deliberately exclude document content and scroll positions.
const panelFields = [
  'activeTabId', 'editorMode', 'sidebarOpen', 'tabBarOpen', 'sidebarMode', 'autosave', 'collabStatus',
  'showEmptyFolders', 'showStats', 'typewriterMode', 'statsLayoutMode', 'tocLayoutMode',
  'activeToc', 'activeExplorerPath', 'folderPath', 'fileTree', 'creating', 'renaming',
  'pinnedLocalPaths', 'pinnedOnlineArticleIds', 'onlineArticles',
] as const satisfies readonly (keyof AppState)[]
const panelActions = [
  'userRole', 'setEditorMode', 'toggleSidebar', 'toggleTabBar',
  't', 'dispatch', 'openFolder', 'openFile', 'createFile', 'createFolder', 'startCreating',
  'setActiveExplorerPath', 'refreshFileTree', 'setShowEmptyFolders', 'startRenaming', 'renameItem',
  'deleteItem', 'showInExplorer', 'moveItem', 'setSidebarMode', 'fetchOnlineArticles', 'openOnlineArticle',
  'deleteOnlineArticle', 'confirmDelete', 'renameOnlineArticle', 'duplicateOnlineArticle', 'pinLocalPath',
  'unpinLocalPath', 'reorderPinnedLocalPaths', 'pinOnlineArticle', 'unpinOnlineArticle', 'createOnlineArticle',
  'reorderPinnedOnlineArticles', 'closeTab', 'moveTab', 'setAutosave', 'setShowStats', 'setTypewriterMode',
] as const satisfies readonly (keyof EditorContextValue)[]

function useFields<T, K extends keyof T>(source: T, keys: readonly K[]) {
  // Both key lists are module constants, so dependency order and length are fixed.
  return React.useMemo(() => {
    const result = {} as Pick<T, K>
    for (const key of keys) result[key] = source[key]
    return result
  }, keys.map(key => source[key]))
}

function usePanelValue(editor: EditorContextValue) {
  const fields = useFields(editor.state, panelFields)
  const actions = useFields(editor, panelActions)
  const last = useRef<ReturnType<typeof panelTabs>>()
  const tabs = panelTabs(editor.state.tabs, last.current)
  useLayoutEffect(() => { last.current = tabs }, [tabs])
  return React.useMemo(() => ({ ...actions, state: { ...fields, tabs } }), [fields, actions, tabs])
}

const PanelContext = createContext<ReturnType<typeof usePanelValue> | null>(null)

export function useEditorPanels() {
  const value = useContext(PanelContext)
  if (!value) throw new Error('Missing EditorProvider')
  return value
}

export function useEditorTranslation() {
  const t = useContext(TranslationContext)
  if (!t) throw new Error('Missing EditorProvider')
  return t
}

function isLocalTab(tab: Tab) {
  return tab.articleId == null && !tab.filePath.startsWith('__online__/')
}

export function EditorProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(appReducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state
  // The visual editor buffers input. Commit pending updates before deciding
  // whether the current document needs saving, even within the same click.
  const flushEditor = useCallback(() => {
    flushSync(() => { window.dispatchEvent(new Event('editor-flush-sync')) })
    return stateRef.current
  }, [])
  const { user } = useAuth()
  const userId = user?.id
  const userRole = useArticleRole(state.tabs.find(tab => tab.id === state.activeTabId)?.articleId ?? null, user)
  const previousUserId = useRef(userId)
  useLayoutEffect(() => {
    if (previousUserId.current !== undefined && previousUserId.current !== userId) {
      dispatch({ type: 'CLEAR_ONLINE_WORKSPACE' })
    }
    previousUserId.current = userId
  }, [userId])

  // --- Инициализация темы, языка и autosave при загрузке ---
  useEffect(() => {
    (async () => {
      try {
        const [customThemes, allSettings] = await Promise.all([
          window.api.getCustomThemes?.() || Promise.resolve([]),
          (window.api.storeGetAll ? window.api.storeGetAll() : Promise.resolve({})) as Promise<Record<string, unknown>>,
        ])
        dispatch({ type: 'SET_CUSTOM_THEMES', payload: { customThemes } })

        const getSetting = (key: string, fallback?: unknown) => {
          return key in allSettings ? allSettings[key] : fallback
        }

        const themeMode = (getSetting('theme', 'dark') as ThemeMode) || 'dark'
        const lightThemeId = (getSetting('lightThemeId', 'light') as string) || 'light'
        const darkThemeId = (getSetting('darkThemeId', 'dark') as string) || 'dark'

        const findTheme = (id: string) => {
          return BUILTIN_THEMES.find(t => t.id === id) || customThemes.find((t: AppTheme) => t.id === id)
        }

        let activeTheme: AppTheme = DARK_THEME
        if (themeMode === 'light') {
          activeTheme = findTheme(lightThemeId) || LIGHT_THEME
        } else if (themeMode === 'dark') {
          activeTheme = findTheme(darkThemeId) || DARK_THEME
        } else {
          const isDarkOS = window.matchMedia('(prefers-color-scheme: dark)').matches
          activeTheme = findTheme(isDarkOS ? darkThemeId : lightThemeId) || (isDarkOS ? DARK_THEME : LIGHT_THEME)
        }

        dispatch({
          type: 'SET_THEME_SLOTS',
          payload: { themeMode, lightThemeId, darkThemeId, activeTheme },
        })
        applyCustomThemeToDOM(activeTheme)

        const savedLang = getSetting('language') as Locale | undefined
        const language = savedLang === 'ru' ? 'ru' : 'en'
        dispatch({ type: 'SET_LANGUAGE', payload: { language } })
        applyLanguageToDOM(language)

        const savedTocLayoutMode = getSetting('tocLayoutMode') as TocLayoutMode | undefined
        if (savedTocLayoutMode) dispatch({ type: 'SET_TOC_LAYOUT_MODE', payload: { mode: savedTocLayoutMode } })

        const savedStatsLayoutMode = getSetting('statsLayoutMode') as StatsLayoutMode | undefined
        if (savedStatsLayoutMode) dispatch({ type: 'SET_STATS_LAYOUT_MODE', payload: { mode: savedStatsLayoutMode } })

        const savedAutosave = getSetting('autosave') as boolean | undefined
        dispatch({ type: 'SET_AUTOSAVE', payload: { enabled: savedAutosave !== false } })

        const savedStats = getSetting('showStats') as boolean | undefined
        dispatch({ type: 'SET_SHOW_STATS', payload: { enabled: savedStats !== false } })

        const savedWordLimit = getSetting('wordLimit') as WordLimit | undefined
        if (
          typeof savedWordLimit?.enabled === 'boolean' &&
          (savedWordLimit.type === 'chars' || savedWordLimit.type === 'words') &&
          Number.isInteger(savedWordLimit.value) && savedWordLimit.value > 0
        ) {
          dispatch({ type: 'SET_WORD_LIMIT', payload: savedWordLimit })
        }

        const savedTypewriter = getSetting('typewriterMode') as boolean | undefined
        dispatch({ type: 'SET_TYPEWRITER_MODE', payload: { enabled: savedTypewriter === true } })

        const savedFocusMode = getSetting('focusMode') as FocusMode | undefined
        dispatch({ type: 'SET_FOCUS_MODE', payload: { mode: savedFocusMode || 'none' } })

        const savedEmptyFolders = getSetting('showEmptyFolders') as boolean | undefined
        dispatch({ type: 'SET_SHOW_EMPTY_FOLDERS', payload: { enabled: savedEmptyFolders !== false } })

        const savedEditorMode = getSetting('editorMode') as EditorMode | undefined
        if (savedEditorMode) dispatch({ type: 'SET_EDITOR_MODE', payload: { mode: savedEditorMode } })

        const savedSidebarOpen = getSetting('sidebarOpen') as boolean | undefined
        if (savedSidebarOpen !== undefined) dispatch({ type: 'SET_SIDEBAR_OPEN', payload: { open: savedSidebarOpen } })

        const savedTabBarOpen = getSetting('tabBarOpen') as boolean | undefined
        if (savedTabBarOpen !== undefined) dispatch({ type: 'SET_TAB_BAR_OPEN', payload: { open: savedTabBarOpen } })

        const savedTextZoom = getSetting('textZoom') as number | undefined
        if (savedTextZoom) dispatch({ type: 'SET_TEXT_ZOOM', payload: { zoom: savedTextZoom } })

        const savedDocZoom = getSetting('documentZoom') as number | undefined
        if (savedDocZoom) dispatch({ type: 'SET_DOCUMENT_ZOOM', payload: { zoom: savedDocZoom } })

        let savedPinnedByFolder = getSetting('pinnedLocalPathsByFolder') as Record<string, string[]> | undefined
        if (!savedPinnedByFolder || typeof savedPinnedByFolder !== 'object') {
          savedPinnedByFolder = {}
          const savedPinnedLocal = getSetting('pinnedLocalPaths')
          if (Array.isArray(savedPinnedLocal) && savedPinnedLocal.length > 0) {
            savedPinnedByFolder['__default__'] = savedPinnedLocal as string[]
          }
        }
        const savedPinnedOnline = getSetting('pinnedOnlineArticleIds')
        dispatch({
          type: 'SET_PINNED_ITEMS',
          payload: {
            localPathsByFolder: savedPinnedByFolder,
            onlineArticleIds: Array.isArray(savedPinnedOnline) ? (savedPinnedOnline as number[]) : [],
          },
        })

        const lastFolder = getSetting('lastFolderPath') as string | undefined
        if (lastFolder) {
          try {
            const fileTree = await window.api.readDir(lastFolder)
            // Устанавливаем дерево, если удалось прочитать (даже если пусто)
            dispatch({ type: 'SET_FILE_TREE', payload: { folderPath: lastFolder, fileTree } })
          } catch (e) {
            console.error('Не удалось восстановить папку:', e)
          }
        }

        // --- Обработка файлов, переданных при старте (Open with...) ---
        const startupFiles = await window.api.getFilesToOpen()
        console.log('[RENDERER] getFilesToOpen:', startupFiles.length, startupFiles)
        for (const p of startupFiles) {
          const name = p.replace(/^.*[\\/]/, '') || 'untitled.md'
          // Используем dispatch напрямую, так как openFile определен позже
          try {
            const content = await window.api.readFile(p)
            dispatch({ type: 'OPEN_FILE', payload: { filePath: p, fileName: name, content } })
          } catch (err) { /* ignore */ }
        }
      } catch (e) {
        applyCustomThemeToDOM(DARK_THEME)
      }
    })()
  }, [])

  // --- Подписка на изменение системной темы ---
  useEffect(() => {
    if (state.theme !== 'system') return
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (e: MediaQueryListEvent | MediaQueryList) => {
      const isDark = 'matches' in e ? e.matches : mql.matches
      const allThemes = [...BUILTIN_THEMES, ...state.customThemes]
      const targetTheme = allThemes.find(t => t.id === (isDark ? state.darkThemeId : state.lightThemeId)) || (isDark ? DARK_THEME : LIGHT_THEME)
      applyCustomThemeToDOM(targetTheme)
    }
    mql.addEventListener('change', handler)
    return () => mql.removeEventListener('change', handler)
  }, [state.theme, state.darkThemeId, state.lightThemeId, state.customThemes])
  
  // --- Подписка на открытие новых файлов (когда приложение уже запущено) ---
  useEffect(() => {
    const unsubscribe = window.api.onOpenFiles((paths) => {
      console.log('[RENDERER] onOpenFiles received:', paths.length, paths)
      ;(async () => {
        for (const p of paths) {
          const name = p.replace(/^.*[\\/]/, '') || 'untitled.md'
          try {
            const content = await window.api.readFile(p)
            dispatch({ type: 'OPEN_FILE', payload: { filePath: p, fileName: name, content } })
          } catch (err) { /* ignore */ }
        }
      })()
    })
    return unsubscribe
  }, [])

  // --- Недавние файлы ---
  const addRecentFile = useCallback(async (filePath: string) => {
    try {
      const recent = (await window.api.storeGet('recentFiles') as string[] | undefined) || []
      const updated = [filePath, ...recent.filter(f => f !== filePath)].slice(0, 10)
      await window.api.storeSet('recentFiles', updated)
    } catch (e) { /* ignore */ }
  }, [])
  const getRecentFiles = useCallback(async () => {
    try {
      return (await window.api.storeGet('recentFiles') as string[] | undefined) || []
    } catch { return [] }
  }, [])
  const clearRecentFiles = useCallback(async () => {
    try { await window.api.storeSet('recentFiles', []) } catch { /* ignore */ }
  }, [])

  const removeRecentFile = useCallback(async (filePath: string) => {
    try {
      const recent = (await window.api.storeGet('recentFiles') as string[] | undefined) || []
      const updated = recent.filter(f => f !== filePath)
      await window.api.storeSet('recentFiles', updated)
    } catch { /* ignore */ }
  }, [])

  // --- Недавние папки ---
  const addRecentFolder = useCallback(async (folderPath: string) => {
    try {
      const recent = (await window.api.storeGet('recentFolders') as string[] | undefined) || []
      const updated = [folderPath, ...recent.filter(f => f !== folderPath)].slice(0, 10)
      await window.api.storeSet('recentFolders', updated)
    } catch (e) { /* ignore */ }
  }, [])
  const getRecentFolders = useCallback(async () => {
    try {
      return (await window.api.storeGet('recentFolders') as string[] | undefined) || []
    } catch { return [] }
  }, [])
  const clearRecentFolders = useCallback(async () => {
    try { await window.api.storeSet('recentFolders', []) } catch { /* ignore */ }
  }, [])

  const removeRecentFolder = useCallback(async (folderPath: string) => {
    try {
      const recent = (await window.api.storeGet('recentFolders') as string[] | undefined) || []
      const updated = recent.filter(f => f !== folderPath)
      await window.api.storeSet('recentFolders', updated)
    } catch { /* ignore */ }
  }, [])

  // --- Открыть файл ---
  const openFile = useCallback(async (filePath: string, fileName: string) => {
    try {
      const content = await window.api.readFile(filePath)
      dispatch({ type: 'OPEN_FILE', payload: { filePath, fileName, content } })
      addRecentFile(filePath)
    } catch (err) { /* ignore */ }
  }, [addRecentFile])

  // --- Сохранить онлайн-статью ---
  const saveOnlineArticle = useCallback(async (tabId: string) => {
    const session = getToken()
    if (!session) return
    const tab = stateRef.current.tabs.find(t => t.id === tabId)
    if (!tab) return
    try {
      if (tab.articleId) {
        // Content is persisted continuously by collab-server. Only sync title via REST.
        await articlesApi.update(tab.articleId, { title: tab.fileName })
      } else {
        // Create new
        const slug = tab.fileName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')
        const article = await articlesApi.create({ title: tab.fileName, content: tab.content, slug: slug || 'untitled' })
        if (getToken() !== session) return
        // Update the tab with the server-assigned articleId
        dispatch({
          type: 'OPEN_FILE',
          payload: { filePath: `__online__/${article.id}`, fileName: article.title, content: article.content, articleId: article.id }
        })
        dispatch({ type: 'CLOSE_TAB', payload: { tabId } })
        return
      }
      dispatch({ type: 'MARK_SAVED', payload: { tabId: tab.id } })
    } catch (err) { console.error('Ошибка сохранения статьи:', err) }
  }, [])

  // Serialize scans and merge notifications that arrive during an active read.
  const treeRead = useRef<{ root: string; pending: Set<string>; full: boolean; done: Promise<void> }>()
  const refreshFileTree = useCallback(async (paths?: string[]) => {
    const { folderPath: root, fileTree } = stateRef.current
    if (!root) return
    const active = treeRead.current
    if (active?.root === root) {
      if (!paths?.length) active.full = true
      else paths.forEach(path => active.pending.add(path))
      return active.done
    }
    const read = { root, pending: new Set(paths), full: !paths?.length, done: Promise.resolve() }
    treeRead.current = read
    read.done = (async () => {
      let tree = fileTree
      do {
        const changes = [...read.pending]
        const full = read.full || changes.length > 64
        read.pending.clear()
        read.full = false
        try {
          const next = full ? await window.api.readDir(root)
            : await refreshBranches(root, tree, changes, window.api.readBranch).catch(() => window.api.readDir(root))
          if (treeRead.current !== read || stateRef.current.folderPath !== root) return
          if (next !== tree) dispatch({ type: 'REFRESH_FILE_TREE', payload: { folderPath: root, fileTree: next } })
          tree = next
        } catch { /* The folder may have been removed. */ }
      } while ((read.pending.size || read.full) && treeRead.current === read && stateRef.current.folderPath === root)
    })()
    try { await read.done } finally {
      if (treeRead.current === read) treeRead.current = undefined
    }
  }, [])

  const refreshPaths = useCallback(async (...paths: string[]) => {
    const root = stateRef.current.folderPath
    if (!root) return
    const changes = changedPaths(root, ...paths)
    if (changes.length) await refreshFileTree(changes)
  }, [refreshFileTree])

  // --- Сохранить как... ---
  const saveTabAs = useCallback(async (tabId: string | null) => {
    const current = flushEditor()
    const activeTab = current.tabs.find((t) => t.id === (tabId ?? current.activeTabId))
    if (activeTab?.projectId) return false
    const contentToSave = refreshMarkdownContents(activeTab?.content || '')
    try {
      if (activeTab?.articleId && !(await articlesApi.get(activeTab.articleId)).can_download) {
        alert(getTranslation(state.language, 'publish.downloadDenied'))
        return
      }
      const defaultFallback = state.language === 'ru' ? 'Без названия.md' : 'Untitled.md'
      const baseName = (!activeTab || activeTab.filePath === '__draft__')
        ? suggestFileName(contentToSave, defaultFallback)
        : activeTab.fileName

      const defaultPath = state.folderPath
        ? (state.folderPath.endsWith('\\') || state.folderPath.endsWith('/')
            ? `${state.folderPath}${baseName}`
            : `${state.folderPath}/${baseName}`)
        : baseName

      const result = await window.api.saveFileAs(contentToSave, defaultPath)
      if (!result) return
      const sep = result.filePath.includes('/') ? '/' : '\\'
      const fileName = result.filePath.substring(result.filePath.lastIndexOf(sep) + 1) || baseName

      if (activeTab?.filePath === '__draft__') {
        dispatch({
          type: 'SAVE_DRAFT_SUCCESS',
          payload: { tabId: activeTab.id, filePath: result.filePath, fileName, content: contentToSave },
        })
      } else {
        dispatch({ type: 'OPEN_FILE', payload: { filePath: result.filePath, fileName, content: contentToSave } })
      }

      await refreshPaths(result.filePath)
      return true
    } catch (err) {
      console.error('Ошибка сохранения файла как:', err)
    }
  }, [flushEditor, state.folderPath, state.language, refreshPaths])

  const saveActiveFileAs = useCallback(async () => { await saveTabAs(state.activeTabId) }, [saveTabAs, state.activeTabId])

  const [diskConflict, setDiskConflict] = React.useState<{ tab: Tab; disk: string; parts: MergePart[] }>()
  const [diskChoices, chooseDisk] = React.useState<Record<number, string>>({})
  const [resolution, setResolution] = React.useState<string>()
  const saveLocalTab = useCallback(async (tab: Tab, automatic: boolean) => {
    const { id: tabId, filePath, diskContent } = tab
    const content = refreshMarkdownContents(tab.content)
    const saved = await window.api.writeFile(filePath, content, diskContent)
    if (!saved) {
      if (import.meta.env.VITE_FILE_SYNC === 'true' && userId && diskContent !== undefined &&
          await syncStore.byPath(userId, filePath)) {
        const disk = await window.api.readFile(filePath, { silent: true })
        const parts = reconcileMarkdown(markdownText(diskContent), markdownText(content), markdownText(disk))
        if (parts.every(part => 'text' in part)) {
          const value = diskFormat(disk, parts.map(part => 'text' in part ? part.text : '').join(''))
          if (stateRef.current.tabs.find(item => item.id === tabId)?.content !== tab.content ||
              !await window.api.writeFile(filePath, value, disk)) return false
          dispatch({ type: 'RELOAD_LOCAL_TAB', payload: { previous: tab, content: value } })
          return true
        }
        if (!automatic) {
          chooseDisk({})
          setResolution(undefined)
          setDiskConflict({ tab, disk, parts })
        }
        return false
      }
      if (automatic || !window.confirm(getTranslation(stateRef.current.language, 'files.overwriteExternal'))) return false
      await window.api.writeFile(filePath, content)
    }
    if (content !== tab.content) {
      dispatch({ type: 'RELOAD_LOCAL_TAB', payload: { previous: tab, content } })
    }
    dispatch({ type: 'MARK_SAVED', payload: { tabId, filePath, content } })
    return true
  }, [userId])

  // --- Сохранить ---
  const saveCurrentTab = useCallback(async (automatic: boolean) => {
    const current = flushEditor()
    const activeTab = current.tabs.find((t) => t.id === current.activeTabId)
    if (activeTab?.projectId) return
    if (!activeTab || activeTab.filePath === '__draft__') {
      if (!automatic) await saveActiveFileAs()
      return
    }
    if (!isLocalTab(activeTab)) {
      await saveOnlineArticle(activeTab.id)
      return
    }
    try {
      await saveLocalTab(activeTab, automatic)
    } catch (err) {
      console.error('Ошибка сохранения файла:', err)
    }
  }, [flushEditor, saveOnlineArticle, saveActiveFileAs, saveLocalTab])
  const saveActiveFile = useCallback(() => saveCurrentTab(false), [saveCurrentTab])

  // --- Открыть папку ---
  const openFolder = useCallback(async () => {
    try {
      const folderPath = await window.api.openFolder()
      if (!folderPath) return
      const fileTree: FileEntry[] = await window.api.readDir(folderPath)
      dispatch({ type: 'SET_FILE_TREE', payload: { folderPath, fileTree } })
      await window.api.storeSet('lastFolderPath', folderPath)
      addRecentFolder(folderPath)
    } catch (err) { /* ignore */ }
  }, [addRecentFolder])

 
  // --- Открыть файл через диалог ---
  const openFileViaDialog = useCallback(async () => {
    try {
      const result = await window.api.openFile()
      if (!result) return
      if (result.isImported) {
        dispatch({
          type: 'OPEN_IMPORTED_DOCUMENT',
          payload: { fileName: result.fileName, content: result.content },
        })
      } else {
        const fileName = result.fileName || result.filePath.replace(/^.*[/\\]/, '') || 'untitled.md'
        dispatch({ type: 'OPEN_FILE', payload: { filePath: result.filePath, fileName, content: result.content } })
        addRecentFile(result.filePath)
      }
    } catch (err) { /* ignore */ }
  }, [addRecentFile])

  // --- Импортировать файл через диалог ---
  const importFileViaDialog = useCallback(async () => {
    try {
      const result = await window.api.importFile()
      if (!result) return
      dispatch({
        type: 'OPEN_IMPORTED_DOCUMENT',
        payload: { fileName: result.fileName, content: result.content },
      })
    } catch (err) { /* ignore */ }
  }, [])

  // --- Создать .md файл ---
  const createFile = useCallback(async (fileName: string, targetPath: string) => {
    try {
      const fullName = isMarkdownFile(fileName) ? fileName : fileName + '.md'
      const sep = targetPath.includes('/') ? '/' : '\\'
      const filePath = targetPath + sep + fullName
      await window.api.writeFile(filePath, '')
      dispatch({ type: 'OPEN_FILE', payload: { filePath, fileName: fullName, content: '' } })
      
      await refreshPaths(filePath)
      dispatch({ type: 'STOP_CREATING' })
    } catch (err) {
      console.error('Ошибка создания файла:', err)
      dispatch({ type: 'STOP_CREATING' })
    }
  }, [refreshPaths])

  // --- Создать подпапку ---
  const createFolder = useCallback(async (folderName: string, targetPath: string) => {
    try {
      const sep = targetPath.includes('/') ? '/' : '\\'
      const dirPath = targetPath + sep + folderName
      await window.api.createDir(dirPath)
      
      await refreshPaths(dirPath)
      dispatch({ type: 'STOP_CREATING' })
    } catch (err) {
      console.error('Ошибка создания папки:', err)
      dispatch({ type: 'STOP_CREATING' })
    }
  }, [refreshPaths])

  // --- Найти тему по ID ---
  const findThemeById = useCallback((id: string, customList?: AppTheme[]): AppTheme => {
    const list = customList || state.customThemes
    const allThemes = [...BUILTIN_THEMES, ...list]
    return allThemes.find(t => t.id === id) || (id === 'light' || id === 'peachy' ? LIGHT_THEME : DARK_THEME)
  }, [state.customThemes])

  // --- Установить режим темы (light | dark | system) ---
  const setThemeMode = useCallback(async (mode: ThemeMode) => {
    let targetTheme: AppTheme = DARK_THEME
    if (mode === 'light') {
      targetTheme = findThemeById(state.lightThemeId)
    } else if (mode === 'dark') {
      targetTheme = findThemeById(state.darkThemeId)
    } else {
      const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      targetTheme = findThemeById(isDark ? state.darkThemeId : state.lightThemeId)
    }

    dispatch({ type: 'SET_THEME', payload: { theme: mode, activeTheme: targetTheme } })
    applyCustomThemeToDOM(targetTheme)
    try { await window.api.storeSet('theme', mode) } catch (e) { /* ignore */ }
  }, [state.lightThemeId, state.darkThemeId, findThemeById])

  // --- Установить дневную тему ---
  const setLightThemeId = useCallback(async (themeId: string) => {
    const themeObj = findThemeById(themeId)
    const isCurrentlyLight = state.theme === 'light' || (state.theme === 'system' && !window.matchMedia('(prefers-color-scheme: dark)').matches)
    dispatch({
      type: 'SET_THEME_SLOTS',
      payload: {
        lightThemeId: themeId,
        activeTheme: isCurrentlyLight ? themeObj : state.activeTheme,
      },
    })
    if (isCurrentlyLight) {
      applyCustomThemeToDOM(themeObj)
    }
    try { await window.api.storeSet('lightThemeId', themeId) } catch (e) { /* ignore */ }
  }, [state.theme, state.activeTheme, findThemeById])

  // --- Установить ночную тему ---
  const setDarkThemeId = useCallback(async (themeId: string) => {
    const themeObj = findThemeById(themeId)
    const isCurrentlyDark = state.theme === 'dark' || (state.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    dispatch({
      type: 'SET_THEME_SLOTS',
      payload: {
        darkThemeId: themeId,
        activeTheme: isCurrentlyDark ? themeObj : state.activeTheme,
      },
    })
    if (isCurrentlyDark) {
      applyCustomThemeToDOM(themeObj)
    }
    try { await window.api.storeSet('darkThemeId', themeId) } catch (e) { /* ignore */ }
  }, [state.theme, state.activeTheme, findThemeById])

  // --- Установить тему (совместимость) ---
  const setTheme = useCallback(async (themeId: ThemeMode, customThemeObj?: AppTheme) => {
    if (themeId === 'light' || themeId === 'dark' || themeId === 'system') {
      await setThemeMode(themeId)
      return
    }
    const themeObj = customThemeObj || findThemeById(themeId)
    const themeMode = themeObj.baseTheme
    const slot = themeMode === 'light' ? 'lightThemeId' : 'darkThemeId'
    dispatch({
      type: 'SET_THEME_SLOTS',
      payload: { [slot]: themeObj.id, themeMode, activeTheme: themeObj },
    })
    applyCustomThemeToDOM(themeObj)
    try {
      await window.api.storeSet(slot, themeObj.id)
      await window.api.storeSet('theme', themeMode)
    } catch (e) { /* ignore */ }
  }, [setThemeMode, findThemeById])

  // --- Сохранить пользовательскую тему ---
  const saveCustomTheme = useCallback(async (theme: AppTheme): Promise<boolean> => {
    const success = await window.api.saveCustomTheme(theme)
    if (success) {
      const updatedThemes = (await window.api.getCustomThemes()) || []
      dispatch({ type: 'SET_CUSTOM_THEMES', payload: { customThemes: updatedThemes } })
      if (state.theme === theme.id) {
        dispatch({ type: 'SET_THEME', payload: { theme: theme.id, activeTheme: theme } })
        applyCustomThemeToDOM(theme)
      }
    }
    return success
  }, [state.theme])

  // --- Удалить пользовательскую тему ---
  const deleteCustomTheme = useCallback(async (themeId: string): Promise<boolean> => {
    const success = await window.api.deleteCustomTheme(themeId)
    if (success) {
      const updatedThemes = (await window.api.getCustomThemes()) || []
      dispatch({ type: 'SET_CUSTOM_THEMES', payload: { customThemes: updatedThemes } })
      if (state.theme === themeId) {
        await setTheme('dark')
      }
    }
    return success
  }, [state.theme, setTheme])

  // --- Экспорт темы ---
  const exportTheme = useCallback(async (theme: AppTheme): Promise<boolean> => {
    return window.api.exportTheme(theme)
  }, [])

  // --- Импорт тем ---
  const importThemes = useCallback(async (): Promise<AppTheme[] | null> => {
    const imported = await window.api.importThemes()
    if (imported && imported.length > 0) {
      const updatedThemes = (await window.api.getCustomThemes()) || []
      dispatch({ type: 'SET_CUSTOM_THEMES', payload: { customThemes: updatedThemes } })
      await setTheme(imported[0].id, imported[0])
      return imported
    }
    return null
  }, [setTheme])

  // --- Применить тему вживую (live preview) ---
  const applyLiveTheme = useCallback((theme: AppTheme) => {
    applyCustomThemeToDOM(theme)
  }, [])

  // --- Установить язык ---
  const setLanguage = useCallback(async (language: Locale) => {
    dispatch({ type: 'SET_LANGUAGE', payload: { language } })
    applyLanguageToDOM(language)
    try { await window.api.storeSet('language', language) } catch (e) { /* ignore */ }
  }, [])

  // --- Функция перевода t(key, params) ---
  const t = useCallback((key: TranslationKey, params?: Record<string, string | number>) => {
    return getTranslation(state.language, key, params)
  }, [state.language])

  // --- Установить режим редактирования (глобальный) ---
  const setEditorMode = useCallback(async (mode: EditorMode) => {
    dispatch({ type: 'SET_EDITOR_MODE', payload: { mode } })
    try { await window.api.storeSet('editorMode', mode) } catch (e) { /* ignore */ }
  }, [])

  // --- Масштаб текста (Ctrl+Shift++/-) ---
  const textZoomTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const setTextZoom = useCallback((zoom: number) => {
    const clamped = Math.max(50, Math.min(200, zoom))
    dispatch({ type: 'SET_TEXT_ZOOM', payload: { zoom: clamped } })
    
    if (textZoomTimeoutRef.current) clearTimeout(textZoomTimeoutRef.current)
    textZoomTimeoutRef.current = setTimeout(() => {
      window.api.storeSet('textZoom', clamped).catch(() => {})
    }, 500)
  }, [])

  // --- Масштаб документа (Ctrl+Scroll, Ctrl+Alt++/-) ---
  const docZoomTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const setDocumentZoom = useCallback((zoom: number) => {
    const clamped = Math.max(50, Math.min(300, zoom))
    dispatch({ type: 'SET_DOCUMENT_ZOOM', payload: { zoom: clamped } })
    
    if (docZoomTimeoutRef.current) clearTimeout(docZoomTimeoutRef.current)
    docZoomTimeoutRef.current = setTimeout(() => {
      window.api.storeSet('documentZoom', clamped).catch(() => {})
    }, 500)
  }, [])

  const localReads = useRef(new Map<string, { manual: boolean }>())
  const reloadLocalTab = useCallback(async (previous: Tab, manual = false) => {
    if (!isLocalTab(previous) || previous.filePath === '__draft__' || (!manual && previous.isModified)) return
    const language = stateRef.current.language
    if (!manual && localReads.current.get(previous.id)?.manual) return
    const request = { manual }
    localReads.current.set(previous.id, request)
    try {
      const content = await window.api.readFile(previous.filePath, { silent: true })
      if (localReads.current.get(previous.id) !== request) return
      const current = stateRef.current.tabs.find(tab => tab.id === previous.id)
      if (!current || current.filePath !== previous.filePath || current.diskContent !== previous.diskContent) return
      if (content === current.content && !current.isModified) return
      if (current.isModified && (!manual || (content !== current.content &&
        !window.confirm(getTranslation(language, 'files.reloadDiscard'))))) return
      if (stateRef.current.activeTabId === current.id) {
        window.dispatchEvent(new CustomEvent('editor-flush-sync'))
      }
      dispatch({ type: 'RELOAD_LOCAL_TAB', payload: { previous: current, content } })
    } catch {
      if (manual && localReads.current.get(previous.id) === request) window.alert(getTranslation(language, 'files.reloadFailed'))
    } finally {
      if (localReads.current.get(previous.id) === request) localReads.current.delete(previous.id)
    }
  }, [])

  const refreshTab = useCallback((tabId: string) => {
    if (stateRef.current.activeTabId === tabId) window.dispatchEvent(new CustomEvent('editor-flush-sync'))
    const tab = stateRef.current.tabs.find(tab => tab.id === tabId)
    if (tab) void reloadLocalTab(tab, true)
  }, [reloadLocalTab])

  const watchedFiles = JSON.stringify([...new Set(state.tabs
    .filter(tab => isLocalTab(tab) && tab.filePath !== '__draft__')
    .map(tab => tab.filePath))].sort())
  useEffect(() => {
    return window.api.onWorkspaceChanged(({ tree, files, paths }) => {
      if (tree) void refreshFileTree(paths)
      const changed = new Set(files)
      for (const tab of stateRef.current.tabs) {
        if (changed.has(tab.filePath)) void reloadLocalTab(tab)
      }
    })
  }, [refreshFileTree, reloadLocalTab])

  useEffect(() => {
    // Opening and closing tabs only changes watch targets. The folder and
    // the newly opened document have already been read by their open actions.
    void window.api.watchWorkspace(state.folderPath, JSON.parse(watchedFiles)).catch(() => {})
  }, [state.folderPath, watchedFiles])

  useEffect(() => {
    const syncFromDisk = () => {
      const { folderPath, tabs } = stateRef.current
      const files = tabs.filter(tab => isLocalTab(tab) && tab.filePath !== '__draft__').map(tab => tab.filePath)
      void window.api.watchWorkspace(folderPath, files).catch(() => {})
      void refreshFileTree()
      for (const tab of tabs) void reloadLocalTab(tab)
    }
    window.addEventListener('focus', syncFromDisk)
    return () => window.removeEventListener('focus', syncFromDisk)
  }, [refreshFileTree, reloadLocalTab])

  useEffect(() => () => {
    void window.api.watchWorkspace(null, []).catch(() => {})
  }, [])

  // --- Установить автосохранение ---
  const setAutosave = useCallback(async (enabled: boolean) => {
    dispatch({ type: 'SET_AUTOSAVE', payload: { enabled } })
    try { await window.api.storeSet('autosave', enabled) } catch (e) { /* ignore */ }
  }, [])

  // --- Установить показ статистики ---
  const setShowStats = useCallback(async (enabled: boolean) => {
    dispatch({ type: 'SET_SHOW_STATS', payload: { enabled } })
    try { await window.api.storeSet('showStats', enabled) } catch (e) { /* ignore */ }
  }, [])

  // --- Установить режим печатной машинки ---
  const setTypewriterMode = useCallback(async (enabled: boolean) => {
    dispatch({ type: 'SET_TYPEWRITER_MODE', payload: { enabled } })
    try { await window.api.storeSet('typewriterMode', enabled) } catch (e) { /* ignore */ }
  }, [])

  // --- Установить режим акцентирования ---
  const setFocusMode = useCallback(async (mode: FocusMode) => {
    dispatch({ type: 'SET_FOCUS_MODE', payload: { mode } })
    try { await window.api.storeSet('focusMode', mode) } catch (e) { /* ignore */ }
  }, [])

  // --- Установить лимит ---
  const setWordLimit = useCallback(async (limit: WordLimit) => {
    dispatch({ type: 'SET_WORD_LIMIT', payload: limit })
    try { await window.api.storeSet('wordLimit', limit) } catch (e) { /* ignore */ }
  }, [])

  // --- Начать создание элемента ---
  const startCreating = useCallback((type: 'file' | 'folder', customTargetPath?: string) => {
    if (state.sidebarMode === 'online') {
      dispatch({ type: 'START_CREATING', payload: { itemType: 'file', targetPath: '__online__' } })
      return
    }
    if (!state.folderPath) return
    const targetPath = customTargetPath || state.activeExplorerPath || state.folderPath
    dispatch({ type: 'START_CREATING', payload: { itemType: type, targetPath } })
  }, [state.activeExplorerPath, state.folderPath, state.sidebarMode])

  // --- Установить активную директорию ---
  const setActiveExplorerPath = useCallback((path: string | null) => {
    dispatch({ type: 'SET_ACTIVE_EXPLORER_PATH', payload: { path } })
  }, [])

  // --- Установить видимость пустых папок ---
  const setShowEmptyFolders = useCallback(async (enabled: boolean) => {
    dispatch({ type: 'SET_SHOW_EMPTY_FOLDERS', payload: { enabled } })
    try { await window.api.storeSet('showEmptyFolders', enabled) } catch (e) { /* ignore */ }
  }, [])

  // --- Начать переименование ---
  const startRenaming = useCallback((path: string, type: 'file' | 'folder', pinnedRoot?: string) => {
    dispatch({ type: 'START_RENAMING', payload: { path, itemType: type, pinnedRoot } })
  }, [])

  // --- Переименовать ---
  const renameItem = useCallback(async (oldPath: string, newName: string, type: 'file' | 'folder') => {
    try {
      const sep = oldPath.includes('/') ? '/' : '\\'
      const dirPath = oldPath.substring(0, oldPath.lastIndexOf(sep))
      const extension = oldPath.match(/\.(md|markdown)$/i)?.[0] ?? '.md'
      const finalName = type === 'file' && !isMarkdownFile(newName) ? newName + extension : newName
      const newPath = dirPath + sep + finalName
      
      if (oldPath === newPath) {
        dispatch({ type: 'STOP_RENAMING' })
        return
      }

      await window.api.renameItem(oldPath, newPath)
      window.dispatchEvent(new CustomEvent('sync-path-moved', { detail: { from: oldPath, to: newPath } }))
      dispatch({ type: 'RENAME_TAB_PATHS', payload: { oldPath, newPath } })
      void refreshPaths(oldPath, newPath)
      dispatch({ type: 'STOP_RENAMING' })
    } catch (err) {
      console.error(err)
    }
  }, [refreshPaths])

  // --- Перемещение (Drag & Drop) ---
  const moveItem = useCallback(async (sourcePath: string, targetDirPath: string) => {
    try {
      const sep = sourcePath.includes('/') ? '/' : '\\'
      const fileName = sourcePath.substring(sourcePath.lastIndexOf(sep) + 1)
      const newPath = window.api.joinPath(targetDirPath, fileName)

      if (sourcePath === newPath) return // Уже там
      // Проверяем, не пытаются ли переместить папку внутрь самой себя
      if (targetDirPath.startsWith(sourcePath + sep) || targetDirPath === sourcePath) return

      await window.api.renameItem(sourcePath, newPath)
      window.dispatchEvent(new CustomEvent('sync-path-moved', { detail: { from: sourcePath, to: newPath } }))
      dispatch({ type: 'RENAME_TAB_PATHS', payload: { oldPath: sourcePath, newPath } })
      void refreshPaths(sourcePath, newPath)
    } catch (err) {
      console.error(err)
    }
  }, [refreshPaths])

  // --- Состояния кастомных диалоговых окон ---
  const [confirmDeleteDialog, setConfirmDeleteDialog] = React.useState<{
    isOpen: boolean
    itemName: string
    detail?: string
    resolve: (value: boolean) => void
  } | null>(null)

  const [confirmExitDialog, setConfirmExitDialog] = React.useState<{
    isOpen: boolean
    fileNames: string[]
    resolve: (value: 'save' | 'discard' | 'cancel') => void
  } | null>(null)

  const confirmDelete = useCallback((itemName: string, detail?: string): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmDeleteDialog({
        isOpen: true,
        itemName, detail,
        resolve: (val) => {
          setConfirmDeleteDialog(null)
          resolve(val)
        },
      })
    })
  }, [])

  const confirmExit = useCallback((fileNames: string[]): Promise<'save' | 'discard' | 'cancel'> => {
    return new Promise((resolve) => {
      setConfirmExitDialog({
        isOpen: true,
        fileNames,
        resolve: (val) => {
          setConfirmExitDialog(null)
          resolve(val)
        },
      })
    })
  }, [])

  // --- Удалить ---
  const deleteItem = useCallback(async (delPath: string, _type: 'file' | 'folder', name: string) => {
    const confirm = await confirmDelete(name)
    if (!confirm) return
    try {
      window.dispatchEvent(new CustomEvent('editor-flush-sync'))
      await window.api.deleteItem(delPath)
      dispatch({ type: 'TRASH_SUCCESS', payload: { path: delPath } })
      void refreshPaths(delPath)
    } catch (err) {
      console.error(err)
    }
  }, [refreshPaths, confirmDelete])

  // --- Показать в проводнике ---
  const showInExplorer = useCallback((path: string) => {
    window.api.showItemInFolder(path)
  }, [])

  // ============================================================
  // Автосохранение: debounce 1 сек после последнего изменения
  // ============================================================
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveCurrentTabRef = useRef(saveCurrentTab)
  saveCurrentTabRef.current = saveCurrentTab
  const saveOnlineArticleRef = useRef(saveOnlineArticle)
  saveOnlineArticleRef.current = saveOnlineArticle

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId)
  const isModified = activeTab?.isModified ?? false

  useEffect(() => {
    if (!state.autosave || !isModified) return
    // Skip online tabs (they use interval-based autosave) and draft tabs (not saved to disk yet)
    if (activeTab?.articleId || activeTab?.filePath === '__draft__') return

    autosaveTimerRef.current = setTimeout(() => {
      void saveCurrentTabRef.current(true)
    }, 1000)

    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    }
  }, [state.autosave, isModified, activeTab?.content, activeTab?.articleId, activeTab?.filePath])

  // --- Автосохранение при потере фокуса окна ---
  useEffect(() => {
    if (!state.autosave) return
    const handleBlur = () => {
      const tab = state.tabs.find((t) => t.id === state.activeTabId)
      if (tab?.isModified) {
        if (tab.articleId) {
          saveOnlineArticleRef.current(tab.id)
        } else if (tab.filePath !== '__draft__') {
          void saveCurrentTabRef.current(true)
        }
      }
    }
    window.addEventListener('blur', handleBlur)
    return () => window.removeEventListener('blur', handleBlur)
  }, [state.autosave, state.tabs, state.activeTabId])

  // --- Автосохранение при переключении вкладки ---
  const prevActiveTabIdRef = useRef<string | null>(state.activeTabId)
  useEffect(() => {
    if (prevActiveTabIdRef.current && prevActiveTabIdRef.current !== state.activeTabId && state.autosave) {
      const prevTab = state.tabs.find(t => t.id === prevActiveTabIdRef.current)
      if (prevTab?.isModified && prevTab.filePath !== '__draft__') {
        // Сохраняем предыдущую вкладку
        void (async () => {
          try {
            if (prevTab.articleId) {
              await articlesApi.update(prevTab.articleId, { title: prevTab.fileName, content: prevTab.content })
            } else {
              await saveLocalTab(prevTab, true)
              return
            }
            dispatch({ type: 'MARK_SAVED', payload: { tabId: prevTab.id } })
          } catch (err) { console.error('Ошибка автосохранения при переключении:', err) }
        })()
      }
    }
    prevActiveTabIdRef.current = state.activeTabId
  }, [state.activeTabId, state.autosave, state.tabs, saveLocalTab])

  // --- Автосохранение онлайн-статей: интервал 20 сек ---
  useEffect(() => {
    if (!state.autosave) return
    const interval = setInterval(() => {
      for (const tab of state.tabs) {
        if (tab.articleId && tab.isModified) {
          saveOnlineArticleRef.current(tab.id)
        }
      }
    }, 20000)
    return () => clearInterval(interval)
  }, [state.autosave, state.tabs])

  // --- Диалог при закрытии окна (#16) ---
  useEffect(() => {
    const cleanupTray = trayEvents()
    const close = () => closeAfterSync(t('fileSync.trayOnce'), t('fileSync.open'), t('fileSync.quit'))
    const unsubscribe = window.api.onBeforeClose(async () => {
      const currentState = flushEditor()
      const modifiedTabs = currentState.tabs.filter(t => t.isModified)
      if (modifiedTabs.length === 0) {
        await close()
        return
      }
      const fileNames = modifiedTabs.map(t => t.fileName)
      const result = await confirmExit(fileNames)
      if (result === 'save') {
        // Сохраняем все несохранённые файлы
        for (const tab of modifiedTabs) {
          try {
            if (tab.articleId) {
              await articlesApi.update(tab.articleId, { title: tab.fileName, content: tab.content })
            } else if (tab.filePath === '__draft__') {
              if (!await saveTabAs(tab.id)) return
            } else {
              if (!await saveLocalTab(tab, false)) return
            }
          } catch (err) {
            console.error('Ошибка сохранения:', err)
            return
          }
        }
        await close()
      } else if (result === 'discard') {
        await close()
      }
      // 'cancel' — ничего не делаем, окно не закроется
    })
    return () => { cleanupTray(); unsubscribe() }
  }, [flushEditor, confirmExit, saveTabAs, saveLocalTab, t])

  useEffect(() => window.api.onReceiveTab?.(tab => {
    const current = flushEditor()
    if (!acceptsTab(current.tabs, tab, window.api.platform === 'win32')) return false
    // Quick notes use the fixed id "draft" in every window.
    const incoming = { ...tab, id: crypto.randomUUID() }
    flushSync(() => dispatch({ type: 'RECEIVE_TAB', payload: incoming }))
    return stateRef.current.activeTabId === incoming.id
  }), [flushEditor])

  const moving = useRef(new Set<string>())
  const moveTab = useCallback(async (tabId: string) => {
    if (!window.api.moveTab || moving.current.has(tabId)) return
    const tab = flushEditor().tabs.find(item => item.id === tabId)
    if (!tab) return
    moving.current.add(tabId)
    try {
      const accepted = await window.api.moveTab(tab)
      const latest = flushEditor().tabs.find(item => item.id === tabId)
      if (!latest) return
      if (accepted && latest.content === tab.content && latest.filePath === tab.filePath) {
        dispatch({ type: 'CLOSE_TAB', payload: { tabId } })
      } else window.alert(t('titlebar.moveFailed'))
    } catch {
      window.alert(t('titlebar.moveFailed'))
    } finally {
      moving.current.delete(tabId)
    }
  }, [flushEditor, t])

  // --- Закрытие вкладки с проверкой несохранённых изменений ---
  const closeTab = useCallback(async (tabId: string) => {
    const current = stateRef.current.activeTabId === tabId ? flushEditor() : stateRef.current
    const tab = current.tabs.find(t => t.id === tabId)
    if (!tab) return
    if (tab?.articleId) {
      dispatch({ type: 'CLOSE_TAB', payload: { tabId } })
      return
    }
    if (tab?.isModified) {
      const result = await confirmExit([tab.fileName])
      if (result === 'save') {
        try {
          if (tab.filePath === '__draft__') {
            if (!await saveTabAs(tab.id)) return
          } else {
            if (!await saveLocalTab(tab, false)) return
          }
        } catch (err) {
          console.error('Ошибка сохранения:', err)
          return
        }
        dispatch({ type: 'CLOSE_TAB', payload: { tabId } })
      } else if (result === 'discard') {
        dispatch({ type: 'CLOSE_TAB', payload: { tabId } })
      }
    } else {
      dispatch({ type: 'CLOSE_TAB', payload: { tabId } })
    }
  }, [flushEditor, confirmExit, saveTabAs, saveLocalTab])

  // ============================================================
  // Online articles
  // ============================================================

  const fetchOnlineArticles = useCallback(async () => {
    const session = getToken()
    if (!session) return
    try {
      const articles = await articlesApi.myListPaged({ page: 1, size: 100, roles: ['author', 'co_author', 'editor'] })
      if (getToken() !== session) return
      dispatch({ type: 'SET_ONLINE_ARTICLES', payload: { articles: articles || [] } })
    } catch (err) { console.error('Ошибка загрузки статей:', err) }
  }, [])

  const openOnlineArticle = useCallback(async (id: number) => {
    const session = getToken()
    if (!session) return
    try {
      // Check if already open
      const existing = stateRef.current.tabs.find(t => t.articleId === id)
      if (existing) {
        dispatch({ type: 'SET_ACTIVE_TAB', payload: { tabId: existing.id } })
        return
      }
      const article = await articlesApi.get(id)
      if (getToken() !== session) return
      if (userId && import.meta.env.VITE_FILE_SYNC === 'true') {
        const link = await syncStore.byArticle(userId, id)
        if (link && !link.pending && !link.paused && link.mode === 'auto' &&
            localStorage.getItem('sync-pause-' + userId) !== '1') {
          const disk = await window.api.readFile(link.path, { silent: true }).catch(() => undefined)
          if (getToken() !== session) return
          const local = stateRef.current.tabs.find(tab => tab.filePath === link.path)
          if (disk !== undefined && (!local || local.content === disk) && markdownText(disk) === link.base &&
              projectImages(link.base, link.images) === markdownText(article.content)) {
            dispatch({ type: 'OPEN_FILE', payload: { filePath: link.path,
              fileName: link.path.split(/[/\\]/).pop()!, content: disk } })
            return
          }
        }
      }
      dispatch({
        type: 'OPEN_FILE',
        payload: {
          filePath: `__online__/${id}`,
          fileName: article.title,
          content: article.content,
          articleId: article.id,
          edition: article,
        }
      })
    } catch (err) { console.error('Ошибка открытия статьи:', err) }
  }, [userId])

  // saveOnlineArticle defined earlier (before saveActiveFile)

  const deleteOnlineArticle = useCallback(async (id: number) => {
    try {
      await articlesApi.delete(id)
      stateRef.current.tabs.filter(t => t.articleId === id).forEach(t => {
        dispatch({ type: 'CLOSE_TAB', payload: { tabId: t.id } })
      })
      await fetchOnlineArticles()
    } catch (err) { console.error('Ошибка удаления статьи:', err) }
  }, [fetchOnlineArticles])

  const renameOnlineArticle = useCallback(async (id: number, title: string) => {
    try {
      await articlesApi.update(id, { title })
      stateRef.current.tabs.filter(t => t.articleId === id).forEach(t => {
        dispatch({ type: 'CLOSE_TAB', payload: { tabId: t.id } })
      })
      await fetchOnlineArticles()
    } catch (err) { console.error('Ошибка переименования:', err) }
  }, [fetchOnlineArticles])

  const duplicateOnlineArticle = useCallback(async (id: number) => {
    try {
      const article = await articlesApi.get(id)
      const baseSlug = (article.slug || article.title.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')) || 'untitled'
      await articlesApi.create({
        title: article.title + ' копия',
        content: article.content,
        slug: baseSlug + '-copy',
      })
      await fetchOnlineArticles()
    } catch (err) { console.error('Ошибка копирования:', err) }
  }, [fetchOnlineArticles])

  const downloadOnlineArticle = useCallback(async (tabId: string) => {
    const tab = state.tabs.find(t => t.id === tabId)
    if (!tab?.articleId) return
    try {
      const { content } = await articlesApi.download(tab.articleId)
      const result = await window.api.saveFileAs(refreshMarkdownContents(content), tab.fileName + '.md')
      if (!result) return
    } catch (err) { console.error('Ошибка скачивания:', err) }
  }, [state.tabs])

  const setSidebarMode = useCallback((mode: 'local' | 'online') => {
    if (mode === 'online' && !getToken()) return
    dispatch({ type: 'SET_SIDEBAR_MODE', payload: { mode } })
    if (mode === 'online') {
      fetchOnlineArticles()
    }
  }, [fetchOnlineArticles])

  const toggleSidebar = useCallback(() => {
    dispatch({ type: 'TOGGLE_SIDEBAR' })
  }, [])

  const setSidebarOpen = useCallback((open: boolean) => {
    dispatch({ type: 'SET_SIDEBAR_OPEN', payload: { open } })
  }, [])

  const toggleTabBar = useCallback(() => {
    dispatch({ type: 'TOGGLE_TAB_BAR' })
  }, [])

  const setTabBarOpen = useCallback((open: boolean) => {
    dispatch({ type: 'SET_TAB_BAR_OPEN', payload: { open } })
  }, [])

  const setTocLayoutMode = useCallback(async (mode: TocLayoutMode) => {
    dispatch({ type: 'SET_TOC_LAYOUT_MODE', payload: { mode } })
    try { await window.api.storeSet('tocLayoutMode', mode) } catch (e) { /* ignore */ }
  }, [])

  const setStatsLayoutMode = useCallback(async (mode: StatsLayoutMode) => {
    dispatch({ type: 'SET_STATS_LAYOUT_MODE', payload: { mode } })
    try { await window.api.storeSet('statsLayoutMode', mode) } catch (e) { /* ignore */ }
  }, [])

  const pinLocalPath = useCallback((path: string) => {
    dispatch({ type: 'PIN_LOCAL_PATH', payload: { path } })
  }, [])

  const unpinLocalPath = useCallback((path: string) => {
    dispatch({ type: 'UNPIN_LOCAL_PATH', payload: { path } })
  }, [])

  const reorderPinnedLocalPaths = useCallback((paths: string[]) => {
    dispatch({ type: 'REORDER_PINNED_LOCAL_PATHS', payload: { paths } })
  }, [])

  const pinOnlineArticle = useCallback((articleId: number) => {
    dispatch({ type: 'PIN_ONLINE_ARTICLE', payload: { articleId } })
  }, [])

  const unpinOnlineArticle = useCallback((articleId: number) => {
    dispatch({ type: 'UNPIN_ONLINE_ARTICLE', payload: { articleId } })
  }, [])

  const reorderPinnedOnlineArticles = useCallback((articleIds: number[]) => {
    dispatch({ type: 'REORDER_PINNED_ONLINE_ARTICLES', payload: { articleIds } })
  }, [])

  const createOnlineArticle = useCallback(async (title: string) => {
    const session = getToken()
    if (!session) return
    try {
      const baseSlug = title.toLowerCase().replace(/[^a-z0-9а-яё-]+/gi, '-').replace(/^-|-$/g, '') || 'untitled'
      const slug = `${baseSlug}-${Date.now().toString(36)}`
      const article = await articlesApi.create({
        title,
        content: `# ${title}\n\n`,
        slug,
      })
      if (getToken() !== session) return
      await fetchOnlineArticles()
      if (getToken() !== session) return
      dispatch({
        type: 'OPEN_FILE',
        payload: {
          filePath: `__online__/${article.id}`,
          fileName: article.title,
          content: article.content,
          articleId: article.id,
        }
      })
      return article
    } catch (err) {
      console.error('Ошибка создания онлайн-статьи:', err)
      throw err
    }
  }, [fetchOnlineArticles])

  const editor: EditorContextValue = {
      state, dispatch, userRole,
      openFile, saveActiveFile, openFolder,
      hasUnsavedChanges: () => flushEditor().tabs.some(tab => tab.isModified),
      openFileViaDialog, importFileViaDialog, saveActiveFileAs,
      createFile, createFolder, refreshFileTree,
      startCreating, setActiveExplorerPath,
      renameItem, deleteItem, showInExplorer, startRenaming, moveItem,
      closeTab,
      moveTab,
      pinLocalPath, unpinLocalPath, reorderPinnedLocalPaths,
      pinOnlineArticle, unpinOnlineArticle, reorderPinnedOnlineArticles,
      createOnlineArticle,
      setTheme, setLanguage, t, setEditorMode, refreshTab,
      setAutosave, setShowStats, setWordLimit,
      setTypewriterMode, setFocusMode, setShowEmptyFolders,
      setTextZoom, setDocumentZoom,
      getRecentFiles, getRecentFolders, clearRecentFiles, clearRecentFolders,
      removeRecentFile, removeRecentFolder,
      // Online articles
      fetchOnlineArticles, openOnlineArticle, saveOnlineArticle,
      deleteOnlineArticle, renameOnlineArticle, duplicateOnlineArticle,
      downloadOnlineArticle, setSidebarMode,
      toggleSidebar, setSidebarOpen,
      toggleTabBar, setTabBarOpen,
      setTocLayoutMode, setStatsLayoutMode,
      setThemeMode, setLightThemeId, setDarkThemeId,
      saveCustomTheme, deleteCustomTheme, exportTheme, importThemes, applyLiveTheme,
      confirmDelete, confirmExit,
  }
  const panels = usePanelValue(editor)
  return (
    <EditorContext.Provider value={editor}>
      <TranslationContext.Provider value={t}>
        <PanelContext.Provider value={panels}>{children}</PanelContext.Provider>
      {diskConflict && <dialog aria-label={t("fileSync.resolve")} className="tc-sync tc-merge" ref={el => { if (el && !el.open) el.showModal() }}
          onCancel={() => setDiskConflict(undefined)}>
        <h2>{diskConflict.tab.fileName}</h2>
        <MergeBlocks disk showBase parts={diskConflict.parts} choices={diskChoices} t={t} pickPart={(i, value) => {
          const selected = { ...diskChoices, [i]: value }
          if (diskConflict.parts.every((part, index) => 'text' in part || index in selected)) {
            const result = diskConflict.parts.map((part, index) => 'text' in part ? part.text : selected[index]).join('')
            if (resolution !== undefined && resolution !== result && !window.confirm(t('fileSync.replace'))) return
            setResolution(result)
          }
          chooseDisk(selected)
        }}/>
        <details><summary>{t('desktop.versions')}</summary>
        <div className="tc-sync-sides">
          <label>{t('fileSync.editor')}<textarea value={diskConflict.tab.content} readOnly/>
            <button onClick={() => setResolution(diskConflict.tab.content)}>{t('fileSync.editor')}</button></label>
          <label>{t('fileSync.disk')}<textarea value={diskConflict.disk} readOnly/>
            <button onClick={() => setResolution(diskConflict.disk)}>{t('fileSync.disk')}</button></label>
        </div></details>
        <label>{t('fileSync.result')}<textarea value={resolution ?? ''} onChange={event => setResolution(event.target.value)}/></label>
        <footer>
        <button onClick={() => setDiskConflict(undefined)}>{t('fileSync.later')}</button>
        <button className="primary" disabled={resolution === undefined} onClick={async () => {
          if (resolution === undefined) return
          const { tab, disk } = diskConflict
          const next = diskFormat(disk, markdownText(resolution))
          if (stateRef.current.tabs.find(item => item.id === tab.id)?.content !== tab.content ||
              !await window.api.writeFile(tab.filePath, next, disk)) {
            window.alert(t('fileSync.stale'))
            return
          }
          dispatch({ type: 'RELOAD_LOCAL_TAB', payload: { previous: tab, content: next } })
          setDiskConflict(undefined)
        }}>{t('fileSync.apply')}</button>
        </footer>
      </dialog>}
      {confirmDeleteDialog && (
        <ConfirmDeleteModal
          isOpen={confirmDeleteDialog.isOpen}
          itemName={confirmDeleteDialog.itemName}
          detail={confirmDeleteDialog.detail}
          onConfirm={() => confirmDeleteDialog.resolve(true)}
          onCancel={() => confirmDeleteDialog.resolve(false)}
        />
      )}
      {confirmExitDialog && (
        <ConfirmExitModal
          isOpen={confirmExitDialog.isOpen}
          fileNames={confirmExitDialog.fileNames}
          onSave={() => confirmExitDialog.resolve('save')}
          onDiscard={() => confirmExitDialog.resolve('discard')}
          onCancel={() => confirmExitDialog.resolve('cancel')}
        />
      )}
      </TranslationContext.Provider>
    </EditorContext.Provider>
  )
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext)
  if (!ctx) throw new Error('useEditor должен использоваться внутри EditorProvider')
  return ctx
}
