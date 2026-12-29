"""Public copy shared by the HTML and PNG renderers. Never interpolate private URLs."""

from dataclasses import dataclass

from fastapi import HTTPException


@dataclass(frozen=True)
class Preview:
    path: str
    ru: tuple[str, str]
    en: tuple[str, str]
    indexable: bool = False


PAGES = {
    "home": Preview("/",
        ("Type Club — редактор Markdown", "Пишите в Markdown, работайте вместе и публикуйте статьи."),
        ("Type Club — Markdown editor", "Write in Markdown, collaborate and publish articles."), True),
    "landing": Preview("/landing",
        ("Type Club — от черновика до публикации",
         "Пишите статьи в Markdown, обсуждайте правки с соавторами и решайте, когда читатели увидят новую версию. Попробуйте редактор без регистрации."),
        ("Type Club — from draft to publication",
         "Write articles in Markdown, review edits with co-authors and choose when readers see the next version. Try the editor without signing up."), True),
    "workspace": Preview("/home",
        ("Рабочее пространство", "Начните новый текст или откройте статьи сообщества."),
        ("Workspace", "Start a new document or explore community articles.")),
    "articles": Preview("/articles",
        ("Публичные статьи", "Читайте новые публикации авторов Type Club."),
        ("Public articles", "Read the latest stories by Type Club authors."), True),
    "download": Preview("/download",
        ("Скачать Type Club", "Редактор Markdown для Windows, macOS и Linux."),
        ("Download Type Club", "A Markdown editor for Windows, macOS and Linux."), True),
    "editor": Preview("/editor",
        ("Редактор статей", "Пишите и редактируйте статьи в Markdown вместе с соавторами."),
        ("Article editor", "Write and edit Markdown articles with co-authors.")),
    "guest": Preview("/editor",
        ("Гостевой доступ", "Откройте статью для совместной работы по приглашению."),
        ("Guest access", "Open an article to collaborate as an invited guest.")),
    "invite": Preview("/editor",
        ("Приглашение к статье", "Присоединяйтесь к работе над статьёй в Type Club."),
        ("Article invitation", "Join the team working on an article in Type Club.")),
    "my-articles": Preview("/my-articles",
        ("Мои статьи", "Продолжайте работу над черновиками и управляйте публикациями."),
        ("My articles", "Continue your drafts and manage published articles.")),
    "projects": Preview("/projects",
        ("Мои проекты", "Соберите статьи и материалы команды в одном месте."),
        ("My projects", "Keep your team’s articles and materials together.")),
    "project": Preview("/projects",
        ("Проект", "Откройте материалы проекта и работайте над ними вместе."),
        ("Project", "Open project materials and work on them together.")),
    "project-invite": Preview("/projects",
        ("Приглашение в проект", "Присоединяйтесь к команде проекта в Type Club."),
        ("Project invitation", "Join a project team in Type Club.")),
    "login": Preview("/login",
        ("Вход в Type Club", "Войдите, чтобы вернуться к своим статьям и проектам."),
        ("Sign in to Type Club", "Sign in to return to your articles and projects.")),
    "register": Preview("/register",
        ("Регистрация", "Создайте аккаунт, чтобы писать и публиковать статьи."),
        ("Create an account", "Join Type Club to write and publish articles.")),
    "qr-login": Preview("/qr-login",
        ("Вход по QR-коду", "Подтвердите вход в Type Club на другом устройстве."),
        ("QR code sign-in", "Confirm sign-in to Type Club on another device.")),
    "verify-email": Preview("/verify-email",
        ("Подтверждение почты", "Подтвердите адрес электронной почты для аккаунта Type Club."),
        ("Verify your email", "Confirm the email address for your Type Club account.")),
    "forgot-password": Preview("/forgot-password",
        ("Восстановление доступа", "Запросите письмо со ссылкой для смены пароля."),
        ("Recover your account", "Request a password reset link by email.")),
    "reset-password": Preview("/reset-password",
        ("Новый пароль", "Задайте новый пароль для входа в Type Club."),
        ("Reset your password", "Choose a new password for your Type Club account.")),
    "settings": Preview("/settings",
        ("Настройки", "Управляйте профилем и настройками аккаунта Type Club."),
        ("Settings", "Manage your Type Club profile and account preferences.")),
    "instance": Preview("/settings/instance/manage",
        ("Управление сервером", "Настройте доступ и правила работы сервера Type Club."),
        ("Server administration", "Manage access and policies for your Type Club server.")),
}


def publication_count(count: int, language: str) -> str:
    if language == "en":
        return f"{count} publication" if count == 1 else f"{count} publications"
    if 11 <= count % 100 <= 14:
        noun = "публикаций"
    elif count % 10 == 1:
        noun = "публикация"
    elif 2 <= count % 10 <= 4:
        noun = "публикации"
    else:
        noun = "публикаций"
    return f"{count} {noun}"


def preview_for(key: str) -> Preview:
    if key not in PAGES:
        raise HTTPException(404, "Unknown preview")
    return PAGES[key]
