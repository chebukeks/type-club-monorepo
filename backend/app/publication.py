"""Reader snapshots, updated manually or on an author save."""
from datetime import datetime, timezone

from sqlalchemy import func, text, update
import httpx
from fastapi import HTTPException

from app.models import Article
from app.config import settings
from app import request_policy
from app.reader import reader_markdown


async def migrate_publications(conn):
    await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS published_title VARCHAR(500)"))
    await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS published_content TEXT"))
    await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS publication_updated_at TIMESTAMPTZ"))
    await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS shared_tasks JSON"))
    await conn.execute(backfill_publications())
    # Existing drafts may contain work deliberately withheld from readers.
    await conn.execute(text("ALTER TABLE typeclub_articles ADD COLUMN IF NOT EXISTS auto_update BOOLEAN"))
    await conn.execute(text("""
        UPDATE typeclub_articles SET auto_update = (
            published_content IS NULL OR (
                access_state IN ('public', 'link')
                AND published_content IS NOT DISTINCT FROM content
                AND published_title IS NOT DISTINCT FROM title
            )
        ) WHERE auto_update IS NULL
    """))
    await conn.execute(text("ALTER TABLE typeclub_articles ALTER COLUMN auto_update SET DEFAULT TRUE"))
    await conn.execute(text("ALTER TABLE typeclub_articles ALTER COLUMN auto_update SET NOT NULL"))


def backfill_publications():
    # Also used in tests on SQLite. Preserve the timestamp despite onupdate.
    return update(Article).where(
        Article.access_state.in_(("link", "public")),
        Article.published_content.is_(None),
    ).values(
        published_title=Article.title,
        published_content=Article.content,
        publication_updated_at=Article.updated_at,
        updated_at=Article.updated_at,
    )


def capture(article: Article, title: str, content: str) -> None:
    article.published_title = title
    article.published_content = reader_markdown(content)
    article.publication_updated_at = datetime.now(timezone.utc)


def reader_title_sql():
    return func.coalesce(Article.published_title, Article.title)


def reader_title(article: Article) -> str:
    return article.published_title if article.published_title is not None else article.title


def reader_content(article: Article) -> str:
    # Existing rows may contain editor annotations from before migration.
    source = article.published_content
    return reader_markdown(source if source is not None else article.content)


def publication_status(article: Article) -> str:
    if article.access_state == "blocked":
        return "blocked"
    if article.access_state == "private":
        return "withdrawn" if article.published_content is not None else "draft"
    if reader_title(article) != article.title or reader_content(article) != reader_markdown(article.content):
        return "changed"
    return "published"


async def task_ids(content: str) -> set[str]:
    # Use the same Markdown parser and task identities as the reader.
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            response = await client.post(
                settings.collab_internal_url.rstrip("/") + "/internal/publication-tasks",
                headers={"Authorization": f"Bearer {settings.service_token}"},
                content=content.encode(),
            )
            response.raise_for_status()
            return set(response.json())
    except (httpx.HTTPError, ValueError, TypeError):
        raise HTTPException(503, "Could not check the published tasks") from None


async def retained_tasks(article: Article, next_content: str) -> dict[str, bool]:
    previous = reader_content(article)
    if not article.shared_tasks or previous == next_content:
        return article.shared_tasks or {}
    old = await task_ids(previous)
    new = await task_ids(next_content)
    # Repeated labels have only occurrence indexes. After edits we cannot
    # safely infer which occurrence survived.
    return {
        key: checked for key, checked in article.shared_tasks.items()
        if key in old and key in new and key.endswith(":0")
        and key[:-1] + "1" not in old and key[:-1] + "1" not in new
    }


async def update_readers(article: Article, saved_by: int | None, *, title=False, content=False) -> None:
    if (request_policy.review_required.get() or not settings.publication_updates_enabled or not article.auto_update
            or article.access_state not in ("link", "public") or saved_by != article.author_id
            or article.published_content is None or not (title or content)):
        return
    # Title autosaves must not publish a pending document (or vice versa).
    next_title = article.title if title else reader_title(article)
    next_content = reader_markdown(article.content) if content else reader_content(article)
    if next_title == reader_title(article) and next_content == reader_content(article):
        return
    if content:
        article.shared_tasks = await retained_tasks(article, next_content)
    capture(article, next_title, next_content)
