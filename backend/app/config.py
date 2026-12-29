from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = ""
    jwt_secret_key: str = ""
    jwt_expire_minutes: int = 10080
    secret_key: str = ""
    debug: bool = False
    publication_updates_enabled: bool = True
    file_sync_enabled: bool = False
    project_sync_enabled: bool = False
    participant_sync_enabled: bool = False
    log_level: str = "INFO"
    api_host: str = "0.0.0.0"
    api_port: int = 8000

    setup_token: str = ""

    # SMTP
    smtp_encryption_key: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True      # implicit TLS (port 465)
    smtp_start_tls: bool = False   # STARTTLS (port 587/2525)

    # Frontend URL for email links
    frontend_url: str = "http://localhost:5173"
    site_url: str = "https://type-club.ru"
    web_index_path: str = "web/index.html"

    # Allowed CORS origins (comma-separated)
    cors_origins: str = "https://type-club.ru,https://www.type-club.ru"

    # Verification token TTL
    verify_email_token_minutes: int = 1440  # 24 hours
    reset_password_token_minutes: int = 60   # 1 hour

    # Moderation
    moderator_email: str = ""

    # Internal: shared secret for collab-server ↔ backend
    service_token: str = ""
    collab_internal_url: str = "http://localhost:8001"

    # Uploads
    backup_dir: str = ""
    uploads_dir: str = "uploads"
    max_avatar_size: int = 2 * 1024 * 1024  # 2 MB


settings = Settings()
