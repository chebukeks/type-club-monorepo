"""Render public pages for web crawlers and link previews."""

import asyncio
import re
from html import escape
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from markdown_it import MarkdownIt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.models import Article, User
from app.site_previews import preview_for, publication_count
from app.publication import reader_content, reader_title, reader_title_sql

router = APIRouter(prefix="/api/og", tags=["og"])

SITE_NAME = "Type Club"
SPA_TITLE = "<title>Type Club</title>"


async def _load_spa_index() -> str:
    try:
        index = await asyncio.to_thread(Path(settings.web_index_path).read_text, encoding="utf-8")
    except (OSError, UnicodeError):
        raise HTTPException(503, "Web application build is unavailable") from None
    if SPA_TITLE not in index:
        raise HTTPException(503, "Web application title is missing")
    return index


def _indexing_allowed(request: Request) -> bool:
    # Standalone renderers have no installation middleware.
    return getattr(request.state, "search_indexing", True)


def _base_url(request: Request) -> str:
    """Canonical base URL (https://type-club.ru or http://localhost:5173)."""
    if settings.frontend_url:
        return settings.frontend_url.rstrip("/")
    return str(request.base_url).rstrip("/")


def _preview_language(request: Request) -> tuple[str, str]:
    """Return display language and the explicit, shareable query string."""
    lang = request.query_params.get("lang")
    if lang in ("ru", "en"):
        return lang, f"?lang={lang}"
    english = request.headers.get("accept-language", "").lower().startswith("en")
    return ("en" if english else "ru"), ""


def _strip_markdown(text: str, language: str = "ru") -> str:
    """Convert Markdown to plain text for the crawler HTML."""
    formula = "[formula]" if language == "en" else "[формула]"
    # Strip formatting but retain the text of links, images, and code.
    text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", text)       # ![alt](url)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)   # [text](url)
    text = re.sub(r"^```[^\n]*$", "", text, flags=re.MULTILINE)              # code blocks
    text = re.sub(r"`([^`]*)`", r"\1", text)                # inline code
    text = re.sub(r"#{1,6}\s+", "", text)                   # headings
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)          # bold
    text = re.sub(r"\*([^*]+)\*", r"\1", text)              # italic
    text = re.sub(r"~~([^~]+)~~", r"\1", text)              # strikethrough
    text = re.sub(r"==([^=]+)==", r"\1", text)              # highlight
    text = re.sub(r"\|\|([^|]+)\|\|", r"\1", text)          # spoiler
    text = re.sub(r"^\s*[-*+]\s+", "", text, flags=re.M)   # list markers
    text = re.sub(r"^\s*>\s?", "", text, flags=re.M)        # blockquote
    text = re.sub(r"\$\$[\s\S]*?\$\$", formula, text)   # display math
    text = re.sub(r"\$[^$]+\$", formula, text)          # inline math
    return text.strip()


def _render_og_html(
    *,
    title: str,
    description: str,
    url: str,
    image_url: str,
    og_type: str = "article",
    author: str | None = None,
    body_html: str = "",
    indexable: bool = True,
    spa_index: str | None = None,
    language: str = "ru",
) -> str:
    t = escape(title)
    d = escape(description)
    url = escape(url)
    image_url = escape(image_url)
    robots = "index,follow" if indexable else "noindex,follow"
    page_title = t if og_type == "website" and SITE_NAME in t else f"{t} | {SITE_NAME}"
    head = f"""<title>{page_title}</title>
<meta name="description" content="{d}">
<meta name="robots" content="{robots}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="{og_type}">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta property="og:image" content="{image_url}">
<meta property="og:image:alt" content="{t}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="{url}">
<meta property="og:site_name" content="{SITE_NAME}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{d}">
<meta name="twitter:image" content="{image_url}">
<meta name="twitter:image:alt" content="{t}">
{f'<meta property="article:author" content="{escape(author)}">' if author else ''}"""
    if spa_index is not None:
        # React replaces this initial reader view on mount. Clients without JS
        # can read the same publication without a special User-Agent.
        if body_html:
            spa_index = spa_index.replace('<div id="root"></div>', f'<div id="root">{body_html}</div>', 1)
        return spa_index.replace(SPA_TITLE, head, 1)

    return f"""<!DOCTYPE html>
<html lang="{language}">
<head>
<meta charset="utf-8">
{head}
</head>
<body>
<main>{body_html}</main>
</body>
</html>"""


def _article_items(rows) -> str:
    return "".join(
        f'<li><a href="/{quote(nickname, safe="")}/{quote(slug, safe="")}">{escape(title)}</a></li>'
        for title, slug, nickname in rows
    )


@router.head("/site/page/{key}", include_in_schema=False)
@router.get("/site/page/{key}", response_class=HTMLResponse)
async def og_site(
    key: str,
    request: Request,
    spa: bool = False,
    page: int = Query(1, ge=1, le=100_000),
    session: AsyncSession = Depends(get_session),
):
    preview = preview_for(key)
    base = _base_url(request)
    language, lang_query = _preview_language(request)
    english = language == "en"
    title, description = preview.en if english else preview.ru
    image_url = f"{base}/api/og-image/site/page/{key}?lang={language}"
    if key == "landing":
        image_url += "&v=2"
    suffix = _listing_query(page, lang_query) if key == "articles" else lang_query
    body = ""
    if not spa:
        body = f"<h1>{escape(title)}</h1><p>{escape(description)}</p>"
        if key == "articles":
            listing = await _article_listing(session, page, english, lang_query)
            if listing is None:
                return _fallback_html(request)
            body += listing
        elif preview.indexable:
            articles, download = ("Articles", "Download") if english else ("Статьи", "Скачать редактор")
            body += f'<nav><a href="/articles">{articles}</a> · <a href="/download">{download}</a></nav>'

    return HTMLResponse(_render_og_html(
        title=title, description=description, url=f"{base}{preview.path}{suffix}",
        image_url=image_url,
        og_type="website", body_html=body, indexable=preview.indexable and _indexing_allowed(request), language=language,
        spa_index=await _load_spa_index() if spa else None,
    ), headers={"Vary": "User-Agent, Accept-Language", "Cache-Control": "no-store"})


def _listing_query(page: int, lang_query: str) -> str:
    if page <= 1:
        return lang_query
    return f"?page={page}" + lang_query.replace("?", "&")


async def _article_listing(session: AsyncSession, page: int, english: bool, lang_query: str) -> str | None:
    page_size = 20
    rows = (await session.execute(
        select(reader_title_sql(), Article.slug, User.nickname)
        .join(User, Article.author_id == User.id)
        .where(Article.access_state == "public")
        .order_by(Article.updated_at.desc(), Article.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size + 1)
    )).all()
    if page > 1 and not rows:
        return None
    links = _article_items(rows[:page_size])
    label = "Next page" if english else "Следующая страница"
    query = escape(_listing_query(page + 1, lang_query))
    next_page = f'<a href="/articles{query}">{label}</a>' if len(rows) > page_size else ""
    return f"<ul>{links}</ul>{next_page}"


# ── Article OG ──────────────────────────────────────────────


@router.head("/{username}/{slug}", include_in_schema=False)
@router.get("/{username}/{slug}", response_class=HTMLResponse)
async def og_article(
    username: str,
    slug: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    spa: bool = False,
):
    author = (
        await session.execute(select(User).where(User.nickname == username))
    ).scalar_one_or_none()
    if not author:
        return _fallback_html(request)

    article = (
        await session.execute(
            select(Article).where(
                Article.author_id == author.id,
                Article.slug == slug,
            )
        )
    ).scalar_one_or_none()
    if not article or article.access_state not in ("public", "link"):
        return _fallback_html(request)

    base = _base_url(request)
    language, suffix = _preview_language(request)
    english = language == "en"
    source = reader_content(article)
    article_text = _strip_markdown(source, language)
    description = " ".join(article_text.split())
    if len(description) > 200:
        description = description[:199] + "…"
    author_path = quote(username, safe="")
    article_path = f"{author_path}/{quote(slug, safe='')}"
    url = f"{base}/{article_path}{suffix}"
    image_url = f"{base}/api/og-image/{article_path}"

    spa_index = await _load_spa_index() if spa else None
    renderer = MarkdownIt("commonmark", {"html": False}).enable(["table", "strikethrough"])
    # Avoid loading remote images before the application mounts.
    renderer.add_render_rule("image", lambda self, tokens, idx, options, env: escape(tokens[idx].content))
    rendered = await asyncio.to_thread(renderer.render, source)
    byline = "By" if english else "Автор"
    fallback = (f"Article by {author.nickname} on {SITE_NAME}" if english
                else f"Статья от {author.nickname} на {SITE_NAME}")
    body = (
        f'<article><h1>{escape(reader_title(article))}</h1>'
        f'<p>{byline} <a href="/{author_path}">{escape(author.nickname)}</a></p>{rendered}</article>'
    )

    return HTMLResponse(
        _render_og_html(
            title=reader_title(article),
            description=description or fallback,
            url=url,
            image_url=image_url,
            og_type="article",
            author=author.nickname,
            body_html=body,
            indexable=article.access_state == "public" and _indexing_allowed(request),
            language=language,
            spa_index=spa_index,
        ),
        headers={"Cache-Control": "no-store", "Vary": "User-Agent, Accept-Language"},
    )


# ── User profile OG ────────────────────────────────────────


@router.head("/{username}", include_in_schema=False)
@router.get("/{username}", response_class=HTMLResponse)
async def og_profile(
    username: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    spa: bool = False,
):
    user = (
        await session.execute(select(User).where(User.nickname == username))
    ).scalar_one_or_none()
    if not user:
        return _fallback_html(request)

    base = _base_url(request)
    user_path = quote(username, safe="")
    language, suffix = _preview_language(request)
    url = f"{base}/{user_path}{suffix}"

    articles = (await session.execute(
        select(reader_title_sql(), Article.slug)
        .where(Article.author_id == user.id, Article.access_state == "public")
        .order_by(Article.updated_at.desc())
    )).all()
    count = len(articles)

    title = f"@{user.nickname}"
    description = user.bio or (f"Profile of {user.nickname} on {SITE_NAME}" if language == "en"
                               else f"Профиль {user.nickname} на {SITE_NAME}")
    if count > 0:
        description = f"{publication_count(count, language)}. {description}"

    image_url = f"{base}/api/og-image/{user_path}?lang={language}"

    spa_index = await _load_spa_index() if spa else None
    body = ""
    if not spa:
        body = f"<h1>@{escape(user.nickname)}</h1>"
        if user.bio:
            body += f"<p>{escape(user.bio)}</p>"
        body += "<ul>" + _article_items((title, slug, username) for title, slug in articles) + "</ul>"

    return HTMLResponse(
        _render_og_html(
            title=title,
            description=description,
            url=url,
            image_url=image_url,
            og_type="profile",
            body_html=body,
            indexable=bool(articles) and _indexing_allowed(request),
            language=language,
            spa_index=spa_index,
        ),
        headers={"Cache-Control": "no-store", "Vary": "User-Agent, Accept-Language"},
    )


# ── Fallback ────────────────────────────────────────────────


def _fallback_html(request: Request) -> HTMLResponse:
    base = _base_url(request)
    language, suffix = _preview_language(request)
    return HTMLResponse(
        _render_og_html(
            title=SITE_NAME,
            description="Write. Publish. Share." if language == "en" else "Пиши. Публикуй. Делись.",
            url=base + suffix,
            image_url=f"{base}/api/og-image/site/page/home?lang={language}",
            language=language,
            og_type="website",
            indexable=False,
        ),
        status_code=404,
    )
