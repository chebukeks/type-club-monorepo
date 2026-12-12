import { ipcRenderer, contextBridge, webFrame, webUtils } from 'electron'
import { desktopPaths } from '../src/utils/desktopPaths'

const { dirname, joinPath, resolvePath } = desktopPaths(process.platform === 'win32')

/**
 * Preload-скрипт: создаёт безопасный мост между Main и Renderer процессами.
 * Все вызовы Node.js API проходят через ipcRenderer.invoke / ipcRenderer.send.
 * Renderer-процесс получает доступ через window.api.
 */
contextBridge.exposeInMainWorld('api', {
  /** Платформа операционной системы (win32, darwin, linux) */
  platform: process.platform,

  // ==========================================
  // Path
  // ==========================================
  dirname: (p: string) => dirname(p),
  joinPath: (...paths: string[]) => joinPath(...paths),
  resolvePath: (...paths: string[]) => resolvePath(...paths),

  // ==========================================
  // Файловая система
  // ==========================================

  /** Чтение содержимого .md файла */
  readFile: (filePath: string): Promise<string> => {
    return ipcRenderer.invoke('fs:readFile', filePath)
  },

  readLocalImageAsDataUrl: (fileUrl: string): Promise<string> => {
    return ipcRenderer.invoke('fs:readLocalImageAsDataUrl', fileUrl)
  },

  /** Сохранение содержимого в файл */
  writeFile: (filePath: string, content: string, expectedContent?: string): Promise<boolean> => {
    return ipcRenderer.invoke('fs:writeFile', filePath, content, expectedContent)
  },

  watchWorkspace: (folder: string | null, files: string[]): Promise<void> =>
    ipcRenderer.invoke('fs:watchWorkspace', folder, files),

  onWorkspaceChanged: (callback: (change: { tree: boolean; files: string[] }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, change: Parameters<typeof callback>[0]) => callback(change)
    ipcRenderer.on('fs:workspaceChanged', listener)
    return () => ipcRenderer.removeListener('fs:workspaceChanged', listener)
  },

  /** Получение дерева файлов в директории */
  readDir: (dirPath: string) => {
    return ipcRenderer.invoke('fs:readDir', dirPath)
  },

  /** Проверка существования файла/папки */
  exists: (filePath: string): Promise<boolean> => {
    return ipcRenderer.invoke('fs:exists', filePath)
  },

  /** Создание директории */
  createDir: (dirPath: string) => {
    return ipcRenderer.invoke('fs:createDir', dirPath)
  },

  /** Переименование файла/папки */
  renameItem: (oldPath: string, newPath: string) => {
    return ipcRenderer.invoke('fs:rename', oldPath, newPath)
  },

  /** Удаление файла/папки (в корзину) */
  deleteItem: (filePath: string) => {
    return ipcRenderer.invoke('fs:delete', filePath)
  },

  /** Показать файл/папку в системном проводнике */
  showItemInFolder: (filePath: string) => {
    ipcRenderer.send('shell:showItemInFolder', filePath)
  },

  /** Скопировать файл в системный буфер обмена (как файл) */
  copyFileToClipboard: (filePath: string): Promise<boolean> => {
    return ipcRenderer.invoke('clipboard:copyFile', filePath)
  },
  startFileDrag: (filePath: string): Promise<boolean> => ipcRenderer.invoke('fs:startFileDrag', filePath),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),

  /** Сохранить локальное изображение из base64 */
  saveLocalImage: (filePath: string, filename: string, base64: string): Promise<string | null> => {
    return ipcRenderer.invoke('fs:saveLocalImage', filePath, filename, base64)
  },

  // ==========================================
  // Диалоговые окна
  // ==========================================

  /** Открыть диалог выбора папки */
  openFolder: () => {
    return ipcRenderer.invoke('dialog:openFolder')
  },

  /** Открыть диалог выбора файла (md, txt, docx, pdf) */
  openFile: () => {
    return ipcRenderer.invoke('dialog:openFile')
  },

  /** Открыть диалог импорта файла (txt, docx, pdf) */
  importFile: () => {
    return ipcRenderer.invoke('dialog:importFile')
  },

  /** Сохранить как... (диалог + запись) */
  saveFileAs: (content: string, defaultName: string) => {
    return ipcRenderer.invoke('dialog:saveFileAs', content, defaultName)
  },

  /** Диалог подтверждения удаления */
  confirmDelete: (itemName: string) => {
    return ipcRenderer.invoke('dialog:confirmDelete', itemName)
  },

  /** Экспорт в TXT */
  exportTxt: (textContent: string, defaultName: string) => {
    return ipcRenderer.invoke('export:txt', textContent, defaultName)
  },

  /** Экспорт в DOCX (Word) */
  exportDocx: (markdownContent: string, defaultName: string, options?: any) => {
    return ipcRenderer.invoke('export:docx', markdownContent, defaultName, options)
  },

  /** Экспорт в HTML (откроет диалог сохранения) */
  exportHtml: (content: string, defaultName: string) => {
    return ipcRenderer.invoke('export:html', content, defaultName)
  },

  /** Экспорт в PDF (откроет диалог сохранения) */
  exportPdf: (htmlContent: string, defaultName: string, options?: any) => {
    return ipcRenderer.invoke('export:pdf', htmlContent, defaultName, options)
  },

  // ==========================================
  // Хранилище настроек (electron-store)
  // ==========================================

  /** Получить все значения из хранилища за один вызов */
  storeGetAll: () => {
    return ipcRenderer.invoke('store:getAll')
  },

  /** Получить значение из хранилища */
  storeGet: (key: string) => {
    return ipcRenderer.invoke('store:get', key)
  },

  /** Сохранить значение в хранилище */
  storeSet: (key: string, value: unknown) => {
    return ipcRenderer.invoke('store:set', key, value)
  },

  // ==========================================
  // Спеллчекер
  // ==========================================

  /** Включить/выключить проверку орфографии */
  setSpellcheck: (enabled: boolean): Promise<void> => {
    return ipcRenderer.invoke('spellcheck:set', enabled)
  },

  /** Получить текущее состояние спеллчекера */
  getSpellcheck: (): Promise<boolean> => {
    return ipcRenderer.invoke('spellcheck:get')
  },

  /** Получить активные языки проверки орфографии */
  getSpellcheckLanguages: (): Promise<string[]> => {
    return ipcRenderer.invoke('spellcheck:getLanguages')
  },

  /** Установить активные языки проверки орфографии */
  setSpellcheckLanguages: (languages: string[]): Promise<boolean> => {
    return ipcRenderer.invoke('spellcheck:setLanguages', languages)
  },

  /** Получить список пользовательских слов */
  getCustomDictionaryWords: (): Promise<string[]> => {
    return ipcRenderer.invoke('spellcheck:getCustomWords')
  },

  /** Добавить слово в пользовательский словарь */
  addCustomWord: (word: string): Promise<boolean> => {
    return ipcRenderer.invoke('spellcheck:addCustomWord', word)
  },

  /** Удалить слово из пользовательского словаря */
  removeCustomWord: (word: string): Promise<boolean> => {
    return ipcRenderer.invoke('spellcheck:removeCustomWord', word)
  },

  /** Проверить, считается ли слово ошибочным по спеллчекеру */
  isWordMisspelled: (word: string): Promise<boolean> => {
    return ipcRenderer.invoke('spellcheck:isMisspelled', word)
  },

  /** Получить варианты исправлений для слова */
  getWordSuggestions: (word: string): Promise<string[]> => {
    return ipcRenderer.invoke('spellcheck:getSuggestions', word)
  },

  /** Пакетная проверка списка слов */
  checkWords: (words: string[]): Promise<string[]> => {
    return ipcRenderer.invoke('spellcheck:checkWords', words)
  },

  /** Подписаться на данные контекстного меню спеллчекера */
  onContextMenuInfo: (callback: (info: { misspelledWord: string; dictionarySuggestions: string[]; x: number; y: number }) => void) => {
    const subscription = (_event: unknown, info: { misspelledWord: string; dictionarySuggestions: string[]; x: number; y: number }) => callback(info)
    ipcRenderer.on('context-menu-info', subscription)
    return () => ipcRenderer.off('context-menu-info', subscription)
  },

  // ==========================================
  // Управление окном (frameless window)
  // ==========================================

  /** Свернуть окно */
  minimizeWindow: () => ipcRenderer.send('window:minimize'),

  /** Развернуть/восстановить окно */
  maximizeWindow: () => ipcRenderer.send('window:maximize'),

  /** Закрыть окно */
  closeWindow: () => ipcRenderer.send('window:close'),

  /** Открыть внешнюю ссылку в браузере */
  openExternal: (url: string) => ipcRenderer.send('window:openExternal', url),

  // ==========================================
  // Открытие файлов через систему
  // ==========================================

  /** Получить файлы, переданные при старте (Open with...) */
  getFilesToOpen: (): Promise<string[]> => {
    return ipcRenderer.invoke('app:get-files-to-open')
  },

  /** Подписаться на открытие новых файлов (когда приложение уже запущено) */
  onOpenFiles: (callback: (paths: string[]) => void) => {
    const subscription = (_event: unknown, paths: string[]) => callback(paths)
    ipcRenderer.on('app:open-files', subscription)
    return () => ipcRenderer.off('app:open-files', subscription)
  },

  // ==========================================
  // Диалог при выходе / закрытии вкладки
  // ==========================================

  /** Диалог подтверждения выхода с несохранёнными файлами */
  confirmExit: (fileNames: string[]): Promise<'save' | 'discard' | 'cancel'> => {
    return ipcRenderer.invoke('dialog:confirmExit', fileNames)
  },

  /** Подписка на событие попытки закрытия окна */
  onBeforeClose: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on('window:before-close', subscription)
    ipcRenderer.send('window:close-handler-ready')
    return () => ipcRenderer.off('window:before-close', subscription)
  },

  /** Подтвердить закрытие окна (разрешить) */
  confirmClose: () => {
    ipcRenderer.send('window:confirm-close')
  },

  // ==========================================
  // Масштаб интерфейса (Ctrl+=/Ctrl+-)
  // ==========================================

  /** Увеличить масштаб интерфейса */
  zoomIn: () => {
    webFrame.setZoomLevel(webFrame.getZoomLevel() + 0.5)
    return Math.round(webFrame.getZoomFactor() * 100)
  },

  /** Уменьшить масштаб интерфейса */
  zoomOut: () => {
    webFrame.setZoomLevel(webFrame.getZoomLevel() - 0.5)
    return Math.round(webFrame.getZoomFactor() * 100)
  },

  /** Сбросить масштаб интерфейса */
  zoomReset: () => {
    webFrame.setZoomLevel(0)
    return 100
  },

  // ==========================================
  // Темы оформления и редактор тем
  // ==========================================

  /** Получить сохраненные пользовательские темы */
  getCustomThemes: (): Promise<any[]> => {
    return ipcRenderer.invoke('theme:getCustomThemes')
  },

  /** Сохранить пользовательскую тему */
  saveCustomTheme: (theme: any): Promise<boolean> => {
    return ipcRenderer.invoke('theme:saveCustomTheme', theme)
  },

  /** Удалить пользовательскую тему */
  deleteCustomTheme: (themeId: string): Promise<boolean> => {
    return ipcRenderer.invoke('theme:deleteCustomTheme', themeId)
  },

  /** Экспорт темы в JSON файл */
  exportTheme: (theme: any): Promise<boolean> => {
    return ipcRenderer.invoke('theme:exportTheme', theme)
  },

  /** Импорт тем из JSON файла */
  importThemes: (): Promise<any[] | null> => {
    return ipcRenderer.invoke('theme:importThemes')
  },

  // ==========================================
  // Автообновление приложения
  // ==========================================

  getAppVersion: (): Promise<string> => {
    return ipcRenderer.invoke('app:get-version')
  },

  checkUpdate: (siteUrl: string): Promise<any> => {
    return ipcRenderer.invoke('app:check-update', siteUrl)
  },

  downloadUpdate: (downloadUrl: string, fileName: string, expectedSha256?: string): Promise<{ success: boolean; filePath: string; sha256?: string }> => {
    return ipcRenderer.invoke('app:download-update', downloadUrl, fileName, expectedSha256)
  },

  installUpdate: (filePath: string, installType: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('app:install-update', filePath, installType)
  },

  onUpdateProgress: (callback: (progress: { bytesDownloaded: number; totalBytes: number; percent: number }) => void) => {
    const handler = (_event: any, progress: any) => callback(progress)
    ipcRenderer.on('app:update-progress', handler)
    return () => {
      ipcRenderer.removeListener('app:update-progress', handler)
    }
  },
})
