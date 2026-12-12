import { buildTree, type ScanEntry } from './utils/workspaceTree'
import type { IElectronAPI, AppTheme } from './types'
import { desktopPaths } from './utils/desktopPaths'
import { suggest } from './tauriSuggestions'

type WorkspaceChange = { tree: boolean; files: string[] }
declare global {
  interface Window {
    __TAURI__: {
      core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> }
      event: { listen<T>(name: string, handler: (event: { payload: T }) => void): Promise<() => void> }
    }
  }
}

const { invoke } = window.__TAURI__.core
const platform = navigator.userAgent.includes('Windows') ? 'win32' : navigator.userAgent.includes('Macintosh') ? 'darwin' : 'linux'
// File grants belong to this process. Never restore paths from a previous launch.
const sessionKeys = new Set(['lastFolderPath', 'recentFiles', 'recentFolders'])
const settings: Record<string, unknown> = JSON.parse(localStorage.getItem('preview-settings') ?? '{}')
for (const key of sessionKeys) delete settings[key]
const messages = {
  ru: { unavailable: 'Эта функция пока недоступна в версии Tauri.', failed: 'Не удалось выполнить операцию с файлом.' },
  en: { unavailable: 'This feature is not available in the Tauri preview yet.', failed: 'The file operation failed.' },
}
const message = (key: 'unavailable' | 'failed') => messages[settings.language === 'ru' ? 'ru' : 'en'][key]
function unsupported(): false {
  window.alert(message('unavailable'))
  return false
}
async function file<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    window.alert(message('failed') + '\n' + String(error))
    throw error
  }
}
function store(key: string, value: unknown) {
  settings[key] = value
  const persistent = Object.entries(settings).filter(([name]) => !sessionKeys.has(name))
  localStorage.setItem('preview-settings', JSON.stringify(Object.fromEntries(persistent)))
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
function onWorkspaceChanged(callback: (change: WorkspaceChange) => void) {
  const files = new Set<string>()
  let tree = false
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listener = window.__TAURI__.event.listen<WorkspaceChange>('workspace-change', ({ payload }) => {
    if (disposed) return
    tree ||= payload.tree
    payload.files.forEach(path => files.add(path))
    timer ??= setTimeout(() => {
      timer = undefined
      const change = { tree, files: [...files] }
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
  document.documentElement.style.zoom = String(scale)
  return scale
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
  openFile: () => file('open_file'),
  openFolder: () => file('open_folder'),
  saveFileAs: (content, defaultName) => file('save_as', { content, defaultName }),
  readFile: filePath => file('read_file', { filePath }),
  writeFile: (filePath, content, expectedContent) => file('write_file', { filePath, content, expectedContent }),
  exists: filePath => invoke('exists', { filePath }),
  readDir: async dirPath => buildTree(dirPath, await invoke<ScanEntry[]>('read_dir', { dirPath }), api.joinPath),
  createDir: dirPath => file('create_dir', { dirPath }),
  renameItem: (oldPath, newPath) => file('rename_item', { oldPath, newPath }),
  getFilesToOpen: () => invoke('startup_files'),
  watchWorkspace: (folder, files) => invoke('watch_workspace', { folder, files }),
  onWorkspaceChanged,
  onOpenFiles: inactive,
  storeGet: async key => settings[key],
  storeSet: async (key, value) => store(key, value),
  storeGetAll: async () => ({ ...settings }),
  getCustomThemes: async () => themes(),
  saveCustomTheme: async theme => {
    store('customThemes', [...themes().filter(t => t.id !== theme.id), theme])
    return true
  },
  deleteCustomTheme: async id => {
    store('customThemes', themes().filter(t => t.id !== id))
    return true
  },
  minimizeWindow: () => action('minimize'),
  maximizeWindow: () => action('maximize'),
  closeWindow: () => action('close'),
  confirmClose: () => action('destroy'),
  onBeforeClose: callback => subscribe('preview-close', callback),
  zoomIn: () => zoom(scale + 0.1),
  zoomOut: () => zoom(scale - 0.1),
  zoomReset: () => zoom(1),
  getAppVersion: () => invoke('version'),
  checkUpdate: async () => {
    const currentVersion = await api.getAppVersion()
    return { updateAvailable: false, currentVersion, latestVersion: '', error: message('unavailable') }
  },
  onUpdateProgress: inactive,
  downloadUpdate: async () => ({ success: unsupported(), filePath: '' }),
  installUpdate: async () => ({ success: unsupported() }),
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
  getWordSuggestions: async word => spellingEnabled() ? suggest(word, languages(), customWords()) : [],
  checkWords,
  onContextMenuInfo: inactive,
  readLocalImageAsDataUrl: async () => '',
  saveLocalImage: async () => { unsupported(); return null },
  confirmDelete: async () => unsupported(),
  deleteItem: async () => { unsupported() },
  showItemInFolder: unsupported,
  copyFileToClipboard: async () => unsupported(),
  startFileDrag: async () => false,
  getPathForFile: () => '',
  openExternal: unsupported,
  importFile: () => file('import_file'),
  exportTxt: (content, defaultName) => file('export_file', { content, defaultName, format: 'txt' }),
  exportDocx: async () => unsupported(),
  exportHtml: (content, defaultName) => file('export_file', { content, defaultName, format: 'html' }),
  exportPdf: async () => unsupported(),
  exportTheme: async () => unsupported(),
  importThemes: async () => { unsupported(); return null },
  confirmExit: async () => 'cancel',
}

window.api = api
document.addEventListener('mousedown', event => {
  if (event.button !== 0 || !(event.target instanceof HTMLElement)) return
  if (event.target.style.getPropertyValue('-webkit-app-region') === 'drag') {
    action(event.detail === 2 ? 'maximize' : 'drag')
  }
})
void import('./main')
