# Развёртывание (Deployment)

## Веб-версия (type-club.ru)

### Сборка

```bash
cd /path/to/type-club-monorepo
npm run build:web          # → apps/web/dist/
```

Чтобы указать репозиторий своего форка в разделе «Исходный код» на странице `/download`, добавьте в `apps/web/.env.local` полный URL репозитория и выполните `npm run build:web`:

```dotenv
VITE_SOURCE_REPOSITORY_URL=https://git.example.com/team/type-club-monorepo
```

Если переменная не задана или URL некорректен, страница использует ссылку на основной репозиторий Type Club на GitHub.

### Деплой на сервере

```bash
cd /path/to/type-club-monorepo
git pull --ff-only origin main
npm ci
npm run build:web
docker compose up -d --build
docker restart edge-nginx
docker exec edge-nginx nginx -t
curl -fsS https://type-club.ru/api/health
curl -fsS -o /dev/null https://type-club.ru/download
```

`edge-nginx` монтирует `apps/web/dist` и каталог загрузок. После изменения `nginx/type-club.conf` нужен перезапуск контейнера, чтобы перечитать смонтированный файл. Проверьте логи `type-club-backend` и `type-club-collab` после запуска. Для первого запуска скопируйте `.env.example` в `.env` и заполните реальными значениями.

## Десктоп-версия (релизы)

### Подготовка коммита релиза

1. Обновите версии в `apps/desktop/package.json`, `apps/web/package.json`, `packages/editor/package.json` и соответствующих записях `package-lock.json`.
2. Утвердите RU и EN патчноуты. Сохраните их в `apps/desktop/release-notes/X.Y.Z/ru.txt` и `en.txt`, где `X.Y.Z` — версия desktop. Используйте UTF-8 и по одному пункту на строку. Допустимо от 1 до 8 пунктов длиной до 250 символов каждый.
3. Выполните `python3 apps/desktop/release_tools.py check vX.Y.Z`, закоммитьте версии и патчноуты и отправьте коммит в `main`.

### Сборка, GitHub Release и публикация на сайте

Начиная с 0.9.27 установщик Windows x64 содержит клиент Rust с WebView2.
Портативный ZIP для Windows, Linux и macOS остаются на Electron. Сайт и старые
клиенты получают прежний `/downloads/latest.json`. Установленный Rust-клиент
читает `/downloads/rust/latest.json`. Оба манифеста указывают на один EXE.

Для выпуска нужен секрет репозитория `TAURI_SIGNING_PRIVATE_KEY` с содержимым
файла закрытого ключа Tauri без пароля. Открытый ключ должен совпадать с
`plugins.updater.pubkey` в `apps/desktop/src-tauri/tauri.conf.json`.
Этот ключ используется и в Preview. Подпись Tauri проверяется при обновлении
и не заменяет Authenticode. Не меняйте ключ без плана перехода установленных
клиентов. Ограничьте право создавать теги релизов и менять workflow.

Перед первым выпуском примените конфигурацию nginx из этого коммита.
Пользователю сервера, который запускает синхронизацию, нужны Python 3.11+,
Node.js 22+ для проверки подписей и права на запись в каталог загрузок.
На сервере закрытый ключ не нужен.

Для Apple Silicon используется кросс-сборка на macOS Intel. После сборки
интерфейса workflow устанавливает зависимости ARM64 и проверяет архитектуру
исполняемого файла, Electron Framework и нативных модулей через `lipo`.
Для возврата на нативный runner задайте переменную репозитория
`MACOS_ARM64_RUNNER=macos-15`.

После успешного веб-деплоя из коммита релиза на сервере выполните из корня репозитория:

```bash
export TYPECLUB_DOWNLOADS_DIR="$HOME/typeclub-downloads"
bash apps/desktop/deploy-release.sh start vX.Y.Z
```

Скрипт отправляет тег того же коммита, ждёт GitHub Release до часа и переносит готовые файлы на сайт. Workflow `Build Type Club Desktop` собирает Windows x64 (EXE и ZIP), Linux x64 и ARM64 (AppImage, DEB и RPM), macOS Intel и Apple Silicon (DMG и ZIP). После проверки всех 12 пакетов workflow подписывает EXE и публикует GitHub Release с файлом `.exe.sig`, `latest.json` и двуязычными патчноутами. Ручной запуск с `verify_release=true` использует временную пару ключей и тестовый каталог без публикации. Только отправка тега запускает подписание ключом релиза.

Сервер скачивает файлы по тегу, сверяет размеры и SHA-256, проверяет подпись EXE и подписанный номер версии. Обе ленты обновляются только после проверки всех пакетов. Сначала переключается Rust, затем общий манифест. Если процесс остановился между двумя переименованиями, повторите синхронизацию того же релиза.

```bash
bash apps/desktop/deploy-release.sh sync vX.Y.Z
```

Скрипт проверяет версию в публичном `/downloads/latest.json` и сравнивает публичный манифест Rust с локальным. Старые файлы сохраняются. Для старых клиентов манифест содержит Windows EXE и ZIP в прежних полях, x64 AppImage в `linux.appimage` и английские патчноуты в `releaseNotes`. Для двух архитектур macOS используйте ссылки на странице загрузок при переходе со старых клиентов.

Для подписи и нотарификации macOS добавьте в GitHub Actions Secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` и `APPLE_TEAM_ID`. Без этих настроек workflow собирает пакеты macOS без Developer ID и нотарификации. Установки Linux из DEB и RPM открывают страницу загрузок для обновления пакета.

## Переключение со старых репозиториев

### Было → Стало

| Компонент | Старый путь | Новый путь (монорепа) |
|-----------|-------------|----------------------|
| Веб-фронтенд | `type-club-web/frontend/dist/` | `type-club-monorepo/apps/web/dist/` |
| Бэкенд | `type-club-web/backend/` | `type-club-monorepo/backend/` |
| Десктоп | `type-club/` | `type-club-monorepo/apps/desktop/` |
| Nginx config | `type-club-web/nginx/` | `type-club-monorepo/nginx/` |
| Docker Compose | `type-club-web/docker-compose.yml` | `type-club-monorepo/docker-compose.yml` |
