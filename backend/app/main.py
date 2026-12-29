import logging
import os
from secrets import token_urlsafe

import uvicorn
from fastapi import Depends, FastAPI
from app.instance import InstanceUploads, existing_installation, initialize_instance
from app.routers import instance, mail_settings, backups, reviews, identity
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from sqlalchemy import text
from app.config import settings
from app.models import Base
from app.publication import migrate_publications
from app.database import engine
from app.rate_limit import limiter
from app.routers.trash import purge_expired
from app.routers import trash
from app.routers import file_sync
from app.routers import projects, auth, articles, users, comments, stats, og, og_image, sitemap, notifications, images, api_keys

logging.basicConfig(level=settings.log_level.upper())
logger = logging.getLogger(__name__)

app = FastAPI(
    dependencies=[Depends(instance.service_access)],
    title="Type Club API",
    version="0.1.0",
    docs_url="/api/docs" if settings.debug else None,
    redoc_url="/api/redoc" if settings.debug else None,
    openapi_url="/api/openapi.json" if settings.debug else None,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)

_origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
for dev_origin in [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5175",
    "http://127.0.0.1:3000",
]:
    if dev_origin not in _origins:
        _origins.append(dev_origin)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:[0-9]+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count"],
)

app.include_router(instance.router)
app.include_router(reviews.router)
app.include_router(identity.router)
app.include_router(mail_settings.router)
app.include_router(backups.router)
content_policy = [Depends(instance.content_access)]
metadata_policy = [Depends(instance.public_metadata)]
app.include_router(trash.router)
app.include_router(file_sync.router)
app.include_router(auth.router)
app.include_router(projects.router, dependencies=content_policy)
app.include_router(articles.router, dependencies=content_policy)
app.include_router(users.router, dependencies=content_policy)
app.include_router(comments.router, dependencies=content_policy)
app.include_router(stats.router, dependencies=content_policy)
app.include_router(og.router, dependencies=metadata_policy)
app.include_router(og_image.router, dependencies=metadata_policy)
app.include_router(sitemap.router)
app.include_router(notifications.router, dependencies=content_policy)
app.include_router(images.router, dependencies=content_policy)
app.include_router(api_keys.router)

uploads_dir = settings.uploads_dir
os.makedirs(uploads_dir, exist_ok=True)
app.mount("/uploads", InstanceUploads(directory=uploads_dir), name="uploads")

downloads_dir = getattr(settings, 'downloads_dir', os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'downloads'))
os.makedirs(downloads_dir, exist_ok=True)
app.mount("/downloads", StaticFiles(directory=downloads_dir), name="downloads")


from app.tasks.cleanup_images import cleanup_orphaned_images
from app.tasks.collaboration_mail import run_collaboration_mail
from app.database import async_session
import asyncio

async def run_periodic_cleanup():
    while True:
        try:
            # Run cleanup
            async with async_session() as session:
                await cleanup_orphaned_images(session)
                await purge_expired(session)
                await file_sync.purge_transfers(session)
        except Exception as e:
            logger.error(f"Error during image cleanup: {e}")
        # Sleep for 1 hour
        await asyncio.sleep(3600)

@app.on_event("startup")
async def startup():
    # SECURITY: Ensure production-safe secrets when not in debug mode
    if not settings.debug:
        if len(settings.jwt_secret_key) < 32 or "not-for-production" in settings.jwt_secret_key:
            raise RuntimeError("JWT_SECRET_KEY is not production-safe. Generate with: openssl rand -hex 32")
        if len(settings.service_token) < 32 or settings.service_token == "dev-token":
            raise RuntimeError("SERVICE_TOKEN is not production-safe. Generate with: openssl rand -hex 32")

    async with engine.begin() as conn:
        await conn.execute(text("SELECT pg_advisory_xact_lock(748935172)"))
        existing = await existing_installation(conn)
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS locally_approved BOOLEAN NOT NULL DEFAULT FALSE"))
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS suspended BOOLEAN NOT NULL DEFAULT FALSE"))
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS trusted_author BOOLEAN NOT NULL DEFAULT FALSE"))
        await conn.execute(text("""ALTER TABLE typeclub_instance
            ADD COLUMN IF NOT EXISTS exports_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            ADD COLUMN IF NOT EXISTS maintenance BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS announcement VARCHAR(500) NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS trash_days INTEGER NOT NULL DEFAULT 30,
            ADD COLUMN IF NOT EXISTS backup_schedule VARCHAR(10) NOT NULL DEFAULT 'off',
            ADD COLUMN IF NOT EXISTS session_minutes INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS image_mb INTEGER NOT NULL DEFAULT 10,
            ADD COLUMN IF NOT EXISTS article_mb INTEGER NOT NULL DEFAULT 500,
            ADD COLUMN IF NOT EXISTS user_mb INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS storage_mode VARCHAR(16) NOT NULL DEFAULT 'auto',
            ADD COLUMN IF NOT EXISTS storage_warning INTEGER NOT NULL DEFAULT 15,
            ADD COLUMN IF NOT EXISTS storage_critical INTEGER NOT NULL DEFAULT 5,
            ADD COLUMN IF NOT EXISTS server_mb INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS allowed_domains JSON NOT NULL DEFAULT '[]',
            ADD COLUMN IF NOT EXISTS publication_policy VARCHAR(16) NOT NULL DEFAULT 'all',
            ADD COLUMN IF NOT EXISTS guest_editing BOOLEAN NOT NULL DEFAULT TRUE,
            ADD COLUMN IF NOT EXISTS view_tracking BOOLEAN NOT NULL DEFAULT TRUE,
            ADD COLUMN IF NOT EXISTS search_indexing BOOLEAN,
            ADD COLUMN IF NOT EXISTS scoped_uploads BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS comments_open BOOLEAN NOT NULL DEFAULT TRUE,
            ADD COLUMN IF NOT EXISTS api_keys_enabled BOOLEAN,
            ADD COLUMN IF NOT EXISTS remote_images BOOLEAN"""))
        await conn.execute(text("UPDATE typeclub_instance SET api_keys_enabled = NOT private WHERE api_keys_enabled IS NULL"))
        await conn.execute(text("ALTER TABLE typeclub_instance ALTER COLUMN api_keys_enabled SET NOT NULL"))
        await conn.execute(text("UPDATE typeclub_instance SET remote_images = NOT private WHERE remote_images IS NULL"))
        await conn.execute(text("ALTER TABLE typeclub_instance ALTER COLUMN remote_images SET NOT NULL"))
        await conn.execute(text("""UPDATE typeclub_instance SET search_indexing = NOT private AND NOT scoped_uploads
                                   WHERE search_indexing IS NULL"""))
        await conn.execute(text("ALTER TABLE typeclub_instance ALTER COLUMN search_indexing SET NOT NULL"))
        await initialize_instance(conn, existing)
        await conn.execute(text("ALTER TABLE comments ADD COLUMN IF NOT EXISTS reply_to_id INTEGER REFERENCES comments(id) ON DELETE SET NULL"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_comments_reply_to_id ON comments(reply_to_id)"))
        await conn.execute(text("ALTER TABLE typeclub_projects ADD COLUMN IF NOT EXISTS board_columns JSON NOT NULL DEFAULT '[]'"))
        await conn.execute(text("ALTER TABLE typeclub_project_articles ADD COLUMN IF NOT EXISTS board_archived BOOLEAN NOT NULL DEFAULT FALSE"))
        await conn.execute(text("ALTER TABLE typeclub_project_articles ADD COLUMN IF NOT EXISTS board_stage VARCHAR(16) NOT NULL DEFAULT 'idea'"))
        await conn.execute(text("ALTER TABLE typeclub_project_articles ADD COLUMN IF NOT EXISTS document_name VARCHAR(255)"))
        await conn.execute(text("ALTER TABLE typeclub_projects ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ"))
        await conn.execute(text("ALTER TABLE typeclub_projects ADD COLUMN IF NOT EXISTS include_links BOOLEAN NOT NULL DEFAULT FALSE"))
        await conn.execute(text("ALTER TABLE typeclub_projects ADD COLUMN IF NOT EXISTS reader_token VARCHAR(32)"))
        await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_typeclub_projects_reader_token ON typeclub_projects(reader_token)"))
        legacy = await conn.scalars(text("SELECT id FROM typeclub_projects WHERE listed AND deleted_at IS NULL AND reader_token IS NULL"))
        links = [{"pid": pid, "token": token_urlsafe(24)} for pid in legacy]
        if links:
            await conn.execute(text("UPDATE typeclub_projects SET reader_token = :token WHERE id = :pid"), links)
        await conn.execute(text("ALTER TABLE typeclub_projects ADD COLUMN IF NOT EXISTS folders JSON NOT NULL DEFAULT '[]'"))
        await conn.execute(text("ALTER TABLE typeclub_project_members ADD COLUMN IF NOT EXISTS permissions JSON NOT NULL DEFAULT '[]'"))
        await conn.execute(text("ALTER TABLE typeclub_project_members ADD COLUMN IF NOT EXISTS invited_by VARCHAR(255)"))
        await conn.execute(text("ALTER TABLE typeclub_project_members ADD COLUMN IF NOT EXISTS email_due_at TIMESTAMPTZ"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_typeclub_project_members_email_due_at ON typeclub_project_members(email_due_at)"))
        await conn.execute(text("ALTER TABLE typeclub_project_messages ADD COLUMN IF NOT EXISTS reply_to_id INTEGER REFERENCES typeclub_project_messages(id) ON DELETE SET NULL"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_typeclub_project_messages_reply_to_id ON typeclub_project_messages(reply_to_id)"))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ"))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ"))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS delete_everywhere BOOLEAN NOT NULL DEFAULT FALSE"))
        await migrate_publications(conn)
        await conn.execute(text("UPDATE typeclub_articles SET published_at = updated_at WHERE access_state = 'public' AND published_at IS NULL"))
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(500);"))
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS bio TEXT;"))
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS legacy_sessions_revoked_at TIMESTAMPTZ;"))
        await conn.execute(text("ALTER TABLE typeclub_qr_sessions ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45), ADD COLUMN IF NOT EXISTS operating_system VARCHAR(20), ADD COLUMN IF NOT EXISTS client_type VARCHAR(10);"))
        await conn.execute(text("ALTER TABLE typeclub_users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();"))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS share_token VARCHAR(64);"))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS share_role VARCHAR(20);"))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS share_authenticated_only BOOLEAN NOT NULL DEFAULT TRUE;"))
        await conn.execute(text("ALTER TABLE collaboration_members ADD COLUMN IF NOT EXISTS accepted BOOLEAN NOT NULL DEFAULT TRUE;"))
        await conn.execute(text("ALTER TABLE typeclub_notifications ADD COLUMN IF NOT EXISTS collab_session_id VARCHAR(36);"))
        await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_typeclub_notifications_collab_session_id ON typeclub_notifications (collab_session_id);"))
        await conn.execute(text("ALTER TABLE typeclub_notifications ADD COLUMN IF NOT EXISTS email_due_at TIMESTAMPTZ;"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_typeclub_notifications_email_due_at ON typeclub_notifications (email_due_at);"))
        await conn.execute(text("""ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS download_roles JSON NOT NULL DEFAULT '["co_author", "editor"]';"""))
        await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS checkbox_mode VARCHAR(16) NOT NULL DEFAULT 'disabled';"))
        await conn.execute(text("ALTER TABLE article_views ADD COLUMN IF NOT EXISTS viewer_hash VARCHAR(64);"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_article_views_viewer_hash ON article_views (viewer_hash);"))
    logger.info("Database tables and schema migrations completed")
    asyncio.create_task(run_periodic_cleanup())
    asyncio.create_task(run_collaboration_mail())

@app.get("/api/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    uvicorn.run("app.main:app", host=settings.api_host, port=settings.api_port, reload=settings.debug)
