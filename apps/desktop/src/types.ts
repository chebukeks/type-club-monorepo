import type { NoteOptions } from './utils/exportNotes'
/**
 * type-club — Общие TypeScript-типы
 * Интерфейсы для файловой системы, вкладок и IPC API
 */
import type { ArticleListItem } from './api'

/** Элемент файлового дерева (файл или папка) */
export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  children?: FileEntry[];
}

/** Элемент оглавления (TOC) документа */
export interface TocItem {
  active?: boolean
  id: string;
  text: string;
  level: number;
  pos: number;
}

/** Цветовая схема темы оформления */
export interface ThemeColors {
  // Интерфейс приложения
  bgBase: string;
  bgSurface: string;
  bgElevated: string;
  bgHover: string;
  bgActive: string;
  bgInput: string;
  borderDefault: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textDim: string;
  textDanger: string;
  accent: string;
  accentHover: string;
  menuHoverBg: string;

  // Редактор текста
  editorText: string;
  editorCaret: string;
  editorSelection: string;
  editorHeading: string;
  editorLink: string;
  editorSyntax: string;
  editorHr: string;
  editorStrike: string;
  editorCodeBg: string;
  editorCodeText: string;
  editorMarkBg: string;
  editorMarkText: string;
  editorBlockquoteBorder: string;
  editorBlockquoteText: string;
  editorBlockquoteBg: string;

  // Блоки кода и подсветка
  codeblockBg: string;
  codeblockBorder: string;
  codeblockText: string;
  codeblockLang: string;
  hljsKeyword: string;
  hljsString: string;
  hljsTitle: string;
  hljsNumber: string;
  hljsComment: string;

  // Таблицы
  tableBorder: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  tableCellBg: string;
  tableCellText: string;
  tableEvenBg: string;
  tableSelected: string;
}

/** Типографика темы */
export interface ThemeTypography {
  fontFamilyUi: string;
  fontFamilyEditor: string;
  fontFamilyCode: string;
  fontSizeEditor: number;
  lineHeightEditor: number;
}

export interface ThemeAppearance {
  flatFrame?: boolean;
  outlinedTabs?: boolean;
  compactControls?: boolean;
  compactTables?: boolean;
  shadedSidebarHeader?: boolean;
  outlinedBlocks?: boolean;
  headingDividers?: boolean;
  ruledPaper?: boolean;
  ruleColor?: string;
  ruleGap?: number;
  spellingColor?: string;
  taskColor?: string;
  tabBackground?: string;
  tabHover?: string;
  tabBorder?: string;
  tabActiveBackground?: string;
  tabActiveBorder?: string;
}

/** Полная структура темы оформления */
export interface AppTheme {
  id: string;
  name: string;
  isBuiltin?: boolean;
  baseTheme: 'dark' | 'light';
  colors: ThemeColors;
  backgrounds?: { editor?: string; panels?: string };
  appearance?: ThemeAppearance;
  typography: ThemeTypography;
}

/** Режим цветовой темы */
export type ThemeMode = 'light' | 'dark' | 'system' | string;

/** Режим отображения оглавления и предложений */
export type TocLayoutMode = 'separate' | 'combined';

/** Режим расположения статистики (справа от документа или в сайдбаре) */
export type StatsLayoutMode = 'right' | 'sidebar';

/** Режим редактирования */
export type EditorMode = 'raw' | 'seamless' | 'preview';

/** Режим акцентирования (Фокус) */
export type FocusMode = 'none' | 'paragraph' | 'sentence' | 'lines';

/** Вкладка открытого файла в редакторе */
export interface Tab {
  projectId?: number;
  edition?: import('@type-club/editor').PublicationInfo
  id: string;
  filePath: string;
  fileName: string;
  content: string;
  isModified: boolean;
  /** Счётчик для принудительного обновления */
  diskContent?: string;
  /** Позиция прокрутки (для восстановления при переключении вкладок) */
  scrollTop: number;
  /** Если заполнен — вкладка является онлайн-статьёй с type-club.ru */
  articleId?: number;
  /** Активен ли режим советчика для этой вкладки */
  suggestionMode?: boolean;
  /** Является ли вкладка временным черновиком (быстрой заметкой) */
  isDraft?: boolean;
}

/** Тип ограничения (символы или слова) */
export type LimitType = 'chars' | 'words';

/** Настройка ограничения для вкладки */
export interface WordLimit {
  /** Включено ли ограничение */
  enabled: boolean;
  /** Значение лимита */
  value: number;
  /** По чему ограничение: символы или слова */
  type: LimitType;
}

/** Состояние приложения (для useReducer) */
export interface AppState {
  /** Список открытых вкладок */
  tabs: Tab[];
  /** ID активной вкладки */
  activeTabId: string | null;
  /** Путь к открытой рабочей папке */
  folderPath: string | null;
  /** Дерево файлов текущей папки */
  fileTree: FileEntry[];
  /** Режим создания файла/папки (inline-ввод в Sidebar) */
  creating: { type: 'file' | 'folder', targetPath: string } | null;
  /** Режим отображения сайдбара: локальные файлы или онлайн-статьи */
  sidebarMode: 'local' | 'online';
  /** Кешированный список онлайн-статей (из type-club.ru) */
  onlineArticles: ArticleListItem[];
  /** Активная папка для создания файлов/папок (выбранная в сайдбаре) */
  activeExplorerPath: string | null;
  /** Режим переименования файла/папки в Sidebar */
  renaming: { path: string, type: 'file' | 'folder', pinnedRoot?: string } | null;
  /** Текущий режим темы (light | dark | system) */
  theme: ThemeMode;
  /** Выбранная дневная тема (ID) */
  lightThemeId: string;
  /** Выбранная ночная тема (ID) */
  darkThemeId: string;
  /** Пользовательские темы оформления */
  customThemes: AppTheme[];
  /** Полная конфигурация активной темы */
  activeTheme?: AppTheme;
  /** Автосохранение включено */
  autosave: boolean;
  /** Ограничение по символам/словам для активной вкладки */
  wordLimit: WordLimit;
  /** Показывать ли плашку статистики */
  showStats: boolean;
  /** Оглавление активного файла */
  activeToc: TocItem[];
  /** Режим печатной машинки */
  typewriterMode: boolean;
  /** Режим акцентирования */
  focusMode: FocusMode;
  /** Показывать пустые папки */
  showEmptyFolders: boolean;
  /** Глобальный режим редактирования */
  editorMode: EditorMode;
  /** Масштаб текста в процентах (50–200) — Ctrl+Shift++/- */
  textZoom: number;
  /** Масштаб документа в процентах (50–300) — Ctrl+Scroll, Ctrl+Alt++/- */
  documentZoom: number;
  /** Отображение сайдбара открыт/свёрнут */
  sidebarOpen: boolean;
  /** Отображение панели вкладок открыта/свёрнута */
  tabBarOpen: boolean;
  /** Текущий язык интерфейса */
  language: import('@type-club/editor').Locale;
  /** Режим расположения оглавления и предложений (раздельно или вместе) */
  tocLayoutMode: TocLayoutMode;
  /** Режим расположения плашки статистики (справа от документа или в сайдбаре) */
  statsLayoutMode: StatsLayoutMode;
  /** Список закреплённых локальных путей (файлы и папки для текущей папки) */
  pinnedLocalPaths: string[];
  /** Карта закреплённых путей по папкам */
  pinnedLocalPathsByFolder: Record<string, string[]>;
  /** Список закреплённых ID онлайн-статей */
  pinnedOnlineArticleIds: number[];
  /** Статус подключения к серверу коллаборации */
  collabStatus: 'connected' | 'connecting' | 'disconnected' | 'idle';
}

/** Действия для редьюсера состояния */
export type AppAction =
  | { type: 'OPEN_PROJECT'; payload: { projectId: number; name: string } }
  | { type: 'OPEN_FILE'; payload: { filePath: string; fileName: string; content: string; articleId?: number; edition?: import('@type-club/editor').PublicationInfo } }
  | { type: 'SET_PUBLICATION'; payload: { articleId: number; title: string; edition: import('@type-club/editor').PublicationInfo } }
  | { type: 'CLOSE_TAB'; payload: { tabId: string } }
  | { type: 'TRASH_SUCCESS'; payload: { path: string } }
  | { type: 'SET_ACTIVE_TAB'; payload: { tabId: string } }
  | { type: 'UPDATE_CONTENT'; payload: { tabId: string; content: string } }
  | { type: 'CREATE_DRAFT_TAB'; payload: { content: string; fileName?: string } }
  | { type: 'OPEN_IMPORTED_DOCUMENT'; payload: { fileName: string; content: string } }
  | { type: 'SAVE_DRAFT_SUCCESS'; payload: { tabId: string; filePath: string; fileName: string; content: string } }
  | { type: 'SET_FILE_TREE'; payload: { folderPath: string; fileTree: FileEntry[] } }
  | { type: 'MARK_SAVED'; payload: { tabId: string; filePath?: string; content?: string } }
  | { type: 'START_CREATING'; payload: { itemType: 'file' | 'folder', targetPath: string } }
  | { type: 'STOP_CREATING' }
  | { type: 'START_RENAMING'; payload: { path: string; itemType: 'file' | 'folder'; pinnedRoot?: string } }
  | { type: 'STOP_RENAMING' }
  | { type: 'RENAME_TAB_PATHS'; payload: { oldPath: string; newPath: string } }
  | { type: 'SET_ACTIVE_EXPLORER_PATH'; payload: { path: string | null } }
  | { type: 'SET_THEME'; payload: { theme: ThemeMode; activeTheme?: AppTheme } }
  | { type: 'SET_THEME_SLOTS'; payload: { lightThemeId?: string; darkThemeId?: string; themeMode?: ThemeMode; activeTheme?: AppTheme } }
  | { type: 'SET_CUSTOM_THEMES'; payload: { customThemes: AppTheme[] } }
  | { type: 'SET_LANGUAGE'; payload: { language: import('@type-club/editor').Locale } }
  | { type: 'SET_TOC_LAYOUT_MODE'; payload: { mode: TocLayoutMode } }
  | { type: 'SET_EDITOR_MODE'; payload: { mode: EditorMode } }
  | { type: 'RELOAD_LOCAL_TAB'; payload: { previous: Tab; content: string } }
  | { type: 'REFRESH_FILE_TREE'; payload: { folderPath: string; fileTree: FileEntry[] } }
  | { type: 'CLEAR_ONLINE_WORKSPACE' }
  | { type: 'SET_AUTOSAVE'; payload: { enabled: boolean } }
  | { type: 'SET_SHOW_STATS'; payload: { enabled: boolean } }
  | { type: 'SET_WORD_LIMIT'; payload: WordLimit }
  | { type: 'SET_ACTIVE_TOC'; payload: TocItem[] }
  | { type: 'SET_TYPEWRITER_MODE'; payload: { enabled: boolean } }
  | { type: 'SET_FOCUS_MODE'; payload: { mode: FocusMode } }
  | { type: 'SET_SHOW_EMPTY_FOLDERS'; payload: { enabled: boolean } }
  | { type: 'CLOSE_OTHER_TABS'; payload: { tabId: string } }
  | { type: 'SAVE_SCROLL_POSITION'; payload: { tabId: string; scrollTop: number } }
  | { type: 'SET_TEXT_ZOOM'; payload: { zoom: number } }
  | { type: 'SET_DOCUMENT_ZOOM'; payload: { zoom: number } }
  | { type: 'RECEIVE_TAB'; payload: Tab }
  | { type: 'REORDER_TABS'; payload: { fromIndex: number; toIndex: number } }
  | { type: 'SET_SIDEBAR_MODE'; payload: { mode: 'local' | 'online' } }
  | { type: 'SET_ONLINE_ARTICLES'; payload: { articles: ArticleListItem[] } }
  | { type: 'SET_SUGGESTION_MODE'; payload: { tabId: string; active: boolean } }
  | { type: 'TOGGLE_SIDEBAR' }
  | { type: 'SET_SIDEBAR_OPEN'; payload: { open: boolean } }
  | { type: 'TOGGLE_TAB_BAR' }
  | { type: 'SET_TAB_BAR_OPEN'; payload: { open: boolean } }
  | { type: 'SET_STATS_LAYOUT_MODE'; payload: { mode: StatsLayoutMode } }
  | { type: 'PIN_LOCAL_PATH'; payload: { path: string } }
  | { type: 'UNPIN_LOCAL_PATH'; payload: { path: string } }
  | { type: 'REORDER_PINNED_LOCAL_PATHS'; payload: { paths: string[] } }
  | { type: 'PIN_ONLINE_ARTICLE'; payload: { articleId: number } }
  | { type: 'UNPIN_ONLINE_ARTICLE'; payload: { articleId: number } }
  | { type: 'REORDER_PINNED_ONLINE_ARTICLES'; payload: { articleIds: number[] } }
  | { type: 'SET_PINNED_ITEMS'; payload: { localPaths?: string[]; localPathsByFolder?: Record<string, string[]>; onlineArticleIds?: number[] } }
  | { type: 'SET_COLLAB_STATUS'; payload: { status: 'connected' | 'connecting' | 'disconnected' | 'idle' } };


export interface DocxExportOptions extends NoteOptions {
  preset?: 'standard' | 'gost';
  title?: string;
}

export interface PdfExportParams {
  documentPath?: string;
  pageSize?: 'A4' | 'Letter';
  landscape?: boolean;
  pageNumbers?: boolean;
}

export interface OpenFileResult {
  filePath: string;
  fileName: string;
  content: string;
  isImported?: boolean;
}

/** Контракт window.api. Реализация Tauri находится в tauri.ts. Имя сохранено для совместимости. */
export interface IElectronAPI {
  platform: string;
  dirname: (p: string) => string;
  joinPath: (...paths: string[]) => string;
  resolvePath: (...paths: string[]) => string;
  readFile: (filePath: string, options?: { silent?: boolean }) => Promise<string>;
  readLocalImageAsDataUrl: (fileUrl: string) => Promise<string>;
  localImageUrl?: (fileUrl: string) => string;
  writeFile: (filePath: string, content: string, expectedContent?: string) => Promise<boolean>;
  watchWorkspace: (folder: string | null, files: string[]) => Promise<void>;
  onWorkspaceChanged: (callback: (change: { tree: boolean; files: string[]; paths?: string[] }) => void) => () => void;
  readBranch: import('./utils/workspaceTree').ReadBranch;
  readDir: (dirPath: string) => Promise<FileEntry[]>;
  exists: (filePath: string) => Promise<boolean>;
  createDir: (dirPath: string) => Promise<void>;
  renameItem: (oldPath: string, newPath: string) => Promise<void>;
  syncGrant?: (id: string, filePath: string | null, remember: boolean, directory?: boolean) => Promise<void>;
  syncRoot: (path: string) => Promise<{ repository: boolean; branch: string | null; available: number | null }>;
  syncSizes: (root: string, paths: string[]) => Promise<[number, string][]>;
  syncCreate: (root: string, relative: string, content?: string) => Promise<void>;
  trashSyncCopy: (filePath: string, expectedContent: string) => Promise<void>;
  deleteItem: (filePath: string) => Promise<void>;
  showItemInFolder: (filePath: string) => void;
  copyFileToClipboard: (filePath: string) => Promise<boolean>;
  startFileDrag: (filePath: string) => Promise<boolean>;
  getPathForFile: (file: File) => string;
  inspectSyncImage: (filePath: string, fileUrl: string) => Promise<{ digest: string; size: number }>;
  readSyncImage: (filePath: string, fileUrl: string) => Promise<string>;
  saveLocalImage: (filePath: string, filename: string, base64: string, folder?: string) => Promise<string | null>;
  confirmDelete: (itemName: string) => Promise<boolean>;
  openFolder: (initialDirectory?: string) => Promise<string | null>;
  openFile: () => Promise<OpenFileResult | null>;
  importFile: () => Promise<OpenFileResult | null>;
  saveFileAs: (content: string, defaultName: string, createNew?: boolean) => Promise<{ filePath: string } | null>;
  rendererReady?: () => void;
  importElectronProfile?: (includeHistory: boolean) => Promise<void>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  newWindow?: () => Promise<void>;
  moveTab?: (tab: Tab) => Promise<boolean>;
  onReceiveTab?: (receive: (tab: Tab) => boolean) => () => void;
  closeWindow: () => void;
  openExternal: (url: string) => void;
  exportSource: (content: string, defaultName: string, format: 'tex' | 'ipynb' | 'fb2' | 'epub') => Promise<boolean>;
  exportTxt: (textContent: string, defaultName: string) => Promise<boolean>;
  exportDocx: (markdownContent: string, defaultName: string, options?: DocxExportOptions) => Promise<boolean>;
  exportHtml: (content: string, defaultName: string) => Promise<boolean>;
  exportPdf: (content: string, defaultName: string, options?: PdfExportParams) => Promise<boolean>;
  /** Чтение настроек и истории за один вызов */
  storeGetAll: () => Promise<Record<string, unknown>>;
  /** Чтение настройки или значения из истории */
  storeGet: (key: string) => Promise<unknown>;
  /** Сохранение настройки или значения истории */
  storeSet: (key: string, value: unknown) => Promise<void>;
  /** Включить/выключить спеллчекер */
  setSpellcheck: (enabled: boolean) => Promise<void>;
  /** Получить текущее состояние спеллчекера */
  getSpellcheck: () => Promise<boolean>;
  /** Получить активные языки проверки орфографии */
  getSpellcheckLanguages: () => Promise<string[]>;
  /** Установить активные языки проверки орфографии */
  setSpellcheckLanguages: (languages: string[]) => Promise<boolean>;
  /** Получить список пользовательских слов */
  getCustomDictionaryWords: () => Promise<string[]>;
  /** Добавить слово в пользовательский словарь */
  addCustomWord: (word: string) => Promise<boolean>;
  /** Удалить слово из пользовательского словаря */
  removeCustomWord: (word: string) => Promise<boolean>;
  /** Проверить, считается ли слово ошибочным по спеллчекеру */
  isWordMisspelled: (word: string) => Promise<boolean>;
  /** Получить варианты исправлений для слова */
  getWordSuggestions: (word: string) => Promise<string[]>;
  /** Пакетная проверка списка слов */
  checkWords: (words: string[]) => Promise<string[]>;
  /** Подписка на данные контекстного меню спеллчекера */
  onContextMenuInfo: (callback: (info: { misspelledWord: string; dictionarySuggestions: string[]; x: number; y: number }) => void) => () => void;
  /** Получить файлы, переданные при старте (Open with...) */
  getFilesToOpen: () => Promise<string[]>;
  /** Подписаться на открытие новых файлов (когда приложение уже запущен) */
  onOpenFiles: (callback: (paths: string[]) => void) => () => void;
  /** Диалог подтверждения выхода с несохранёнными файлами */
  confirmExit: (fileNames: string[]) => Promise<'save' | 'discard' | 'cancel'>;
  /** Подписка на событие закрытия окна */
  onBeforeClose: (callback: () => void) => () => void;
  /** Подтвердить закрытие окна (разрешить) */
  confirmClose: () => void;
  syncConditions?: () => Promise<import('./utils/syncPolicy').Conditions>;
  syncTray?: (open: string, quit: string) => Promise<void>;
  syncStartup?: (enabled?: boolean) => Promise<boolean>;
  /** Увеличить масштаб интерфейса */
  zoomIn: () => number;
  /** Уменьшить масштаб интерфейса */
  zoomOut: () => number;
  /** Сбросить масштаб интерфейса */
  zoomReset: () => number;
  /** Получить сохраненные пользовательские темы */
  getCustomThemes: () => Promise<AppTheme[]>;
  /** Сохранить пользовательскую тему */
  saveCustomTheme: (theme: AppTheme) => Promise<boolean>;
  /** Удалить пользовательскую тему */
  deleteCustomTheme: (themeId: string) => Promise<boolean>;
  /** Экспорт темы в JSON файл */
  exportTheme: (theme: AppTheme) => Promise<boolean>;
  /** Импорт тем из JSON файла */
  importThemes: () => Promise<AppTheme[] | null>;
  /** Автообновление приложения */
  getAppVersion: () => Promise<string>;
  checkUpdate: (siteUrl: string) => Promise<UpdateInfo>;
  downloadUpdate: (downloadUrl: string, fileName: string, expectedSha256?: string) => Promise<{ success: boolean; filePath: string; sha256?: string }>;
  installUpdate: (filePath: string, installType: string) => Promise<{ success: boolean; error?: string }>;
  onUpdateProgress: (callback: (progress: { bytesDownloaded: number; totalBytes: number; percent: number }) => void) => () => void;
}

export interface UpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseDate?: string;
  releaseNotes?: string[];
  releaseNotesByLocale?: import('./utils/releaseNotes').LocalizedReleaseNotes;
  installType?: 'portable' | 'installer' | 'appimage' | 'linux-package' | 'dmg';
  fileInfo?: { file: string; size: number; sha256?: string } | null;
  downloadUrl?: string | null;
  downloadsPageUrl?: string;
  error?: string;
}

declare global {
  interface Window {
    api: IElectronAPI;
  }
}
