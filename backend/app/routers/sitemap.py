"""
Dynamic sitemap.xml generator.

Produces a standard XML sitemap listing all public articles and user profiles
so that search engines can discover and index content.
"""

from urllib.parse import quote, unquote
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.models import Article, User
from app.instance import instance_config

router = APIRouter(tags=["sitemap"])


def _base_url(request: Request) -> str:
    if settings.frontend_url:
        return settings.frontend_url.rstrip("/")
    return str(request.base_url).rstrip("/")


@router.head("/api/robots.txt", include_in_schema=False)
@router.get("/api/robots.txt")
async def robots(request: Request, session: AsyncSession = Depends(get_session)):
    config = await instance_config(session)
    rules = ["User-agent: *"]
    if config.private:
        rules.append("Disallow: /")
    else:
        # Public pages must be crawlable for crawlers to read noindex.
        rules.append("Allow: /")
        if config.search_indexing:
            rules.extend("Disallow: /" + path for path in (
                "editor", "settings", "my-articles", "login", "register", "forgot-password",
                "reset-password", "verify-email", "join/", "invite/",
            ))
            rules.append(f"Sitemap: {_base_url(request)}/sitemap.xml")
    return Response("\n".join(rules) + "\n", media_type="text/plain", headers={"Cache-Control": "no-store"})


@router.get("/api/index-policy", include_in_schema=False)
async def index_policy(request: Request, session: AsyncSession = Depends(get_session)):
    """Nginx subrequest for the static SPA shell. Never index unlisted articles."""
    config = await instance_config(session)
    allowed = False
    if config.search_indexing and not config.private:
        path = unquote(request.headers.get("x-page-path", "")).strip("/")
        if path in ("", "articles", "download", "landing"):
            allowed = True
        else:
            parts = path.split("/")
            reserved = {"editor", "settings", "projects", "join", "invite", "reset-password", "login",
                        "register", "forgot-password", "verify-email", "qr-login", "my-articles", "home"}
            if len(parts) <= 2 and parts[0] not in reserved:
                query = select(Article.id).join(User, User.id == Article.author_id).where(
                    User.nickname == parts[0], Article.access_state == "public", Article.deleted_at.is_(None))
                if len(parts) == 2:
                    query = query.where(Article.slug == parts[1])
                allowed = await session.scalar(query.limit(1)) is not None
    return Response(status_code=204, headers={
        "X-Robots-Tag": "index, follow" if allowed else "noindex, nofollow",
        "Cache-Control": "no-store",
    })


@router.head("/api/sitemap.xml", include_in_schema=False)
@router.get("/api/sitemap.xml")
async def sitemap(
    request: Request,
    session: AsyncSession = Depends(get_session),
):
    config = await instance_config(session)
    if config.private or not config.search_indexing:
        raise HTTPException(404, headers={"Cache-Control": "no-store"})
    base = _base_url(request)

    # Static pages
    urls = [
        {"loc": f"{base}/", "priority": "1.0", "changefreq": "daily"},
        {"loc": f"{base}/articles", "priority": "0.8", "changefreq": "daily"},
        {"loc": f"{base}/download", "priority": "0.5", "changefreq": "monthly"},
    ]

    # Public articles
    articles = (
        await session.execute(
            select(Article.slug, Article.updated_at, User.nickname)
            .join(User, Article.author_id == User.id)
            .where(Article.access_state == "public")
            .order_by(Article.updated_at.desc())
        )
    ).all()

    for slug, updated_at, nickname in articles:
        urls.append({
            "loc": f"{base}/{quote(nickname, safe='')}/{quote(slug, safe='')}",
            "lastmod": updated_at.strftime("%Y-%m-%d"),
            "priority": "0.7",
            "changefreq": "weekly",
        })

    # User profiles (only those with at least one public article)
    authors = (
        await session.execute(
            select(User.nickname, func.max(Article.updated_at).label("last_updated"))
            .join(Article, Article.author_id == User.id)
            .where(Article.access_state == "public")
            .group_by(User.nickname)
        )
    ).all()

    for nickname, last_updated in authors:
        urls.append({
            "loc": f"{base}/{quote(nickname, safe='')}",
            "lastmod": last_updated.strftime("%Y-%m-%d") if last_updated else None,
            "priority": "0.6",
            "changefreq": "weekly",
        })

    # Build XML
    xml_parts = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]

    for url in urls:
        xml_parts.append("  <url>")
        xml_parts.append(f"    <loc>{escape(url['loc'])}</loc>")
        if url.get("lastmod"):
            xml_parts.append(f"    <lastmod>{url['lastmod']}</lastmod>")
        if url.get("changefreq"):
            xml_parts.append(f"    <changefreq>{url['changefreq']}</changefreq>")
        if url.get("priority"):
            xml_parts.append(f"    <priority>{url['priority']}</priority>")
        xml_parts.append("  </url>")

    xml_parts.append("</urlset>")

    xml_content = "\n".join(xml_parts)

    return Response(
        content=xml_content,
        media_type="application/xml",
        headers={"Cache-Control": "no-store"},
    )
