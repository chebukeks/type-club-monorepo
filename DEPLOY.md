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

### Деплой фронтенда

```bash
# Скопировать собранные файлы в директорию nginx
sudo cp -r apps/web/dist/* /usr/share/nginx/type-club/
sudo nginx -s reload
```

### Бэкенд

```bash
cd /path/to/type-club-monorepo
docker compose up -d --build
```

Для первого запуска — скопировать `.env.example` в `.env` и заполнить реальными значениями.

## Десктоп-версия (релизы)

### Сборка релизов

```bash
cd /path/to/type-club-monorepo/apps/desktop
npm run build          # tsc + vite + electron-builder --linux --win
```

Артефакты: `apps/desktop/release/<version>/`

### Публикация на сайт

```bash
cd /path/to/type-club-monorepo/apps/desktop
TYPECLUB_PATCH_NOTES_DIR=/path/to/patch-notes \
  TYPECLUB_DOWNLOADS_DIR=/usr/share/nginx/downloads ./deploy-release.sh
```

При повышении версии подготовьте два файла в каталоге патчноута этого релиза. В `en.txt` запишите английский текст, в `ru.txt` — русский. Используйте UTF-8 и пишите по одному пункту на строку без маркеров. В каждом файле должен быть хотя бы один пункт и не больше восьми пунктов по 250 символов. Пустые строки пропускаются. Скрипт проверит оба файла до сборки.

В `latest.json` поле `releaseNotesByLocale` содержит оба перевода. Окно обновления выбирает перевод по языку интерфейса. Поле `releaseNotes` содержит английский текст для прежних версий приложения.

### Docker-сборка (кроссплатформенная)

```bash
cd /path/to/type-club-monorepo/apps/desktop
docker compose up --build
# Артефакты в ./release/
```

## Переключение со старых репозиториев

### Было → Стало

| Компонент | Старый путь | Новый путь (монорепа) |
|-----------|-------------|----------------------|
| Веб-фронтенд | `type-club-web/frontend/dist/` | `type-club-monorepo/apps/web/dist/` |
| Бэкенд | `type-club-web/backend/` | `type-club-monorepo/backend/` |
| Десктоп | `type-club/` | `type-club-monorepo/apps/desktop/` |
| Nginx config | `type-club-web/nginx/` | `type-club-monorepo/nginx/` |
| Docker Compose | `type-club-web/docker-compose.yml` | `type-club-monorepo/docker-compose.yml` |
