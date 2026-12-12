# Эксперимент с Rust в Type Club Desktop

На первом этапе Electron отвечает за окна и IPC, React и общий редактор остаются без изменений.
Чистые функции переносим по одной через N-API. Для каждой сохраняем реализацию TypeScript,
записываем её поведение через Rust Anything и проверяем совпадение до переключения клиента.

## Порядок переноса

1. Очистка текста PDF в `electron/pdfText.ts`. Проверяем заголовки страниц, переносы, списки,
   кириллицу и границы абзацев. Извлечение текста из PDF пока выполняет pdf-parse.
2. Импорт DOCX и HTML в `electron/documentText.ts`. Rust преобразует OMML в LaTeX
   и HTML в Markdown. JSZip и Mammoth продолжают читать архив и создавать HTML.
   Набор `document-text/inputs.jsonl` включает вложенные формулы, таблицы и списки.
   Сохраняются особенности исходного конвертера. Например, если в корне перед
   `<m:deg>` стоит `<m:radPr/>`, степень при импорте теряется.
3. Экспорт DOCX в `electron/docxPlan.ts`. Rust убирает метаданные и разметку правок,
   затем строит структуру документа из токенов markdown-it. Оформление и запись
   архива остаются в `electron/docxExporter.ts` и библиотеке docx.
   Тест `docx-plan/export.test.mjs` сравнивает содержимое распакованных файлов
   с шестью эталонами из коммита `95ff7f9` для обычного профиля и ГОСТ.
   Из XML исключаются только даты создания и изменения. При обновлении docx
   проверьте изменения XML до замены эталонных сумм.
4. Орфография в `electron/spellRules.ts`. Rust фильтрует слова, готовит кандидатов
   для проверки русских словоформ, нормализует пользовательские слова, выбирает язык
   и удаляет повторы из подсказок. Загрузка словарей, поиск через nspell и SCOWL,
   рекурсивная проверка и дефисные слова остаются в `electron/spellchecker.ts`.
   При изменении приставок или суффиксов в `modernWords.ts` обновите таблицы
   в `spell-rules/src/port.rs` и проверьте их через `spell.test.mjs`.
5. Дерево рабочей папки и наблюдение за изменениями. Rust Anything проверяет правила
   отбора файлов и событий в `workspace-fs`. Их использует `workspace-scan`, который
   читает каталоги в фоновом потоке libuv и возвращает плоский список с индексами
   родителей. Клиент собирает дерево и сортирует имена через `localeCompare`.
   Подписки `fs.watch`, объединение уведомлений за 125 мс, проверка прав IPC
   и операции записи остаются в Electron. При ошибке обхода клиент перечитывает
   дерево через Node.js. Проверка на Linux и macOS ещё предстоит.
6. Параллельная оболочка Tauri 2 в `src-tauri`. Адаптер `src/tauri.ts` подключает
   существующий React-интерфейс и редактор ProseMirror к командам Rust. Обе оболочки
   используют один обход каталогов и правила отбора файлов из шага 5.

## Запуск Type Club Preview в Windows

Установите зависимости npm в корне монорепозитория. Для сборки нужны Node.js
с поддержкой импорта TypeScript (проверено на Node.js 24) и Rust, для запуска
нужен WebView2. Ниже приведён проверенный вариант для Rust GNU x64 и WinLibs из WinGet.
Команды выполняются в PowerShell из `apps/desktop`.

```powershell
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
$gcc = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\BrechtSanders*\mingw64\bin\gcc.exe" | Select-Object -First 1
$env:Path = "$HOME\.cargo\bin;$($gcc.DirectoryName);$env:Path"
npm run tauri:build
cargo test --locked --manifest-path src-tauri/Cargo.toml
.\src-tauri\target\debug\type-club-tauri.exe
```

`npm run tauri:dev` собирает интерфейс и сразу запускает приложение. После
правок интерфейса повторите команду. Сборка встраивает `dist-tauri` в исполняемый
файл, рядом с которым должна оставаться `WebView2Loader.dll`.

### Установщик Windows

В том же окружении выполните `npm run tauri:installer`. Эта команда собирает
интерфейс и релизное приложение, затем запускает Tauri CLI для упаковки NSIS.
При первом запуске нужен доступ к сети для загрузки инструментов сборки.
Готовый установщик находится в `src-tauri/target/release/bundle/nsis/`.
У приложения отдельный идентификатор `ru.type-club.desktop.preview`.
Установщик предлагает русский и английский интерфейсы и выбор области
установки для текущего пользователя или для всех пользователей компьютера.
Общая установка требует прав администратора. Установщик регистрирует Preview
для `.md` и `.markdown` в меню «Открыть с помощью» в выбранной области,
сохраняя редактор по умолчанию. При повторном запуске файл открывается
в уже работающем окне. При удалении очищаются записи Preview.

### Обновления Preview

При запуске и каждые 30 минут клиент проверяет
`https://type-club.ru/downloads/preview/latest.json`. Пока канал не опубликован,
ручная проверка сообщает о недоступности обновлений. Загрузка и установка
запускаются пользователем. Перед установкой нужно сохранить изменённые вкладки.

Для нового выпуска синхронно увеличьте версию в Cargo.toml и tauri.conf.json,
обновите Cargo.lock и выполните `npm run tauri:installer`, затем
`npm run tauri:sign`. Для подписи нужны локальные файлы
`$HOME/.tauri/type-club-preview.key` и `.key.pub`. Храните резервную копию
закрытого ключа отдельно от репозитория. Клиент проверяет подпись установщика
и номер версии по открытому ключу из tauri.conf.json. Подпись обновления
не заменяет Windows Authenticode.

Скрипт готовит файлы в `src-tauri/target/release/preview/` без публикации.
При выпуске сначала разместите EXE в `/downloads/preview/`, затем latest.json
со встроенной подписью. Канал Electron остаётся отдельным.

Через системные диалоги можно открыть папку или документ Markdown, сохранить
изменения и создать копию. При запуске можно передать пути к документам.
Доступ к выбранным путям и список недавних файлов действуют до выхода.
При обычном сохранении клиент сверяет содержимое с последней прочитанной
версией. Настройки интерфейса хранятся отдельно от Electron.

Tauri наблюдает за рабочей папкой рекурсивно через `notify`. Для отдельно
открытых документов отслеживаются события в родительской папке и передаются
только пути выбранных файлов. Правила из `workspace-fs` отбирают события.
Адаптер объединяет их за 125 мс. При возврате фокуса клиент повторно
синхронизирует дерево и открытые вкладки.

Импорт DOCX, PDF, HTML, HTM, TXT и Markdown создаёт черновик. Для HTML используется
конвертер `document-text`. Экспорт HTML и TXT записывает результат, подготовленный
общим интерфейсом.

Файлы тем `*.typeclub-theme.json` совместимы с Electron. Импорт принимает
одну тему или массив тем. При совпадении имени или идентификатора обновляется
пользовательская тема. Встроенные темы сохраняются.

### Файлы и изображения в Windows

Ссылки HTTP и HTTPS открываются в системном браузере. Команды боковой панели
позволяют выделить документ в Проводнике и скопировать файл для вставки
в другую папку. Тест формата CF_HDROP не изменяет системный буфер обмена.

Перетащите документы Markdown из Проводника в окно, чтобы открыть их во вкладках.
При перетаскивании файла из боковой панели в Проводник оболочка Windows предлагает
копирование. Перенос в корзину доступен для дочерних папок и заметок в открытой
рабочей папке. После подтверждения несохранённые изменения открытых вкладок
остаются в редакторе как черновики.

Редактор читает PNG, JPEG, GIF, WebP и AVIF до 32 МиБ из выбранной папки
или каталога открытого документа и его подкаталогов. Для изображений
проверяются расширение, сигнатура и фактический путь. При сохранении рядом
с заметкой создаётся новый файл с относительной ссылкой. Существующий файл
с таким же именем не перезаписывается.

### Документы Word и PDF

В меню «Файл» выберите импорт. Tauri читает DOCX из архива в памяти. Модуль
`src-tauri/src/exchange/word.rs` разбирает абзацы, заголовки, форматирование,
списки, простые таблицы, ссылки и встроенные PNG, JPEG, GIF и WebP. Формулы
Office Math преобразуются в LaTeX через `document-text`. Для каждой части XML
и для всех изображений вместе действует лимит 32 МиБ. Сложная вёрстка,
вложенность списков, колонтитулы и произвольные стили могут потеряться.

При экспорте DOCX Rust очищает Markdown и формирует план документа. Общий
код `src/utils/docxDocument.ts` оформляет блоки для обычного профиля или ГОСТ.
Библиотека docx создаёт архив, а Rust записывает его через временный файл.
Формулы записываются как текст в математических блоках Word. Структура
сложных формул при повторном экспорте может отличаться от оригинала.

Для PDF нужен текстовый слой. Tauri сохраняет границы страниц пустой строкой
и не добавляет служебные счётчики pdf-parse. Распознавание сканов и ввод
паролей не поддерживаются. Порядок текста в колонках зависит от структуры PDF.

Экспорт PDF в Windows выполняется в скрытом окне WebView2. Отдельная страница
`print.html` получает HTML текущего документа, очищает разметку и загружает
локальные шрифты KaTeX. Поддерживаются A4, Letter, выбор ориентации и номера
страниц. Для печати используйте встроенные или локальные изображения.
Сетевые изображения и скрипты документа не загружаются, диаграммы Mermaid
не преобразуются в графику. PDF записывается лишь после успешной печати.

После сборки доступны две отдельные проверки Windows. Первая печатает PDF
в память и проверяет кириллицу, локальный PNG, номер и размеры страницы.
Вторая отправляет один временный файл `type-club-trash-test.md` в корзину.

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml printing::tests::webview_pdf -- --ignored
cargo test --locked --manifest-path src-tauri/Cargo.toml files::tests::recycle_test_note -- --ignored
```

После сборки Tauri и N-API модуля `docx-plan` выполните из `apps/desktop`
`node rust/document-text/check-tauri-import.mjs`. Скрипт создаёт временные
документы, запускает отдельный тест Cargo с этими файлами и сравнивает
Markdown с результатом Electron без добавленных pdf-parse счётчиков.
Для DOCX также проверяется побайтовое совпадение архива после записи.

### Орфография в Tauri

При сборке `tauri:ui` скрипт `rust/spell-rules/prepare-tauri.mjs` разворачивает
словари Hunspell через nspell и добавляет формы с ё, технические термины и
расширенный английский список. Сборка Cargo упаковывает словоформы в два
индекса FST. После изменения словарей сначала повторите `npm run tauri:ui`.

Rust проверяет пакеты слов в фоновом потоке. Разбор составных слов ограничен
128 символами. Настройки языков и пользовательский словарь хранятся в профиле
Preview. Для подсказок до 64 кодовых единиц UTF-16 запускается Web Worker
с nspell. Он освобождает словари через 30 секунд без запросов. Замер памяти
на открытом документе не учитывает временный расход памяти при запросе подсказок.

Для проверки после сборки выполните команды из `apps/desktop`.

```powershell
node --test rust/spell-rules/spell.test.mjs
node rust/spell-rules/check-tauri-worker.mjs
node --import tsx rust/spell-rules/check-tauri-editor.mjs
```

Первая проверка требует собранного модуля N-API для Electron. Вторая запускает
собранный код подсказок на эталонах Electron. Третья передаёт ответ Rust
плагину ProseMirror и сравнивает диапазоны ошибок без запуска окна.

## Сравнение памяти в Windows

Для релизного замера добавьте `-Release` к обоим запускам ниже.
Сначала соберите Preview через `npm run tauri:installer` и упакуйте готовые
`dist` и `dist-electron` командой
`npx electron-builder --win nsis --x64 --publish never --config.directories.output=src-tauri/target/electron-benchmark --config.win.signAndEditExecutable=false`.
Закройте ранее запущенные экземпляры перед замером.

После сборки обоих клиентов запустите в PowerShell из `apps/desktop`
`./rust/measure-memory.ps1 -Shell Tauri`. Проверьте, что открылся `sample.md`,
закройте окно после замера и повторите с `-Shell Electron`. Каждый запуск
создаёт отдельный профиль и копию одного документа из 100 абзацев
в `src-tauri/target/memory-*`. Скрипт оставляет их для проверки.

Через 15 секунд скрипт собирает пять показаний Windows CIM с интервалом
в секунду. Для каждого показания он суммирует частную выделенную память
и рабочий набор процесса с потомками, включая WebView2. Общие страницы
могут учитываться в сумме рабочих наборов несколько раз. Сравнивайте медианы
с учётом разницы в доступных функциях и конфигурациях сборки.

## Запуск из apps/desktop

Для разработки нужны Node.js с поддержкой TypeScript (проверено на Node 24),
Rust с rustfmt и clippy, Rust Anything 5.3.1 и зависимости npm монорепозитория.
На Windows с MSVC нужны C++ Build Tools. При использовании Windows GNU нужны
WinLibs GCC и каталог с libnode.dll из пакета MSYS2 UCRT64 nodejs.
Для локальной сборки GNU в PowerShell перед проверкой выполните

```powershell
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
$env:LIBNODE_PATH = (Resolve-Path rust/pdf-text/target/ucrt64/bin).Path
```

Команды проверки и запуска

```powershell
rust-anything build rust/pdf-text
rust-anything diff rust/pdf-text
rust-anything gate rust/pdf-text
node --test rust/pdf-text/importer.test.mjs
rust-anything build rust/document-text
rust-anything diff rust/document-text
rust-anything gate rust/document-text
node --test rust/document-text/importer.test.mjs
rust-anything build rust/docx-plan
rust-anything diff rust/docx-plan
rust-anything gate rust/docx-plan
node --test rust/docx-plan/export.test.mjs
rust-anything build rust/spell-rules
rust-anything diff rust/spell-rules
rust-anything gate rust/spell-rules
node --test rust/spell-rules/spell.test.mjs
rust-anything build rust/workspace-fs
rust-anything diff rust/workspace-fs
rust-anything gate rust/workspace-fs
node rust/workspace-scan/build.mjs
node --test rust/workspace-fs/workspace.test.mjs
$env:TYPE_CLUB_RUST_PDF = '1'
$env:TYPE_CLUB_RUST_DOCS = '1'
$env:TYPE_CLUB_RUST_EXPORT = '1'
$env:TYPE_CLUB_RUST_SPELL = '1'
$env:TYPE_CLUB_RUST_FS = '1'
npm run dev
```

Флаги работают независимо. Чтобы отключить эксперимент, удалите соответствующую
переменную окружения и перезапустите клиент. При ошибке загрузки или вызова Rust
используется TypeScript. Это касается и превышения лимита рекурсии OMML в 32 уровня.
Бинарные файлы собираются локально и в установщики не включены.

После изменения правил файловой системы пересоберите `workspace-scan`.
Клиент загружает один файл `workspace_scan.node`, содержащий обход и правила.
Для интеграционного теста нужны права на создание временной ссылки на каталог
(junction на Windows). Команда `node rust/workspace-fs/bench.mjs` сравнивает
оба режима на одном временном дереве из 80 папок и 2 000 файлов.

Для сравнения орфографии запускайте `node rust/spell-rules/bench.mjs` в отдельном
процессе с `TYPE_CLUB_RUST_SPELL` равным `0` и `1`. Скрипт измеряет загрузку
словарей, пиковую память процесса и медиану 30 проверок пакета из 2 000 слов
после пяти прогревочных запусков. Время обмена с окном Electron сюда не входит.

После намеренного изменения эталона обновите запись и проверьте разницу в Git
перед повторным запуском проверок.

```powershell
rust-anything record rust/pdf-text --inputs rust/pdf-text/inputs.jsonl
rust-anything record rust/document-text --inputs rust/document-text/inputs.jsonl
rust-anything record rust/docx-plan --inputs rust/docx-plan/inputs.jsonl
rust-anything record rust/spell-rules --inputs rust/spell-rules/inputs.jsonl
rust-anything record rust/workspace-fs --inputs rust/workspace-fs/inputs.jsonl
```
