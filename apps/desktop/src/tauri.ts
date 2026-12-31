import { listenForTabs, sendTab } from './utils/tabTransfer'
import { buildTree, type ScanEntry } from './utils/workspaceTree'
import type { IElectronAPI, AppTheme, OpenFileResult } from './types'
import { desktopPaths } from './utils/desktopPaths'
import { mergeThemeImport } from './utils/themePresets'
import { readLocalizedReleaseNotes, readReleaseNotes } from './utils/releaseNotes'

type WorkspaceChange = { tree: boolean; files: string[]; paths?: string[] }
declare global {
  interface Window {
    __TYPECLUB_MIGRATE__?: boolean
    __TAURI__: {
      webviewWindow: { getCurrentWebviewWindow(): { label: string } }
      core: {
        invoke<T>(command: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T>
        convertFileSrc(path: string, protocol: string): string
      }
      event: { listen<T>(name: string, handler: (event: { payload: T }) => void): Promise<() => void> }
    }
  }
}

const { invoke } = window.__TAURI__.core
const platform = navigator.userAgent.includes('Windows') ? 'win32' : navigator.userAgent.includes('Macintosh') ? 'darwin' : 'linux'
// Only the native history store can remember filesystem selections.
const historyKeys = new Set(['lastFolderPath', 'recentFiles', 'recentFolders'])
const history = () => invoke<Record<string, unknown>>('get_history')
const settings: Record<string, unknown> = JSON.parse(localStorage.getItem('preview-settings') ?? '{}')
for (const key of historyKeys) delete settings[key]
const messages = {
  ru: {
    IMPORT_UTF8: 'Сохраните файл в кодировке UTF-8 и повторите импорт.',
    IPYNB_INVALID: 'Не удалось прочитать блокнот. Нужен файл Jupyter Notebook версии 4.',
    TEX_INVALID: 'Не удалось прочитать LaTeX. Проверьте скобки и границы документа.',
    encoding: 'Выберите исходную кодировку для предпросмотра. Доступны windows-1251, windows-1252, koi8-r, utf-16le и utf-16be.',
    converted: 'Сохранить отдельную копию UTF-8? Исходный файл останется без изменений.',
    failed: 'Не удалось выполнить операцию с файлом.',
    PDF_INVALID: 'Не удалось прочитать PDF. Проверьте, не повреждён ли файл и не защищён ли он паролем.',
    PDF_NO_TEXT: 'В PDF не найден текст. Для сканов требуется распознавание текста.',
    PDF_BUSY: 'Дождитесь завершения предыдущего экспорта PDF.',
    PDF_RENDER: 'Не удалось создать PDF в WebView2.',
    THEME_INVALID: 'В файле JSON нет корректной темы Type Club.',
    UPDATE_FAILED: 'Не удалось проверить обновления Type Club. Канал обновлений может быть недоступен.',
    DOCX_INVALID: 'Не удалось прочитать документ Word. Проверьте формат DOCX.',
    DOCX_LIMIT: 'Размер XML или встроенных изображений в DOCX превышает 32 МиБ.',
  },
  en: {
    IMPORT_UTF8: 'Save the file as UTF-8 and try importing it again.',
    IPYNB_INVALID: 'Cannot read this notebook. Use Jupyter Notebook format version 4.',
    TEX_INVALID: 'Cannot read LaTeX. Check the braces and document boundaries.',
    encoding: 'Choose a source encoding to preview. Available encodings include windows-1251, windows-1252, koi8-r, utf-16le and utf-16be.',
    converted: 'Save a separate UTF-8 copy? The original file will remain unchanged.',
    failed: 'The file operation failed.',
    PDF_INVALID: 'Cannot read this PDF. Check for file damage or password protection.',
    PDF_NO_TEXT: 'No text found in this PDF. Scanned pages require text recognition.',
    PDF_BUSY: 'Wait for the previous PDF export to finish.',
    PDF_RENDER: 'WebView2 could not create the PDF.',
    THEME_INVALID: 'The JSON file contains no valid Type Club theme.',
    UPDATE_FAILED: 'Could not check for Type Club updates. The update channel may be unavailable.',
    DOCX_INVALID: 'Cannot read this Word document. Check the DOCX format.',
    DOCX_LIMIT: 'The XML or embedded images in this DOCX exceed 32 MiB.',
  },
}
const message = (key: keyof typeof messages.ru) => messages[settings.language === 'ru' ? 'ru' : 'en'][key]
async function file<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    const key = String(error)
    window.alert(Object.prototype.hasOwnProperty.call(messages.ru, key)
      ? message(key as keyof typeof messages.ru)
      : message('failed') + '\n' + key)
    throw error
  }
}
function store(key: string, value: unknown) {
  // Another editor may have changed unrelated preferences since this one opened.
  Object.assign(settings, JSON.parse(localStorage.getItem('preview-settings') ?? '{}'))
  for (const historyKey of historyKeys) delete settings[historyKey]
  settings[key] = value
  localStorage.setItem('preview-settings', JSON.stringify(settings))
}
function themes(): AppTheme[] {
  return (settings.customThemes as AppTheme[] | undefined) ?? []
}
function action(action: string) {
  void invoke('window_action', { action })
}
function subscribe(event: string, callback: () => void) {
  window.addEventListener(event, callback)
  return () => window.removeEventListener(event, callback)
}
const inactive = () => () => {}
let dragging = false
let highlighted: HTMLElement | null = null
function highlight(row: HTMLElement | null = null) {
  if (row === highlighted) return
  highlighted?.classList.remove('outline', 'outline-1', 'outline-[var(--accent)]')
  highlighted = row
  row?.classList.add('outline', 'outline-1', 'outline-[var(--accent)]')
}
function onWorkspaceChanged(callback: (change: WorkspaceChange) => void) {
  const files = new Set<string>()
  const paths = new Set<string>()
  let full = false
  let tree = false
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listener = window.__TAURI__.event.listen<WorkspaceChange>('workspace-change', ({ payload }) => {
    if (disposed) return
    tree ||= payload.tree
    if (payload.tree && !payload.paths?.length) full = true
    payload.paths?.forEach(path => paths.add(path))
    payload.files.forEach(path => files.add(path))
    timer ??= setTimeout(() => {
      timer = undefined
      const change = { tree, files: [...files], paths: full ? undefined : [...paths] }
      paths.clear()
      full = false
      files.clear()
      tree = false
      callback(change)
    }, 125)
  })
  return () => {
    disposed = true
    clearTimeout(timer)
    void listener.then(unlisten => unlisten())
  }
}
let scale = 1
function zoom(next: number) {
  scale = Math.min(2, Math.max(0.5, next))
  const percent = Math.round(scale * 100)
  void invoke('set_interface_zoom', { percent })
  return percent
}

const spellingEnabled = () => settings.spellcheck !== false
const languages = () => (settings.spellcheckLanguages as string[] | undefined) ?? ['ru-RU', 'en-US']
const customWords = () => (settings.customDictionaryWords as string[] | undefined) ?? []
async function checkWords(words: string[]): Promise<string[]> {
  if (!spellingEnabled() || !words.length) return []
  return invoke('check_words', { words, languages: languages(), custom: customWords() })
}

const api: IElectronAPI = {
  platform,
  ...desktopPaths(platform === 'win32'),
  openFile: async () => {
    const selection = await file<(OpenFileResult & { encoded?: string }) | null>('open_file')
    if (!selection?.encoded) return selection
    const bytes = Uint8Array.from(atob(selection.encoded), char => char.charCodeAt(0))
    const suggested = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
      bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : settings.language === 'ru' ? 'windows-1251' : 'windows-1252'
    const encoding = window.prompt(message('encoding'), suggested)
    if (!encoding) return null
    let content: string
    try { content = new TextDecoder(encoding, { fatal: true }).decode(bytes) }
    catch { window.alert(message('failed')); return null }
    if (!window.confirm(content.slice(0, 800) + '\n\n' + message('converted'))) return null
    const saved = await api.saveFileAs(content, selection.fileName.replace(/\.(md|markdown)$/i, '-utf8.md'), true)
    if (!saved) return null
    return { ...saved, fileName: saved.filePath.split(/[/\\]/).pop()!, content }
  },
  openFolder: initialDirectory => file('open_folder', { initialDirectory }),
  saveFileAs: (content, defaultName, createNew) => file('save_as', { content, defaultName, createNew }),
  // A file can disappear between a watcher event and the background read.
  readFile: (filePath, options) => options?.silent
    ? invoke<string>('read_file', { filePath })
    : file<string>('read_file', { filePath }),
  writeFile: (filePath, content, expectedContent) => file('write_file', { filePath, content, expectedContent }),
  exists: filePath => invoke('exists', { filePath }),
  readBranch: async (root, relative, recursive) => {
    const entries = await invoke<ScanEntry[]>('read_branch', { root, relative, recursive })
    return buildTree(relative ? api.joinPath(root, ...relative.split('/')) : root, entries, api.joinPath)
  },
  readDir: async dirPath => buildTree(dirPath, await invoke<ScanEntry[]>('read_dir', { dirPath }), api.joinPath),
  createDir: dirPath => file('create_dir', { dirPath }),
  renameItem: (oldPath, newPath) => file('rename_item', { oldPath, newPath }),
  getFilesToOpen: () => invoke('startup_files'),
  watchWorkspace: (folder, files) => invoke('watch_workspace', { folder, files }),
  onWorkspaceChanged,
  onOpenFiles: callback => {
    const over = window.__TAURI__.event.listen<{position: {x: number, y: number}}>('tauri://drag-over', ({payload}) => {
      if (!dragging) return
      const {x, y} = payload.position
      highlight(document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio)
        ?.closest<HTMLElement>('[data-sidebar-pin], [data-sidebar-folder], [data-sidebar-file]'))
    })
    const leave = window.__TAURI__.event.listen('tauri://drag-leave', () => highlight())
    const listener = window.__TAURI__.event.listen<string[]>('open-markdown', event => callback(event.payload))
    const drop = window.__TAURI__.event.listen<{files: string[], x: number, y: number}>('markdown-drop', ({ payload }) => {
      const event = new CustomEvent('sidebar-file-drop', { detail: payload, cancelable: true })
      if (window.dispatchEvent(event)) callback(payload.files)
    })
    return () => {
      void over.then(unlisten => unlisten())
      void leave.then(unlisten => unlisten())
      void listener.then(unlisten => unlisten())
      void drop.then(unlisten => unlisten())
    }
  },
  storeGet: async key => historyKeys.has(key) ? (await history())[key] : settings[key],
  storeSet: async (key, value) => {
    if (historyKeys.has(key)) await invoke('set_history', { key, value })
    else store(key, value)
  },
  storeGetAll: async () => ({ ...settings, ...await history() }),
  getCustomThemes: async () => themes(),
  saveCustomTheme: async theme => {
    store('customThemes', [...themes().filter(t => t.id !== theme.id), theme])
    return true
  },
  deleteCustomTheme: async id => {
    store('customThemes', themes().filter(t => t.id !== id))
    return true
  },
  rendererReady: () => action('ready'),
  importElectronProfile: async includeHistory => {
    const { mergeElectronProfile } = await import('./utils/electronProfile')
    const source = await invoke<Record<string, unknown>>('import_electron_profile', { includeHistory })
    const next = mergeElectronProfile(settings, source)
    localStorage.setItem('preview-settings', JSON.stringify(next))
    Object.assign(settings, next)
  },
  minimizeWindow: () => action('minimize'),
  maximizeWindow: () => action('maximize'),
  newWindow: async () => { await file('editor_window', { dropTab: false }) },
  moveTab: async tab => {
    const target = await invoke<string>('editor_window', { dropTab: true })
    return sendTab(target, tab)
  },
  onReceiveTab: receive => listenForTabs(window.__TAURI__.webviewWindow.getCurrentWebviewWindow().label, receive),
  closeWindow: () => action('close'),
  confirmClose: () => action('destroy'),
  syncConditions: () => invoke('sync_conditions'),
  syncTray: (open, quit) => invoke('sync_tray', { open, quit }),
  syncStartup: enabled => invoke('sync_startup', { enabled }),
  onBeforeClose: callback => subscribe('preview-close', callback),
  zoomIn: () => zoom(scale + 0.1),
  zoomOut: () => zoom(scale - 0.1),
  zoomReset: () => zoom(1),
  getAppVersion: () => invoke('version'),
  checkUpdate: async () => {
    try {
      const info = await invoke<import('./types').UpdateInfo>('check_update')
      return {
        ...info,
        releaseNotes: readReleaseNotes(info.releaseNotes),
        releaseNotesByLocale: readLocalizedReleaseNotes(info.releaseNotesByLocale),
      }
    }
    catch { throw new Error(message('UPDATE_FAILED')) }
  },
  onUpdateProgress: callback => {
    const listener = window.__TAURI__.event.listen<Parameters<typeof callback>[0]>('preview-progress', event => callback(event.payload))
    return () => { void listener.then(unlisten => unlisten()) }
  },
  downloadUpdate: async (_url, version) => ({
    success: true, filePath: await invoke<string>('download_update', { version }),
  }),
  installUpdate: async version => {
    try { await invoke('install_update', { version }) }
    catch (error) {
      if (error === 'UNKNOWN_INSTALL_SCOPE') return { success: false, error: 'UNKNOWN_INSTALL_SCOPE' }
      throw error
    }
    return { success: true }
  },
  getSpellcheck: async () => spellingEnabled(),
  setSpellcheck: async enabled => store('spellcheck', enabled),
  getSpellcheckLanguages: async () => [...languages()],
  setSpellcheckLanguages: async next => {
    store('spellcheckLanguages', [...next])
    return true
  },
  getCustomDictionaryWords: async () => [...customWords()],
  addCustomWord: async raw => {
    const word = raw.trim()
    if (!word) return false
    const current = customWords()
    if (!current.some(entry => entry.toLowerCase() === word.toLowerCase())) {
      store('customDictionaryWords', [...current, word])
    }
    return true
  },
  removeCustomWord: async raw => {
    const lower = raw.trim().toLowerCase()
    store('customDictionaryWords', customWords().filter(entry => entry.trim().toLowerCase() !== lower))
    return true
  },
  isWordMisspelled: async word => (await checkWords([word])).length > 0,
  getWordSuggestions: async word => {
    if (!spellingEnabled() || !word.trim() || word.length > 64 || !languages().length) return []
    return invoke<string[]>('suggest_words', { word, languages: languages(), custom: customWords() })
  },
  checkWords,
  onContextMenuInfo: inactive,
  localImageUrl: url => window.__TAURI__.core.convertFileSrc('image', 'typeclub-image') + '?file=' + encodeURIComponent(url),
  readLocalImageAsDataUrl: fileUrl => file('read_image', { fileUrl }),
  // Background checks report failures through file sync without opening a modal.
  inspectSyncImage: (filePath, fileUrl) => invoke('inspect_sync_image', { filePath, fileUrl }),
  readSyncImage: (filePath, fileUrl) => file('read_sync_image', { filePath, fileUrl }),
  saveLocalImage: (filePath, filename, base64, folder) => file('save_image', { filePath, filename, base64, folder }),
  // EditorContext uses the shared React confirmation dialog before deleteItem.
  confirmDelete: async () => false,
  syncGrant: (id, filePath, remember, directory) => invoke('sync_grant', { id, filePath, remember, directory }),
  syncSizes: (root, paths) => invoke('sync_sizes', { root, paths }),
  syncRoot: path => invoke('sync_root', { path }),
  syncCreate: (root, relative, content) => invoke('sync_create', { root, relative, content }),
  trashSyncCopy: (filePath, expectedContent) => file('trash_sync_copy', { filePath, expectedContent }),
  deleteItem: filePath => file('trash_item', { filePath }),
  showItemInFolder: filePath => { void file('reveal_item', { filePath }).catch(() => {}) },
  copyFileToClipboard: filePath => invoke<boolean>('copy_file', { filePath }),
  startFileDrag: async filePath => {
    dragging = true
    try { return await invoke<boolean>('drag_file', { filePath }) }
    finally { dragging = false; highlight() }
  },
  getPathForFile: () => '',
  openExternal: url => { void file('open_external', { url }).catch(() => {}) },
  importFile: async () => {
    const draft = await file<OpenFileResult | null>('import_file')
    if (!draft || !/\.(ipynb|tex|latex)$/i.test(draft.filePath)) return draft
    const notebook = /\.ipynb$/i.test(draft.filePath)
    try {
      draft.content = notebook
        ? (await import('./utils/notebook')).importNotebook(draft.content)
        : (await import('./utils/latex')).importLatex(draft.content)
      return draft
    } catch {
      window.alert(message(notebook ? 'IPYNB_INVALID' : 'TEX_INVALID'))
      return null
    }
  },
  exportSource: (content, defaultName, format) => file('export_file', { content, defaultName, format }),
  exportTxt: (content, defaultName) => file('export_file', { content, defaultName, format: 'txt' }),
  exportDocx: async (markdown, defaultName, options = {}) => {
    const [{ docxTokens }, cleaned] = await Promise.all([
      import('./utils/docxTokens'), invoke<string>('clean_export_markdown', { markdown }),
    ])
    return file<boolean>('export_docx', { tokens: docxTokens(cleaned, options), defaultName, gost: options.preset === 'gost' })
  },
  exportHtml: (content, defaultName) => file('export_file', { content, defaultName, format: 'html' }),
  exportPdf: (html, defaultName, options = {}) => file('export_pdf', { html, defaultName, options }),
  exportTheme: theme => file<boolean>('export_file', {
    content: JSON.stringify(theme, null, 2),
    defaultName: (theme.name.replace(/[<>:"/\\|?*]/g, '_') || 'theme') + '.typeclub-theme.json',
    format: 'json',
  }).catch(() => false),
  importThemes: async () => {
    const data = await file<unknown>('import_themes').catch(() => null)
    if (data === null) return null
    const result = mergeThemeImport(themes(), data)
    if (!result) {
      window.alert(message('THEME_INVALID'))
      return null
    }
    store('customThemes', result.themes)
    return result.imported
  },
  confirmExit: async () => 'cancel',
}

window.api = api
document.addEventListener('mousedown', event => {
  if (event.button !== 0 || !(event.target instanceof HTMLElement)) return
  if (event.target.style.getPropertyValue('-webkit-app-region') === 'drag') {
    action(event.detail === 2 ? 'maximize' : 'drag')
  }
})
