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
3. Экспорт DOCX. Отделить преобразование структуры документа от записи архива.
   Сравнивать содержимое XML и медиа, учитывая изменяемые метаданные ZIP.
4. Словари и проверка орфографии. Сравнить результаты и порядок подсказок для русского
   и английского языков, измерить время запуска и расход памяти.
5. Файловые операции и наблюдение за рабочей папкой. Проверить права доступа,
   переименования и повторы событий на Windows, Linux и macOS.
6. После проверки упаковки нативных модулей оценить замену оболочки Electron на Tauri.
   Отдельно проверить IPC, открытие файлов, обновления, окна и работу редактора.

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
$env:TYPE_CLUB_RUST_PDF = '1'
$env:TYPE_CLUB_RUST_DOCS = '1'
npm run dev
```

Флаги работают независимо. Чтобы отключить эксперимент, удалите соответствующую
переменную окружения и перезапустите клиент. При ошибке загрузки или вызова Rust
используется TypeScript. Это касается и превышения лимита рекурсии OMML в 32 уровня.
Бинарные файлы собираются локально и в установщики не включены.

После намеренного изменения эталона обновите запись и проверьте разницу в Git
перед повторным запуском проверок.

```powershell
rust-anything record rust/pdf-text --inputs rust/pdf-text/inputs.jsonl
rust-anything record rust/document-text --inputs rust/document-text/inputs.jsonl
```
