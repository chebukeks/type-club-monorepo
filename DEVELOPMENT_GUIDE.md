# Type Club — Development Guide

## Обзор

Type Club — монорепа с общим Markdown-редактором (ProseMirror), десктопным приложением (Rust и Tauri 2) и веб-версией.

```
type-club-monorepo/
├── packages/
│   └── editor/          @type-club/editor — общий редактор (плагины ProseMirror + EditorCore)
├── apps/
│   ├── desktop/         Tauri 2, Rust и React
│   └── web/             SPA (бывший type-club-web/frontend)
├── backend/             FastAPI (бывший type-club-web/backend)
├── nginx/               Конфиги веб-сервера
├── DEPLOY.md            Инструкции по деплою
├── SECURITY.md          Политика безопасности
└── package.json         npm workspaces
```

### Стек технологий

| Технология | Назначение |
|---|---|
| Rust и Tauri 2 | Десктопная оболочка, доступ к файловой системе |
| React 18 | UI-фреймворк |
| TypeScript 5 | Язык (strict mode) |
| ProseMirror | Ядро WYSIWYG-редактора |
| Vite 6 | Сборщик + HMR |
| Tailwind CSS v4 | Стилизация UI-компонентов |
| KaTeX | Рендеринг LaTeX-формул |
| markdown-it | Парсинг Markdown → ProseMirror |
| highlight.js | Подсветка синтаксиса в код-блоках |
| Web Storage и history.rs | Персистентное хранилище настроек (desktop) |
| FastAPI | Бэкенд (веб-версия) |
| PostgreSQL | База данных (веб-версия) |
| lucide-react | Иконки UI |

---

## Быстрый старт

Установите Node.js 24, стабильный Rust и [зависимости своей платформы](apps/desktop/rust/README.md).

```bash
# 1. Клонировать монорепу
git clone https://github.com/chebukeks/type-club-monorepo.git
cd type-club-monorepo

# 2. Установить все зависимости (npm workspaces)
npm ci

# 3. Запустить dev-сервер:

# Десктоп (Tauri + Vite HMR, подключение к продакшену type-club.ru):
npm run dev:desktop

# Десктоп + локальный бэкенд (http://localhost:8000):
npm run dev:desktop:local

# Веб-версия (SPA, :5173):
npm run dev:web
# или вручную:
cd apps/web && npm run dev
```

### Подключение десктопа к локальному бэкенду

По умолчанию `npm run dev:desktop` подключается к онлайн-серверу `https://type-club.ru`.

Чтобы тестировать десктоп с локальным бэкендом:
1. Запустите локальный бэкенд: `docker compose -f docker-compose.local.yml up`
2. Запустите десктоп командой `npm run dev:desktop:local` (или `npm run dev:local` из `apps/desktop/`)

Альтернативно можно создать файл `apps/desktop/.env.local` с текстом `VITE_SITE_URL=http://localhost:8000` и запускать обычный `npm run dev:desktop`.

---

## Архитектура десктоп-приложения

Начиная с 0.9.27 все релизные пакеты Windows, Linux и macOS используют Rust и Tauri 2.
Новые функции десктопа разрабатываем здесь. Electron сохраняется для сравнения поведения,
тестов совместимости и переноса старых профилей.

### Где менять код

| Изменение | Каталог |
| --- | --- |
| Markdown, плагины ProseMirror и общие элементы редактора | `packages/editor/src/` |
| Вкладки, меню, панели и состояние десктопа | `apps/desktop/src/` |
| Связь React с нативными функциями | `apps/desktop/src/tauri.ts` и `apps/desktop/src/types.ts` |
| Окна, файловая система, диалоги, печать и обновления | `apps/desktop/src-tauri/src/` |
| Запуск, упаковка и сравнительные тесты | `apps/desktop/rust/` |

### Запуск и отладка

`apps/desktop/rust/dev.mjs` запускает Vite с `vite.tauri.config.ts`, подготавливает словари
и вызывает `cargo run`. Интерфейс загружается в системный WebView из `http://127.0.0.1:5174`.
Закройте окно перед переключением между основным и локальным API. Для проверки с телефона
используйте веб-клиент на порту 5173.

Точка входа `src/tauriMain.ts` сначала устанавливает `window.api` через `src/tauri.ts`,
затем подключает `src/main.tsx` с React. Изменения интерфейса подхватывает Vite.
После правок Rust перезапустите команду разработки. Для проверки перетаскивания, буфера
обмена и работы с файлами используйте окно Tauri.

---

## Пакет @type-club/editor

Общий редактор, используемый десктопом и веб-версией:

```
packages/editor/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts              # Публичный API пакета
    ├── types.ts              # EditorMode, EditorProps, FocusMode, TocItem, CollaborationConfig
    ├── EditorCore.tsx         # Базовый компонент редактора ( seamless / raw / preview )
    ├── i18n/                 # Интернационализация и словари
    │   ├── index.ts          #   Экспорт getTranslation, createTranslator, типов
    │   ├── en.ts             #   Словарь английского языка (источник типов)
    │   └── ru.ts             #   Словарь русского языка
    └── editor/               # Плагины ProseMirror
        ├── schema.ts              # Схема документа (ноды + марки)
        ├── markdownConfig.ts      # Парсер + Сериализатор (MD ↔ PM) + generateExportHtml()
        ├── keymap.ts              # Горячие клавиши редактора
        ├── inputRules.ts          # Авто-форматирование при вводе
        ├── editorTheme.ts         # CSS-стили WYSIWYG-отображения
        ├── seamlessPlugin.ts      # Typora-стиль
        ├── suggestionPlugin.ts    # Режим советчика (фильтрация транзакций, марки советов)
        ├── suggestionActionPlugin.ts # Плагин действий над советами (принять/отклонить)
        ├── suggestionNoteView.ts  # NodeView: примечания советчика
        ├── collaborationPlugin.ts # Yjs-синхронизация соавторства
        ├── spellcheckPlugin.ts    # Подсветка орфографических ошибок (декорации ProseMirror)
        ├── spellcheckService.ts   # Сервис валидации слов и предложений
        ├── codeBlockView.ts       # NodeView: блоки кода + highlight.js
        ├── mathBlockView.ts       # NodeView: блочные формулы (KaTeX)
        ├── mathInlineView.ts      # NodeView: инлайн-формулы
        ├── mathActivePlugin.ts    # Переключение редактирования/рендера формул
        ├── linkTooltipPlugin.ts   # Тултип при наведении на ссылку
        ├── syntaxHighlightPlugin.ts # Подсветка синтаксиса
        ├── focusModePlugin.ts     # Режим акцентирования
        ├── foldingPlugin.ts       # Сворачивание заголовков
        ├── headingView.ts         # NodeView: заголовки
        ├── imageView.ts           # NodeView: изображения + YouTube
        ├── interactivePlugin.ts   # Интерактивные элементы
        ├── pastePlugin.ts         # Умная вставка (блоки — после абзаца, текст — инлайн)
        ├── tableEditPlugin.ts     # Режим редактирования таблиц (overlay, DnD, позиционирование)
        ├── tocPlugin.ts           # Оглавление (Table of Contents)
        └── typographyPlugin.ts    # Авто-типографика (-- → —)
```

### EditorCore — API

```typescript
<EditorCore
  content={markdown}           // Содержимое в markdown
  editorMode="seamless"         // 'raw' | 'seamless' | 'preview'
  onChange={(md) => ...}        // Коллбэк при изменении
  textZoom={100}                // Масштаб текста (%)
  documentZoom={100}            // Масштаб документа (%)
  readOnly={false}              // Только чтение
  collaboration={collabConfig}  // Настройки Yjs/WebSocket синхронизации
  userRole="author"             // 'author' | 'co_author' | 'editor' | null
  userId={123}                  // ID пользователя
  userNickname="Alex"           // Никнейм для подписи советов
  suggestionModeActive={false}  // Флаг активности режима советчика
  className="typewriter-mode"   // CSS-класс на контейнер
  focusMode="paragraph"         // 'none' | 'paragraph' | 'sentence' | 'lines'
  onTocUpdate={(toc) => ...}    // Коллбэк оглавления (вызывается в seamless и preview)
  onEditorView={(view) => ...}  // Доступ к EditorView
  extraPlugins={[...]}          // Дополнительные ProseMirror-плагины
  containerStyle={{...}}        // Инлайн-стили контейнера
/>
```

---

## Управление состоянием (Desktop)

Состояние вкладок, рабочей папки и тем хранится в [EditorContext.tsx](apps/desktop/src/context/EditorContext.tsx).
Типы `Tab`, `AppState` и действия `AppAction` определены в [types.ts](apps/desktop/src/types.ts).

| Сценарий | Действия редьюсера |
| --- | --- |
| Открыть файл или создать черновик | `OPEN_FILE`, `CREATE_DRAFT_TAB` |
| Переключить или закрыть вкладку | `SET_ACTIVE_TAB`, `CLOSE_TAB` |
| Изменить и сохранить текст | `UPDATE_CONTENT`, `MARK_SAVED` |
| Сохранить черновик в первый раз | `SAVE_DRAFT_SUCCESS` |
| Обновить дерево и пути вкладок | `SET_FILE_TREE`, `RENAME_TAB_PATHS` |
| Применить тему или изменить дневной и ночной пресеты | `SET_THEME`, `SET_THEME_SLOTS` |

### Автосохранение

- Локальный файл сохраняется через секунду после последнего изменения. Черновики без пути пропускаются.
- Для изменённых онлайн-статей используется отдельный таймер с интервалом 20 секунд.
- При потере фокуса окна и смене вкладки редактор дополнительно сохраняет изменения.
- Настройка `autosave` сохраняется через `window.api.storeSet`.

### Инициализация при запуске

`src/tauri.ts` хранит настройки интерфейса в `localStorage` под ключом `preview-settings`.
Последняя папка и недавние файлы и папки проходят через `get_history` и `set_history` в Rust.
`storeGetAll` объединяет оба источника. При переносе профиля `src/main.tsx` ждёт завершения
импорта перед первым рендером. Сохраняйте совместимость с существующими ключами.

---

## ProseMirror: как работает редактор

### Жизненный цикл документа

```
Открытие файла:
  fs.readFile → markdown → parseMarkdown() → ProseMirror Doc

Редактирование:
  ProseMirror Doc → serializeMarkdown() → UPDATE_CONTENT → state.content

Сохранение (Ctrl+S):
  state.content → fs.writeFile → MARK_SAVED
```

### Schema

Определена в `packages/editor/src/editor/schema.ts`.

**Ноды:** `doc`, `paragraph`, `heading`, `blockquote`, `code_block`, `bullet_list`, `ordered_list`, `list_item`, `table`, `table_row`, `table_cell`, `table_header`, `math_inline`, `math_block`, `image`, `horizontal_rule`, `hard_break`

**Марки:** `strong`, `em`, `code`, `s`, `highlight`, `spoiler`, `link`

### Порядок плагинов в ProseMirror

Важен: кастомные keymap-плагины должны идти перед `baseKeymap`, чтобы перехватывать клавиши первыми. Сборка плагинов — в `EditorCore.tsx`.

### Редактирование таблиц (tableEditPlugin)

1. **HTML5 Drag-and-Drop Lifecycle**: Для перетаскивания строк/столбцов транзакция `moveTableColumn`/`moveTableRow` откладывается до события `dragend` через `pendingColMove`/`pendingRowMove` и `setTimeout(..., 0)`. Это защищает нативную drag-сессию браузера от обрыва при пересоздании DOM-оверлея.
2. **Устойчивость к коллаборации (Yjs)**: Метод `apply()` использует сопоставление с отрицательным смещением `tr.mapping.map(prev, -1)` и автоматический резолв объемлющей ноды `table` через `$pos.depth`. Это исключает потерю фокуса таблицы при сопутствующих Yjs-транзакциях.
3. **Позиционирование и z-index**: Оверлей редактирования таблицы использует `z-index: 20` и слушатели `scroll` / `resize`, автоматически скрываясь (`display: none`), если таблица уходит за пределы видимой области редактора под шапку.

### Добавление нового элемента

1. Добавить нод/марку в `packages/editor/src/editor/schema.ts`
2. Добавить парсинг в `packages/editor/src/editor/markdownConfig.ts`
3. Добавить сериализацию в `packages/editor/src/editor/markdownConfig.ts`
4. (Опционально) Создать NodeView в `packages/editor/src/editor/`
5. Если нод должен вставляться из буфера как самостоятельный блок (после абзаца, как таблица/изображение) — добавить имя ноды в `BLOCK_PASTE_NODES` в `packages/editor/src/editor/pastePlugin.ts`
6. Проверить round-trip: `parse(serialize(parse(md))) === parse(md)`
7. Убедиться что оба приложения (desktop + web) работают после изменений

---

## Команды Tauri и события

В таблице пути указаны относительно `apps/desktop/`.

| Задача | Куда смотреть |
| --- | --- |
| Открытие, чтение и запись | `src/tauri.ts` → `open_file`, `read_file`, `write_file` в `src-tauri/src/main.rs` и проверки рабочей области в `files.rs` |
| Внешние изменения файлов | `watch_workspace`, `watch.rs` и событие `workspace-change` |
| Открытие при запуске и перетаскивание файлов | `startup_files`, события `open-markdown` и `markdown-drop` |
| Орфография | `check_words` и `suggest_words` в `spelling.rs` и `spelling/` |
| Импорт и экспорт | `exchange.rs`, `exchange/docx.rs`, `printing.rs` и `src/print.ts` |
| Изображения и внешние ссылки | `media.rs` и `shell.rs` |
| Настройки, история и перенос профиля | `src/tauri.ts`, `history.rs` и `profile.rs` |
| Обновления | `updates.rs` и событие `preview-progress` |

### Как добавить системную операцию

1. Опишите входные данные и результат метода `window.api` в `src/types.ts`. Имя интерфейса `IElectronAPI` сохранилось для совместимости.
2. Реализуйте `#[tauri::command]` в подходящем модуле Rust. Проверьте аргументы и доступ к ресурсу в Rust. Для файлов используйте существующие проверки `Workspace`.
3. Зарегистрируйте команду в `tauri::generate_handler!` в `src-tauri/src/main.rs`. Разрешения для API Tauri проверяйте в `src-tauri/tauri.conf.json`.
4. Свяжите метод с командой в `src/tauri.ts` через `invoke`. Для подписок возвращайте функцию отписки. В React вызывайте метод через `window.api`.
5. Добавьте тесты Rust на успешный вызов и отказ в доступе. Проверьте отмену диалога и отображение ошибок в окне приложения.

---

## Горячие клавиши

### Глобальные (MenuBar)

| Комбинация | Действие |
|---|---|
| `Ctrl+S` | Сохранить |
| `Ctrl+Shift+S` | Сохранить как... |
| `Ctrl+O` | Открыть файл |
| `Ctrl+Shift+O` | Открыть папку |
| `Ctrl+N` | Создать файл |
| `Ctrl+Shift+N` | Создать папку |
| `F5` | Обновить вкладку |

### Редактор (ProseMirror keymap)

| Комбинация | Действие |
|---|---|
| `Ctrl+B` | Жирный |
| `Ctrl+I` | Курсив |
| `Ctrl+E` | Инлайн-код |
| `Ctrl+Shift+X` | Зачёркивание |
| `Ctrl+Shift+H` | Выделение |
| `Ctrl+Shift+.` | Блок-цитата |
| `Tab` / `Shift+Tab` | Списки / таблицы |
| `Backspace` | Удаление math/таблиц/заголовков |

### Зум (Desktop)

| Комбинация | Действие |
|---|---|
| `Ctrl` + `=`/`-` | Интерфейс |
| `Ctrl+Shift` + `=`/`-` | Текст |
| `Ctrl+Alt` + `=`/`-` | Документ |
| `Ctrl+Scroll` | Документ |
| `Ctrl+Shift+Scroll` | Текст |
| `Ctrl` + `0` | Сброс интерфейса |
| `Ctrl+Shift` + `0` | Сброс текста |
| `Ctrl+Alt` + `0` | Сброс документа |

---

## Стилизация

### Темы (Desktop)

`ThemeMode` поддерживает `light`, `dark`, `system` и идентификатор пользовательской темы. Выбор сохраняется через `window.api.storeSet`. Цвета задают CSS-переменные в `src/index.css` и текущая тема.

### Подход к стилям

- Tailwind CSS v4 для компонентов
- CSS-in-JS (строки) для ProseMirror (`packages/editor/src/editor/editorTheme.ts`)
- Глобальные стили и CSS-переменные в `src/index.css` каждого приложения

### Единый дизайн dropdown/popup и контекстных меню (Desktop & Web)

```
Контейнер:  bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-xl shadow-2xl backdrop-blur-xl py-1 z-50
Пункт:      CSS-класс .menu-item  (padding: 6px 12px !important, flex, justify-content: space-between)
Hover:      .menu-item.enabled:hover → background: var(--menu-hover-bg)
Текст:      12px (text-xs, font-size: 12px !important), шорткаты и стрелки: 10px (text-[10px] text-[var(--text-dim)])
Высота:     компактная (~28px строка)
```

Для строк меню используйте `.menu-item`. Проверяйте отступы, фокус и прокрутку в системном WebView. См. [дизайн десктопа](apps/desktop/DESIGN.md).

### Единый дизайн модальных окон

Все модалки используют CSS-классы: `.modal-overlay`, `.modal-panel`, `.modal-title`, `.modal-input`, `.btn-primary`, `.btn-secondary` и т.д. Определены в `src/index.css`.

---

## Интернационализация и локализация (i18n)

Вся текстовая локализация проекта централизована в пакете `@type-club/editor/src/i18n/`.

### Структура и типобезопасность

- `packages/editor/src/i18n/en.ts` — основной английский словарь. Тип `TranslationKey` определяется автоматически как `keyof typeof en`.
- `packages/editor/src/i18n/ru.ts` — русский словарь со строгой проверкой соответствия ключей `Record<TranslationKey, string>`.
- `packages/editor/src/i18n/index.ts` — хелперы `getTranslation(locale, key, params)` и `createTranslator(locale)`.

### Использование в Web-приложении

```tsx
import { useLanguage } from '../context/LanguageContext';

export function MyComponent() {
  const { t, language, setLanguage } = useLanguage();
  return (
    <div>
      <h1>{t('articles.title')}</h1>
      <p>{t('articles.viewsCount', { count: 42 })}</p>
    </div>
  );
}
```

### Использование в Desktop-приложении

```tsx
import { useEditor } from '../context/EditorContext';

export function MyDesktopComponent() {
  const { t, language, setLanguage } = useEditor();
  return <button>{t('common.save')}</button>;
}
```

### Использование в ванильном JS / плагинах ProseMirror

```ts
import { getTranslation, Locale } from '@type-club/editor';

const label = getTranslation('ru', 'suggestion.accept');
```

### Добавление новых ключей

1. Добавьте ключ и английский текст в `packages/editor/src/i18n/en.ts`.
2. Добавьте соответствующий перевод в `packages/editor/src/i18n/ru.ts`. Если ключ пропущен или опечатан, TypeScript выдаст ошибку сборки.
3. Используйте ключ через `t('your.key')`.

---

## Интеграция с type-club.ru

### API (Desktop + Web)

В десктопе `src/api.ts` передаёт HTTP-запросы к `https://type-club.ru/api` через команду
`api_request` в `src-tauri/src/api.rs`. Для локального API используется `fetch`.
Проверяйте оба режима при изменении авторизации, загрузки файлов или обработки ошибок.
Адрес совместного редактирования задаёт `src/config.ts`. Локально это `ws://localhost:8001/collab`
при `VITE_SITE_URL=http://localhost:8000`. Для другого адреса задайте `VITE_COLLAB_WS_URL`.

### API endpoints

| Метод | Endpoint | Описание |
|---|---|---|
| POST | `/api/auth/register` | Регистрация |
| POST | `/api/auth/login` | Вход |
| GET | `/api/auth/me` | Текущий пользователь |
| PATCH | `/api/auth/me` | Обновить профиль |
| POST | `/api/articles` | Создать статью |
| PATCH | `/api/articles/:id` | Обновить статью |
| POST | `/api/articles/:id/images` | Загрузить изображение в статью |
| GET | `/api/articles/:id/images` | Список изображений статьи |
| DELETE | `/api/images/:id` | Удалить изображение |

---

## Работа с изображениями, Mermaid-диаграммами и ссылками

### 1. Лайтбокс изображений и диаграмм (`ImageLightbox.ts`)
- **Расположение:** `packages/editor/src/editor/ImageLightbox.ts`.
- **Назначение:** Полноэкранный просмотрщик изображений и Mermaid-диаграмм в режимах `preview` и `read-only`.
- **Возможности управления:**
  - **Панорамирование (Pan):** Зажатая средняя кнопка мыши (**mouse3**) позволяет перетаскивать увеличенное изображение в любом направлении (аналог Figma/графических редакторов). При масштабе более 100% также работает перетаскивание левой кнопкой мыши.
  - **Масштабирование (Zoom):** Масштабирование колесиком мыши относительно точки курсора (от 10% до 1000%), кнопки панели инструментов (+, −, 1:1, Fit) и интерактивный слайдер `.type-club-lightbox-slider`.
  - **Закрытие:** Закрывается по Esc, кнопке ✕ и по клику на темный фон (с проверкой смещения курсора `dist < 5px`, исключающей случайное закрытие при панорамировании).
- **Интеграция:** Подключен в `imageView.ts` и `codeBlockView.ts` (при клике в режимах просмотра выставляется курсор `cursor: zoom-in` и вызывается `ImageLightbox.open(...)`).

### 2. Mermaid-диаграммы и перенос текста
- **Конфигурация рендерера и субпиксельный фикс:** В `packages/editor/src/editor/codeBlockView.ts` Mermaid инициализирован с флагами `wrappingWidth: 250` для flowchart и `wrap: true` для sequence. Рендер выполняется через `renderMermaidWithSubpixelFix`: во время замера разметки Mermaid в `addHtmlSpan` перехватывается `Element.prototype.getBoundingClientRect`, компенсируя дробные значения ширины (`rect.width - targetW < 1.5px`), возникающие из-за системного DPI (125%/150%/175%) или зума браузера. Это гарантирует, что строгое условие Mermaid `bbox.width === width` выполняется, блок переключается в многострочный режим `white-space: break-spaces`, а высота контейнера и фигуры SVG рассчитываются под реальное количество строк без выпадения текста снизу.
- **Стилизация:** В `packages/editor/src/editor/editorTheme.ts` для элементов `foreignObject` задано `overflow: visible`, а для внутренних контейнеров `foreignObject > div` задано `width: 100% !important; display: table !important; white-space: break-spaces !important; text-align: center;`. Это обеспечивает безупречное многострочное отображение и центрирование текста внутри фигур диаграмм.

### 3. Относительные ссылки (Desktop)
- **Перехват:** В `interactivePlugin.ts` относительные ссылки (без протокола, `#` и `//`) генерируют DOM-событие `editor-open-relative-link`. В вебе относительные ссылки игнорируются.
- **Обработка в Desktop:** В `apps/desktop/src/components/MarkdownEditor.tsx` ссылка разрешается относительно директории текущего файла (`window.api.dirname(currentFilePath)`):
  - Файлы `.md` / `.markdown` открываются во вкладках десктоп-редактора.
  - Файлы сторонних форматов (изображения, PDF, документы) открываются через ОС (`window.api.openExternal`).

### 4. Контекстное меню изображений
- При клике правой кнопкой мыши на изображение в режиме редактирования вызывается событие `editor-image-context-menu`.
- Включает до 5 действий с контекстным разделением:
  1. **Копировать изображение** — копирование бинарного Blob в буфер обмена системы.
  2. **Копировать ссылку** — для изображений по URL.
  3. **Встроить изображение** — преобразование URL в локальный base64 `data:` URI в документе.
  4. **Загрузить в Type Club** — отображается **только для онлайн-статей** (вызывает `POST /api/articles/:id/images`).
  5. **Сохранить локально** — отображается **только в Desktop и только для локальных файлов на диске** (сохраняет файл рядом со статьей и заменяет ссылку на относительную).

### 5. Безопасность и хранение изображений на бэкенде
- **Модель:** `ArticleImage` (`backend/app/models.py`) с внешним ключом на статью и пользователя.
- **Ограничения:**
  - Загрузка только для авторизованных авторов и соавторов онлайн-статей.
  - Максимум 10 МБ на файл.
  - Лимит 500 МБ суммарного объема картинок на одну статью.
- **Проверка содержимого:**
  - Валидация сигнатур (magic bytes) для PNG, JPEG, GIF, WEBP.
  - Глубокая проверка и санитизация SVG (блокировка `<script>`, инлайн JS-атрибутов и псевдопротоколов).
  - Защита от Path Traversal (генерация случайного UUID-имени файла).
- **Автоочистка:** В `backend/app/tasks/cleanup_images.py` реализована функция `cleanup_orphaned_images`: неиспользуемые изображения (отсутствующие в тексте статьи) автоматически удаляются с диска и из базы данных.

---

## Мобильный редактор и панель инструментов (Mobile UX)

В веб-версии (`apps/web`) реализован специализированный мобильный интерфейс, адаптированный под сенсорные экраны и виртуальную клавиатуру смартфонов.

### 1. Мобильная панель инструментов (`MobileToolbar.tsx`)
- **Синхронизация с клавиатурой**: Панель позиционируется через `visualViewport` (`window.visualViewport.height` и `offsetTop`). При открытии и закрытии экранной клавиатуры Android/iOS панель плавно следует за видимой областью без задержек.
- **Сохранение фокуса**: Все кнопки мобильного тулбара снабжены `onPointerDown={(e) => e.preventDefault()}`, что предотвращает потерю фокуса и каретки в ProseMirror при нажатии.
- **Категории и всплывающие меню**:
  - `Aa` — Форматирование (жирный, курсив, зачёркнутый, код, маркер, спойлер).
  - `H` — Заголовки (H1, H2, H3, параграф). При активном заголовке кнопка отображает его уровень (`H1`/`H2`/`H3`).
  - `☰` — Списки и цитаты (маркированный, нумерованный, чек-лист, цитата).
  - `+` — Меню вставки (Таблица, Код-блок, Формула, Изображение).
- **Вставка изображений**:
  - Поддерживает три режима: фото прямо с камеры (`capture="environment"`), выбор из галереи устройства и вставка ссылки/файла из буфера обмена (`navigator.clipboard`).

### 2. LaTeX Math Companion Bar (Панель формул)
- При попадании каретки внутрь математической формулы (`math_inline` или `math_block`, функция `isInMath(state)`):
  - Стандартные текстовые инструменты автоматически скрываются.
  - Активируется компактная горизонтальная панель быстрых математических символов:
    `\`, `{ }`, `^`, `_`, `a/b`, `√x`, `( )`, `=`, `+`, `−`, `·`, `π`, `±`, `≤`, `≥`, `∞`.
  - **Умная вставка**: парные символы позиционируют каретку внутрь (`{}` помещает курсор между скобок, `\frac{}{}` в числитель). Если был выделен текст, он автоматически оборачивается (например, `x` $\to$ `\sqrt{x}`).
  - Справа закреплена выделенная кнопка «Выход», моментально возвращающая пользователя в обычный режим редактирования текста.

### 3. Универсальный выход (`universalExitCommand`, `canExit`)
- Экспортируется из `@type-club/editor`.
- **Для инлайн-стилей**: если каретка находится внутри жирного, курсива, кода, спойлера или `math_inline`, команда переносит каретку за правую границу текущего стиля в пределах того же параграфа и сбрасывает `storedMarks`.
- **Для блочных элементов**: внутри таблиц, блоков кода, блочных формул, списков и цитат команда создает новый пустой параграф ниже и переносит каретку туда.
- Кнопка выхода появляется в тулбаре динамически только тогда, когда выход применим (`canExit(state)`).

### 4. Действия с изображениями на мобильных устройствах
- При тапе на кнопку `...` в оверлее изображения:
  - Вызывается `document.activeElement.blur()`, мгновенно скрывающий экранную клавиатуру, чтобы она не перекрывала меню.
  - Предотвращено выделение ноды картинки и текста описания под ней.
  - Тултип редактирования ссылок (`linkTooltipPlugin`) изолирован и не всплывает при выборе изображений.
  - Открывается удобный мобильный Bottom Sheet с закругленными кнопками и иконками Lucide: Копировать картинку, Копировать ссылку, Встроить в markdown (base64 data-uri), Загрузить на сервер Type Club, Удалить.

---

## Сборка и выпуск

Из корня монорепозитория запускайте нужную проверку.

| Команда | Результат |
| --- | --- |
| `npm run build:web` | Сайт в `apps/web/dist/` |
| `npm run tauri:ui -w apps/desktop` | Подготовка словарей, проверка типов, интерфейс и страница печати в `apps/desktop/dist-tauri/` |
| `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` | Тесты Rust после сборки интерфейса |
| `npm run tauri:build -w apps/desktop` | Отладочная сборка интерфейса и приложения |
| `npm run build:desktop` | Пакеты текущей платформы в `apps/desktop/release/<версия>/` |
| `npm run build` | Сайт, десктоп и MCP-сервер |

На Windows при использовании MinGW перед ручными командами Cargo и сборкой пакетов задайте в PowerShell `$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'`.
Для проверки печати и совместного редактирования см. [сценарии Tauri](apps/desktop/rust/README.md).

Релиз собирает `rust/package-host.mjs` через платформенные скрипты. Версию берите из `apps/desktop/package.json`.
Идентификатор и версия Preview в `src-tauri/tauri.conf.json` относятся к отдельной конфигурации.
[Инструкция по выпуску](DEPLOY.md) описывает подготовку тега, подпись и публикацию.
Для проверки без публикации запустите workflow `Build Type Club Desktop` с `verify_release=true`.

---

## Рекомендации по разработке

1. **Общий редактор** — после изменений в `packages/editor/` запустите из корня `npm test`, `npm run build:web` и `npm run tauri:ui -w apps/desktop`. Проверьте поведение в браузере и окне Tauri.

2. **Round-trip:** при изменении парсера/сериализатора всегда проверять: открыть .md → отредактировать → сохранить → открыть снова → содержимое не потерялось

3. **Порядок плагинов в ProseMirror:** кастомные keymap-плагины должны идти перед `baseKeymap`. Сборка — в `packages/editor/src/EditorCore.tsx`

4. **Desktop-специфичные плагины** (typewriterPlugin) передаются через проп `extraPlugins` в `EditorCore`

5. **Заголовок окна** — при изменениях в `TitleBar.tsx` проверьте перетаскивание, двойной щелчок и клики по кнопкам. Обработчик в `src/tauri.ts` проверяет `-webkit-app-region` на самом элементе под курсором.

6. **PDF** — `src/print.ts` готовит документ в отдельном WebView. Печать и обработку результата выполняет `src-tauri/src/printing.rs`.

7. **Горячие клавиши:** использовать `e.code` (физический код) вместо `e.key` для корректной работы в любой раскладке

8. **Настройки** — используйте методы `window.api.storeGet` и `storeSet`. Пути из истории проверяет Rust.

9. **Автосохранение** — проверяйте локальные файлы и онлайн-статьи при смене вкладки и потере фокуса

10. **File Association** — single instance lock, `getFilesToOpen()` + `onOpenFiles(callback)`

11. **CSS-переменные тем** — каждый app определяет свои переменные в `index.css`. `editorTheme.ts` использует переменные нейтрально (работает в любом app)
