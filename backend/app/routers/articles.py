import hashlib
import posixpath
from urllib.parse import unquote
import json
from datetime import datetime, timedelta, timezone
import secrets
import httpx
import jwt

from fastapi import APIRouter, Depends, HTTPException, Header, Query, Request, Response
from sqlalchemy import delete, func, select, or_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import smtp
from app.article_cover import published_cover_url
from app.database import get_session
from app.models import Review, ModerationEvent, Article, ArticleLike, CollaborationMember, Notification, User, ProjectArticle, Project, ProjectMember
from app import request_policy
from app.instance import check_publication
from app.routers.projects import rights
from app.config import settings
from app.rate_limit import limiter
from app.reader import attribute_local_notes
from app.publication import capture, update_readers, publication_status, reader_content, reader_title, reader_title_sql, retained_tasks, task_ids
from app.reader import reader_markdown
from app.collab_reload import notify_collab_server_reload
from app.utils import escape_like
from app.routers.auth import authenticate_user, check_scope, has_scope, get_current_user, get_moderator_user, get_optional_user, get_verified_user
from app.schemas import (
    ArticleCreateRequest,
    ArticleListItem,
    ArticleResponse,
    ArticleUpdateRequest,
    CheckAccessResponse,
    CollaboratorResponse,
    CollaborationInvitation,
    CollaborationSessionFinished,
    GuestCollaboration,
    GenerateShareLinkRequest,
    InviteCollaboratorRequest,
    ModerateRequest,
    ModerateResponse,
    PublicationOptions,
    PublicationSnapshot,
    PublicationVersion,
    RestorePublication,
    ShareLinkResponse,
    SyncStateRequest,
    ArticleSuggestionRequest,
    TaskStateRequest,
)

router = APIRouter(prefix="/api/articles", tags=["articles"])


def _can_download(article: Article, user: User | None) -> bool:
    if not request_policy.exports_enabled.get():
        return False
    if user and user.id == article.author_id:
        return True
    role = _get_collaborator_role(article, user.id) if user else None
    if role:
        return role in article.download_roles
    return article.access_state in ("link", "public") and "reader" in article.download_roles


def _article_to_response(
    article: Article,
    author: User | None = None,
    current_user: User | None = None,
    *,
    editor: bool = False,
) -> ArticleResponse:
    nick = author.nickname if author else None
    liked = False
    if current_user:
        liked = any(l.user_id == current_user.id for l in article.likes)
    return ArticleResponse(
        id=article.id,
        author_id=article.author_id,
        title=article.title if editor else reader_title(article),
        content=article.content if editor else reader_content(article),
        publication_status=publication_status(article) if editor else None,
        published_snapshot=PublicationSnapshot(
            title=reader_title(article), content=reader_content(article)
        ) if editor and current_user and article.published_content is not None else None,
        publication_updated_at=article.publication_updated_at,
        shared_tasks=article.shared_tasks if article.checkbox_mode == "document" else None,
        access_state=article.access_state,
        publication=PublicationOptions(auto_update=article.auto_update, download_roles=article.download_roles, checkbox_mode=article.checkbox_mode),
        can_download=_can_download(article, current_user),
        slug=article.slug,
        view_count=len(article.views),
        like_count=len(article.likes),
        comment_count=len(article.comments),
        liked_by_user=liked,
        created_at=article.created_at,
        updated_at=article.updated_at,
        published_at=article.published_at,
        author_nickname=nick,
    )


def _article_to_list_item(article: Article, my_roles: list[str] | None = None, current_user: User | None = None) -> ArticleListItem:
    return ArticleListItem(
        id=article.id,
        title=article.title if my_roles is not None else reader_title(article),
        access_state=article.access_state,
        slug=article.slug,
        author_nickname=article.author.nickname,
        cover_url=published_cover_url(article),
        view_count=len(article.views),
        like_count=len(article.likes),
        comment_count=len(article.comments),
        created_at=article.created_at,
        updated_at=article.updated_at,
        published_at=article.published_at,
        my_roles=my_roles,
        can_download=_can_download(article, current_user),
    )


@router.get("", response_model=list[ArticleListItem])
async def list_articles(
    response: Response,
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    q: str | None = Query(None, max_length=500),
    author: str | None = Query(None, max_length=255),
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    if current_user:
        check_scope(current_user, "articles:read")
    offset = (page - 1) * size
    conditions = []
    if current_user and current_user.can_moderate:
        conditions.append(Article.access_state.in_(("public", "blocked")))
    else:
        conditions.append(Article.access_state == "public")
    if q and q.strip():
        conditions.append(reader_title_sql().ilike(f"%{escape_like(q.strip())}%", escape="\\"))

    query = select(Article)
    count_query = select(func.count(Article.id))
    if author and author.strip():
        query = query.join(User, Article.author_id == User.id)
        count_query = count_query.join(User, Article.author_id == User.id)
        conditions.append(func.lower(User.nickname) == author.strip().lower())

    if conditions:
        query = query.where(*conditions)
        count_query = count_query.where(*conditions)

    total = (await session.execute(count_query)).scalar_one()
    result = await session.execute(
        query.order_by(func.coalesce(Article.published_at, Article.updated_at).desc(), Article.id.desc()).offset(offset).limit(size)
    )
    articles = result.scalars().all()
    response.headers["X-Total-Count"] = str(total)
    return [_article_to_list_item(a, current_user=current_user) for a in articles]


VALID_MY_ROLES = ("author", "co_author", "editor")
VALID_ACCESS_STATES = ("private", "link", "public", "blocked")


@router.get("/my", response_model=list[ArticleListItem])
async def list_my_articles(
    response: Response,
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    q: str | None = Query(None, max_length=500),
    roles: str | None = Query(None, max_length=100),
    access: str | None = Query(None, max_length=100),
    in_project: bool | None = None,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    if current_user:
        check_scope(current_user, "articles:read")
    offset = (page - 1) * size
    if roles is None:
        wanted_roles = list(VALID_MY_ROLES)
    else:
        wanted_roles = [r for r in (p.strip() for p in roles.split(",")) if r in VALID_MY_ROLES]
        if not wanted_roles:
            response.headers["X-Total-Count"] = "0"
            return []

    collab_rows = (
        await session.execute(
            select(CollaborationMember.article_id, CollaborationMember.role).where(
                CollaborationMember.user_id == current_user.id,
                CollaborationMember.accepted.is_(True),
            )
        )
    ).all()
    collab_role_by_article: dict[int, str] = {}
    for aid, role in collab_rows:
        if role == "co_author" or aid not in collab_role_by_article:
            collab_role_by_article[aid] = role

    conditions = []
    if "author" in wanted_roles:
        conditions.append(Article.author_id == current_user.id)
    collab_ids = [
        article_id
        for article_id, role in collab_role_by_article.items()
        if role in wanted_roles
    ]
    if collab_ids:
        conditions.append(Article.id.in_(collab_ids))
    if not conditions:
        response.headers["X-Total-Count"] = "0"
        return []

    filters = [or_(*conditions)]
    if access is not None:
        states = [state for state in access.split(",") if state in VALID_ACCESS_STATES]
        filters.append(Article.access_state.in_(states))
    if q and q.strip():
        filters.append(Article.title.ilike(f"%{escape_like(q.strip())}%", escape="\\"))

    # One placement per article. Never expose a private project through
    # an invitation or a separate article collaboration.
    can_read_projects = has_scope(current_user, "projects:read")
    if in_project is not None:
        check_scope(current_user, "projects:read")
    placements = (
        select(ProjectArticle.article_id, Project.id, Project.name)
        .join(Project, Project.id == ProjectArticle.project_id)
        .where(can_read_projects, Project.deleted_at.is_(None), or_(
            Project.owner_id == current_user.id,
            Project.id.in_(select(ProjectMember.project_id).where(
                ProjectMember.user_id == current_user.id, ProjectMember.accepted.is_(True)
            )),
        ))
        .subquery()
    )
    # Omission keeps the complete list for pickers, sync and MCP clients.
    if in_project is not None:
        # Classify the article even for a direct collaborator who cannot
        # open its project. Only the scoped join below may reveal its name.
        placed = Article.id.in_(
            select(ProjectArticle.article_id)
            .join(Project, Project.id == ProjectArticle.project_id)
            .where(Project.deleted_at.is_(None))
        )
        filters.append(placed if in_project else ~placed)

    total = (
        await session.execute(select(func.count(Article.id)).where(*filters))
    ).scalar_one()
    result = await session.execute(
        select(Article, placements.c.id, placements.c.name)
        .outerjoin(placements, placements.c.article_id == Article.id)
        .where(*filters)
        .order_by(Article.updated_at.desc())
        .offset(offset)
        .limit(size)
    )
    response.headers["X-Total-Count"] = str(total)

    items = []
    for a, project_id, project_name in result.all():
        my_roles = []
        if a.author_id == current_user.id:
            my_roles.append("author")
        collab_role = collab_role_by_article.get(a.id)
        if collab_role:
            my_roles.append(collab_role)
        item = _article_to_list_item(a, my_roles, current_user)
        item.project_id = project_id
        item.project_name = project_name
        items.append(item)
    return items


@router.post("", response_model=ArticleResponse, status_code=201)
async def create_article(
    data: ArticleCreateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:manage")
    await check_publication(session, current_user, data.access_state)
    slug = data.slug or _slugify(data.title)
    existing = (
        await session.execute(
            select(Article).where(Article.author_id == current_user.id, Article.slug == slug)
            .execution_options(include_trashed=True)
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="Article with this slug already exists")

    article = Article(
        author_id=current_user.id,
        title=data.title,
        content=attribute_local_notes(data.content, current_user.id, current_user.nickname),
        slug=slug,
        access_state=data.access_state,
        published_at=datetime.now(timezone.utc) if data.access_state == "public" else None,
        **(data.publication.model_dump() if data.publication else {}),
    )
    if article.access_state in ("link", "public"):
        capture(article, article.title, article.content)
    session.add(article)
    await session.commit()
    await session.refresh(article)
    return _article_to_response(article, current_user, current_user, editor=True)


@router.get("/lookup/{username}/{slug}", response_model=ArticleResponse)
async def get_article_by_path(
    username: str,
    slug: str,
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    author = (await session.execute(select(User).where(User.nickname == username))).scalar_one_or_none()
    if not author:
        raise HTTPException(status_code=404, detail="Author not found")

    article = (
        await session.execute(
            select(Article).where(Article.author_id == author.id, Article.slug == slug)
        )
    ).scalar_one_or_none()
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    is_author = current_user and current_user.id == article.author_id
    is_moderator = current_user and current_user.can_moderate and article.access_state == "blocked"
    is_collab = current_user and _user_can_access(article, current_user)
    if not is_author and not is_moderator and not is_collab and article.access_state not in ("public", "link"):
        raise HTTPException(status_code=403, detail="Access denied")

    return _article_to_response(article, author, current_user)


async def _can_rename(session, article, user):
    if not user or not _user_can_edit(article, user):
        return False
    if article.author_id == user.id:
        return True
    project = await session.scalar(select(Project).join(ProjectArticle).where(ProjectArticle.article_id == article.id))
    return not project or "manage_articles" in await rights(session, project, user)


@router.get("/{article_id}", response_model=ArticleResponse)
async def get_article(
    article_id: int,
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    is_author = current_user and current_user.id == article.author_id
    is_moderator = current_user and current_user.can_moderate and article.access_state == "blocked"
    is_collab = current_user and _user_can_access(article, current_user)
    if not is_author and not is_moderator and not is_collab and article.access_state not in ("public", "link"):
        raise HTTPException(status_code=403, detail="Access denied")

    author = await session.get(User, article.author_id)
    response = _article_to_response(article, author, current_user, editor=bool(is_collab))
    response.can_rename = await _can_rename(session, article, current_user)
    return response


@router.get("/{article_id}/publication-version", response_model=PublicationVersion)
async def publication_version(article_id: int, response: Response, session: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    row = (await session.execute(
        select(Article.publication_updated_at, Article.auto_update)
        .where(Article.id == article_id, Article.access_state.in_(("public", "link")))
    )).one_or_none()
    if not row:
        raise HTTPException(404, "Publication unavailable")
    return {"publication_updated_at": row.publication_updated_at, "auto_update": row.auto_update}


@router.get("/{article_id}/relative")
async def resolve_relative(article_id: int, href: str, working: bool = False,
                           current_user: User | None = Depends(get_optional_user),
                           session: AsyncSession = Depends(get_session)):
    unavailable = HTTPException(404, "Link unavailable")
    source = await session.get(Article, article_id)
    placement = await session.get(ProjectArticle, article_id)
    if not source or not placement or not await session.get(Project, placement.project_id):
        raise unavailable
    editor = current_user and _user_can_access(source, current_user)
    if source.access_state == "blocked" or (not editor and source.access_state not in ("public", "link")):
        raise unavailable
    content = source.content if working and editor else reader_content(source)
    raw = unquote(href.split("#", 1)[0])
    if (href not in content and unquote(href) not in content) or raw.startswith("/") or "\\" in raw:
        raise unavailable
    path = posixpath.normpath(posixpath.join(placement.folder, raw))
    folder, name = posixpath.split(path)
    if path.startswith("../") or not name.lower().endswith((".md", ".markdown")):
        raise unavailable
    entries = await session.execute(select(Article, ProjectArticle.document_name, User.nickname)
        .join(ProjectArticle, ProjectArticle.article_id == Article.id).join(User, User.id == Article.author_id)
        .where(ProjectArticle.project_id == placement.project_id, ProjectArticle.folder == folder,
               Article.access_state != "blocked"))
    matches = []
    for article, document_name, nickname in entries:
        if (document_name or (reader_title(article) + ".md")) != name:
            continue
        can_edit = current_user and _user_can_access(article, current_user)
        if can_edit and working:
            matches.append(f"/editor/{article.id}")
        elif article.access_state in ("public", "link"):
            matches.append(f"/{nickname}/{article.slug}")
    if len(matches) != 1:
        raise unavailable
    return {"path": matches[0]}


@router.get("/{article_id}/download")
async def download_article(
    article_id: int,
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
    include_notes: bool = True,
):
    check_scope(current_user, "articles:read")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if not _can_download(article, current_user):
        raise HTTPException(status_code=403, detail="Download is disabled for this role")
    if include_notes and current_user and _user_can_access(article, current_user):
        return {"content": article.content}
    return {"content": reader_content(article)}


@router.post("/{article_id}/restore-publication", status_code=204)
async def restore_publication(
    article_id: int,
    data: RestorePublication,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:write")
    check_scope(current_user, "articles:manage")
    article = await session.get(Article, article_id)
    if not article or article.published_content is None:
        raise HTTPException(404, "No publication to restore")
    if article.author_id != current_user.id or article.access_state == "blocked":
        raise HTTPException(403, "Only the author can restore a publication")
    if data.published_content != reader_content(article):
        raise HTTPException(409, "Publication changed")
    if not settings.publication_updates_enabled:
        raise HTTPException(503, "Publication updates are temporarily disabled")
    # Do not hold a database lock while the room flushes its transaction.
    # The room owns the latest text, which can be newer than the DB.
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            response = await client.post(
                settings.collab_internal_url.rstrip("/") + "/internal/restore-publication",
                headers={"Authorization": f"Bearer {settings.service_token}"},
                json={"articleId": article_id, "expected": data.working_content, "content": data.published_content},
            )
    except httpx.RequestError:
        raise HTTPException(503, "Unable to contact the article room") from None
    if response.status_code == 409:
        raise HTTPException(409, "Working text changed. Compare again")
    if response.status_code != 204:
        raise HTTPException(503, "Unable to confirm restoration")
    return Response(status_code=204)


@router.post("/{article_id}/suggestions", status_code=204)
async def propose_suggestion(
    article_id: int,
    data: ArticleSuggestionRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:suggest")
    article = await session.get(Article, article_id)
    if not article or article.access_state == "blocked":
        raise HTTPException(404, "Article not found")
    if not _user_can_access(article, current_user):
        raise HTTPException(403, "Article access required")
    if not data.target_text and not data.replacement_text:
        raise HTTPException(422, "Empty suggestion")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            result = await client.post(
                settings.collab_internal_url.rstrip("/") + "/internal/suggestion",
                headers={"Authorization": f"Bearer {settings.service_token}"},
                json={**data.model_dump(), "articleId": article_id, "authorId": current_user.id,
                      "baseHash": hashlib.sha256((article.content or "").encode()).hexdigest(),
                      "authorName": f"{current_user.nickname} (AI)"},
            )
    except httpx.RequestError:
        raise HTTPException(503, "Unable to save suggestion") from None
    if result.status_code == 409:
        raise HTTPException(409, "Choose plain text within one text run outside existing suggestions")
    if result.status_code != 204:
        raise HTTPException(503, "Unable to save suggestion")
    return Response(status_code=204)


@router.patch("/{article_id}/task-state", status_code=204)
async def update_task_state(
    article_id: int,
    data: TaskStateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "tasks:write", "articles:write")
    article = await session.get(Article, article_id, with_for_update=True)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if article.checkbox_mode != "document" or (
        article.access_state not in ("public", "link") and not _user_can_access(article, current_user)
    ):
        raise HTTPException(status_code=403, detail="Shared checkboxes are unavailable")

    if article.access_state in ("link", "public"):
        if data.task_id not in await task_ids(reader_content(article)):
            raise HTTPException(409, "The checkbox has changed")
        article.shared_tasks = {**(article.shared_tasks or {}), data.task_id: data.checked}
        await session.commit()
        return Response(status_code=204)

    # An unpublished, team-only document still has only its live checkboxes.
    collab_url = settings.collab_internal_url.rstrip("/")
    headers = {"Authorization": f"Bearer {settings.service_token}"}
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            result = await client.post(
                f"{collab_url}/internal/task-state",
                headers=headers,
                params={"articleId": article_id, "taskId": data.task_id, "checked": str(data.checked).lower()},
            )
    except httpx.RequestError:
        raise HTTPException(status_code=503, detail="Could not save the shared checkbox") from None
    if result.status_code == 409:
        raise HTTPException(status_code=409, detail="The checkbox has changed")
    if result.status_code != 204:
        raise HTTPException(status_code=503, detail="Could not save the shared checkbox")
    return Response(status_code=204)


@router.patch("/{article_id}", response_model=ArticleResponse)
async def update_article(
    article_id: int,
    data: ArticleUpdateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    if data.content is not None:
        check_scope(current_user, "articles:write")
    if data.publish_snapshot is not None or data.title is not None or data.access_state is not None or data.slug is not None or data.publication is not None:
        check_scope(current_user, "articles:manage")
    article = await session.get(Article, article_id, with_for_update=True)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if not _user_can_edit(article, current_user):
        raise HTTPException(status_code=403, detail="Not your article")
    if current_user.id != article.author_id and (
        data.publish_snapshot is not None or data.access_state is not None or data.slug is not None or data.publication is not None
    ):
        raise HTTPException(status_code=403, detail="Only the author can publish")

    if article.access_state == "blocked" and data.access_state and data.access_state != "blocked":
        raise HTTPException(status_code=403, detail="Cannot change state of blocked article")
    if request_policy.review_required.get() and data.publish_snapshot is not None:
        raise HTTPException(403, "Submit for review")
    await check_publication(session, current_user, data.access_state, article.access_state)
    if data.publication_project is not None:
        if data.publish_snapshot is None or current_user.id != article.author_id:
            raise HTTPException(403, "Author review required")
        placement = await session.get(ProjectArticle, article_id)
        if not placement or placement.project_id != data.publication_project or article.access_state != data.expected_access:
            raise HTTPException(409, "Project or access changed")
        from app.routers.projects import access
        await access(session, data.publication_project, current_user)
    if data.publish_snapshot is not None and not settings.publication_updates_enabled:
        raise HTTPException(503, "Publication updates are temporarily disabled")
    if data.publish_snapshot is not None and (data.access_state or article.access_state) not in ("public", "link"):
        raise HTTPException(422, "Select a reader visibility before publishing")

    title_updated = data.title is not None and data.title != article.title
    if title_updated:
        if not await _can_rename(session, article, current_user):
            raise HTTPException(403, "Cannot rename project article")
        article.title = data.title
    content = data.content if data.content is not None else article.content
    legacy_first_publish = (data.publish_snapshot is None and article.published_content is None
                            and data.access_state in ("link", "public"))
    if legacy_first_publish or (data.content is not None and article.author_id == current_user.id):
        content = attribute_local_notes(content, current_user.id, current_user.nickname)
    content_updated = content != article.content
    if content_updated:
        article.content = content
    if data.access_state is not None:
        if data.access_state == "public" and article.access_state != "public":
            article.published_at = datetime.now(timezone.utc)
        if data.access_state != article.access_state and request_policy.review_required.get():
            await session.execute(delete(Review).where(Review.article_id == article_id))
        article.access_state = data.access_state
    if data.publish_snapshot is not None:
        article.shared_tasks = await retained_tasks(article, reader_markdown(data.publish_snapshot.content))
        capture(article, data.publish_snapshot.title, data.publish_snapshot.content)
    elif data.access_state in ("link", "public") and article.published_content is None:
        # Older clients may publish for the first time, but saving settings
        # must never replace a previously reviewed edition.
        capture(article, article.title, article.content)
    elif data.publication is None and data.access_state is None and has_scope(current_user, "articles:manage"):
        await update_readers(article, current_user.id, title=title_updated, content=content_updated)
    if data.publication is not None:
        if "auto_update" in data.publication.model_fields_set:
            article.auto_update = data.publication.auto_update
        article.download_roles = data.publication.download_roles
        article.checkbox_mode = data.publication.checkbox_mode
    if data.slug is not None:
        existing = (
            await session.execute(
                select(Article).where(
                    Article.author_id == current_user.id,
                    Article.slug == data.slug,
                    Article.id != article_id,
                ).execution_options(include_trashed=True)
            )
        ).scalar_one_or_none()
        if existing:
            raise HTTPException(status_code=409, detail="Article with this slug already exists")
        article.slug = data.slug

    await session.commit()
    await session.refresh(article)

    if content_updated:
        await notify_collab_server_reload(article_id, content)

    return _article_to_response(article, article.author, current_user, editor=True)


@router.post("/{article_id}/moderate", response_model=ModerateResponse)
async def moderate_article(
    article_id: int,
    data: ModerateRequest,
    current_user: User = Depends(get_moderator_user),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    if article.access_state == "private":
        raise HTTPException(403, "Private draft")
    if data.action == "block":
        if article.access_state == "blocked":
            raise HTTPException(409, "Already blocked")
        await session.execute(delete(Review).where(Review.article_id == article_id))
        article.access_state = "blocked"
    elif data.action == "unblock":
        if article.access_state != "blocked":
            raise HTTPException(status_code=400, detail="Article is not blocked")
        article.access_state = "private"

    session.add(ModerationEvent(actor_id=current_user.id, target_id=article.author_id,
                                article_id=article.id, action=data.action))
    await session.commit()
    return ModerateResponse(message=f"Article {data.action}ed")


@router.delete("/{article_id}", status_code=204)
async def delete_article(
    article_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
    everywhere: bool = False,
):
    check_scope(current_user, "articles:delete")
    article = await _lock_article(session, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if article.author_id != current_user.id and (not current_user.can_moderate or article.access_state == "private"):
        raise HTTPException(status_code=403, detail="Not your article")

    if everywhere and current_user.id != article.author_id:
        raise HTTPException(403, "Only the author may remove device copies")
    if everywhere and not settings.file_sync_enabled:
        raise HTTPException(503, "File sync paused")
    if article.author_id == current_user.id:
        await session.execute(delete(Review).where(Review.article_id == article_id))
        article.deleted_at = datetime.now(timezone.utc)
        article.delete_everywhere = everywhere
        if article.access_state != "blocked":
            article.access_state = "private"
        article.share_token = None
    else:
        session.add(ModerationEvent(actor_id=current_user.id, target_id=article.author_id,
                                    article_id=article.id, action="delete"))
        await session.delete(article)
    await session.commit()
    return None


# ── Collaboration ──


async def _lock_article(session: AsyncSession, article_id: int) -> Article | None:
    return await session.scalar(select(Article).where(Article.id == article_id).with_for_update())


@router.get("/{article_id}/collaborators", response_model=list[CollaboratorResponse])
async def list_collaborators(
    article_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:read")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if not _user_can_access(article, current_user):
        raise HTTPException(status_code=403, detail="Not your article")

    query = (
        select(CollaborationMember, User.nickname)
        .join(User, CollaborationMember.user_id == User.id)
        .where(CollaborationMember.article_id == article_id)
    )
    if article.author_id != current_user.id:
        query = query.where(CollaborationMember.accepted.is_(True))
    # A direct invitation and project membership may coexist.
    rows = (await session.execute(query.order_by(CollaborationMember.accepted.desc(),
        CollaborationMember.role, CollaborationMember.source))).all()
    return [
        CollaboratorResponse(
            id=member.id,
            user_id=member.user_id,
            nickname=nickname,
            role=member.role,
            source=member.source,
            invited_at=member.invited_at,
            accepted=member.accepted,
        )
        for member, nickname in rows
    ]


@router.post("/{article_id}/collaborators", response_model=CollaboratorResponse, status_code=201)
async def invite_collaborator(
    article_id: int,
    data: InviteCollaboratorRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:manage")
    article = await _lock_article(session, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if article.author_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not your article")

    target = (
        await session.execute(select(User).where(User.nickname == data.nickname))
    ).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    if target.id == current_user.id:
        raise HTTPException(status_code=400, detail="You are the author")

    existing = (
        await session.execute(
            select(CollaborationMember).where(
                CollaborationMember.article_id == article_id,
                CollaborationMember.user_id == target.id,
            ).limit(1)
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="User already invited")

    member = CollaborationMember(
        article_id=article_id,
        user_id=target.id,
        role=data.role,
        source="invite",
        accepted=False,
    )
    session.add(member)
    await session.flush()

    notif = Notification(
        user_id=target.id,
        sender_id=current_user.id,
        article_id=article_id,
        type="collab_invite",
        data=json.dumps({"role": data.role, "article_title": article.title, "invitation_id": member.id}),
    )
    session.add(notif)

    await session.commit()
    await session.refresh(member)

    return CollaboratorResponse(
        id=member.id,
        user_id=member.user_id,
        nickname=target.nickname,
        role=member.role,
        source=member.source,
        invited_at=member.invited_at,
        accepted=member.accepted,
    )


@router.delete("/{article_id}/collaborators/{user_id}", status_code=204)
async def remove_collaborator(
    article_id: int,
    user_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:manage")
    article = await _lock_article(session, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if article.author_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not your article")

    member = (
        await session.execute(
            select(CollaborationMember).where(
                CollaborationMember.article_id == article_id,
                CollaborationMember.user_id == user_id,
            ).order_by(CollaborationMember.source).limit(1)
        )
    ).scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=404, detail="Collaborator not found")

    if member.source == "project":
        raise HTTPException(409, "Manage this member in the project")
    await session.delete(member)
    await session.commit()
    return None


def _share_link(article: Article) -> ShareLinkResponse:
    return ShareLinkResponse(
        token=article.share_token,
        url=f"{settings.frontend_url.rstrip('/')}/join/{article.share_token}",
        role=article.share_role or "editor",
        authenticated_only=article.share_authenticated_only,
    )


@router.get("/{article_id}/share-link", response_model=ShareLinkResponse | None)
async def get_share_link(
    article_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:manage")
    article = await session.get(Article, article_id)
    if not article or article.author_id != current_user.id:
        raise HTTPException(status_code=404, detail="Article not found")
    return _share_link(article) if article.share_token else None


@router.post("/{article_id}/share-link", response_model=ShareLinkResponse)
async def generate_share_link(
    article_id: int,
    data: GenerateShareLinkRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:manage")
    if not data.authenticated_only:
        from app.instance import instance_config
        policy = await instance_config(session, lock=True)
        if policy.private or not policy.guest_editing:
            raise HTTPException(403, "Guests disabled")
    article = await _lock_article(session, article_id)
    if not article or article.author_id != current_user.id:
        raise HTTPException(status_code=404, detail="Article not found")

    article.share_token = secrets.token_urlsafe(32)
    article.share_role = data.role
    article.share_authenticated_only = data.authenticated_only
    await session.commit()
    return _share_link(article)


async def _article_for_link(session: AsyncSession, token: str, *, lock: bool = False) -> Article:
    query = select(Article).where(Article.share_token == token, Article.access_state != "blocked")
    article = await session.scalar(query.with_for_update() if lock else query)
    if not article:
        raise HTTPException(status_code=404, detail="Invalid or expired link")
    return article


async def _manual_invitation(
    session: AsyncSession, invitation_id: int, user_id: int, *, lock: bool = False
) -> tuple[Article, CollaborationMember]:
    article_query = (
        select(Article)
        .join(CollaborationMember, CollaborationMember.article_id == Article.id)
        .where(
            CollaborationMember.id == invitation_id,
            CollaborationMember.user_id == user_id,
            Article.access_state != "blocked",
        )
    )
    article = await session.scalar(article_query.with_for_update(of=Article) if lock else article_query)
    if article:
        member = next((member for member in article.collaborators if member.id == invitation_id), None)
        if member:
            return article, member
    raise HTTPException(status_code=404, detail="Invitation not found")


@router.get("/invitations/{invitation_id}", response_model=CollaborationInvitation)
async def preview_manual_invitation(
    invitation_id: int,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:read")
    article, member = await _manual_invitation(session, invitation_id, current_user.id)
    return CollaborationInvitation(
        article_id=article.id, article_title=article.title, author_nickname=article.author.nickname,
        role=member.role, already_joined=member.accepted,
    )


@router.post("/invitations/{invitation_id}/accept", status_code=204)
async def accept_manual_invitation(
    invitation_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:write")
    _, member = await _manual_invitation(session, invitation_id, current_user.id, lock=True)
    member.accepted = True
    await session.commit()


@router.get("/shared/{token}", response_model=CollaborationInvitation)
async def get_shared_article(
    token: str,
    response: Response,
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    response.headers["Cache-Control"] = "no-store"
    article = await _article_for_link(session, token)
    member = next(
        (
            member for member in article.collaborators
            if current_user and current_user.can_participate and member.user_id == current_user.id
        ),
        None,
    )
    return CollaborationInvitation(
        article_id=article.id, article_title=article.title, author_nickname=article.author.nickname,
        role=member.role if member else article.share_role or "editor",
        authenticated_only=article.share_authenticated_only,
        already_joined=bool(current_user and (current_user.id == article.author_id or (member and member.accepted))),
    )


@router.post("/shared/{token}/join", status_code=204)
async def join_via_share_link(
    token: str,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:write")
    article = await _article_for_link(session, token, lock=True)
    if article.author_id == current_user.id:
        return

    member = next((member for member in article.collaborators if member.user_id == current_user.id), None)
    if member:
        member.accepted = True
    else:
        session.add(CollaborationMember(
            article_id=article.id, user_id=current_user.id, role=article.share_role or "editor",
            source="link", accepted=True,
        ))
    await session.commit()


@router.post("/shared/{token}/guest", response_model=GuestCollaboration)
@limiter.limit("20/minute")
async def join_as_guest(
    request: Request,
    token: str,
    response: Response,
    language: str = Query("ru"),
    session: AsyncSession = Depends(get_session),
):
    article = await _article_for_link(session, token)
    if article.share_authenticated_only:
        raise HTTPException(status_code=403, detail="This invitation requires an account")

    if language == "en":
        adjectives = ("Sleepy", "Wobbly", "Curious", "Singing", "Cosmic", "Striped", "Nimble", "Bubbly")
        nouns = ("Capybara", "Penguin", "Marmot", "Hedgehog", "Axolotl", "Octopus", "Gecko", "Bumblebee")
    else:
        adjectives = ("Сонный", "Звёздный", "Любопытный", "Певучий", "Космический", "Полосатый", "Шустрый", "Пузатый")
        nouns = ("Пингвин", "Сурок", "Ёжик", "Аксолотль", "Осьминог", "Геккон", "Шмель", "Тапир")

    nickname = f"{secrets.choice(adjectives)} {secrets.choice(nouns)}"
    guest_id = secrets.token_urlsafe(18)
    now = datetime.now(timezone.utc)
    credential = jwt.encode({
        "aud": "collaboration-guest",
        "jti": guest_id,
        "article_id": article.id,
        "link": hashlib.sha256(token.encode()).hexdigest(),
        "nickname": nickname,
        "exp": now + timedelta(hours=24),
    }, settings.jwt_secret_key, algorithm="HS256")
    response.headers["Cache-Control"] = "no-store"
    return GuestCollaboration(
        article_id=article.id, id=-(1 + secrets.randbits(52)), token=credential,
        nickname=nickname, role=article.share_role or "editor",
    )


def _guest_identity(article: Article, credential: str) -> dict:
    try:
        claims = jwt.decode(
            credential,
            settings.jwt_secret_key,
            algorithms=["HS256"],
            audience="collaboration-guest",
            options={"require": ["exp", "jti", "article_id", "link", "nickname"]},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=403, detail="Invalid or expired guest session") from None
    if (
        article.share_authenticated_only
        or not article.share_token
        or article.access_state == "blocked"
        or claims["article_id"] != article.id
        or claims["link"] != hashlib.sha256(article.share_token.encode()).hexdigest()
    ):
        raise HTTPException(status_code=403, detail="Guest access denied")
    return {"guest_id": claims["jti"], "nickname": claims["nickname"], "role": article.share_role or "editor"}


@router.get("/{article_id}/guest-article", response_model=ArticleResponse)
async def get_guest_article(
    article_id: int,
    response: Response,
    authorization: str = Header(""),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    _guest_identity(article, authorization.removeprefix("Bearer "))
    response.headers["Cache-Control"] = "no-store"
    return _article_to_response(article, article.author, editor=True)


# ── Internal: for collab-server ──


def _verify_service_token(authorization: str | None = Header(None)) -> None:
    if not settings.service_token:
        raise HTTPException(status_code=500, detail="Server misconfigured")
    if not authorization or authorization.replace("Bearer ", "") != settings.service_token:
        raise HTTPException(status_code=403, detail="Forbidden")


@router.post("/{article_id}/collaboration-identity")
async def collaboration_identity(
    article_id: int,
    x_guest_token: str | None = Header(None),
    x_user_token: str | None = Header(None),
    _service: None = Depends(_verify_service_token),
    session: AsyncSession = Depends(get_session),
    x_file_sync: str | None = Header(None),
):
    article = await session.get(Article, article_id)
    if not article or article.access_state == "blocked":
        raise HTTPException(status_code=404, detail="Article not found")
    if x_guest_token:
        if x_file_sync == "1":
            raise HTTPException(403, "Device session required")
        return _guest_identity(article, x_guest_token)
    user = await authenticate_user(f"Bearer {x_user_token or ''}", session)
    await get_verified_user(user)
    check_scope(user, "articles:write")
    role = "author" if article.author_id == user.id else _get_collaborator_role(article, user.id)
    file_role = role == "author" or (settings.participant_sync_enabled and role == "co_author"
                                     and _can_download(article, user))
    if x_file_sync == "1" and (not request_policy.exports_enabled.get() or not settings.file_sync_enabled or not file_role
                               or not getattr(user, "_auth_session_id", None)):
        raise HTTPException(403, "File sync not permitted")
    if not role:
        raise HTTPException(status_code=403, detail="User has no access to this article")
    return {"user_id": user.id, "nickname": user.nickname, "role": role,
            "can_auto_update": role == "author" and has_scope(user, "articles:manage")}


@router.post("/{article_id}/collaboration-finished", status_code=204)
async def collaboration_finished(
    article_id: int,
    data: CollaborationSessionFinished,
    _service: None = Depends(_verify_service_token),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id)
    if not article or data.user_id == article.author_id:
        return
    sender_id = None
    if data.user_id and await session.scalar(select(User.id).where(User.id == data.user_id)):
        sender_id = data.user_id
    await session.execute(
        insert(Notification).values(
            user_id=article.author_id, sender_id=sender_id, article_id=article.id,
            type="collab_finished", collab_session_id=data.session_id,
            email_due_at=datetime.now(timezone.utc) if await smtp.enabled(session) else None,
            data=json.dumps({"nickname": data.nickname, "article_title": article.title}),
        ).on_conflict_do_nothing(index_elements=[Notification.collab_session_id])
    )
    await session.commit()


@router.get("/{article_id}/check-access", response_model=CheckAccessResponse)
async def check_access(
    article_id: int,
    x_user_id: str = Header("0"),
    _service: None = Depends(_verify_service_token),
    session: AsyncSession = Depends(get_session),
):
    user_id = int(x_user_id) if x_user_id.isdigit() else 0
    if not user_id:
        return CheckAccessResponse(has_access=False, role="")

    article = await session.get(Article, article_id)
    if not article:
        return CheckAccessResponse(has_access=False, role="")

    if article.author_id == user_id:
        return CheckAccessResponse(has_access=True, role="co_author")

    role = _get_collaborator_role(article, user_id)
    if role:
        return CheckAccessResponse(has_access=True, role=role)

    return CheckAccessResponse(has_access=False, role="")


@router.get("/{article_id}/content")
async def get_article_content(
    article_id: int,
    _service: None = Depends(_verify_service_token),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    return {"content": article.content}


@router.patch("/{article_id}/sync-state")
async def sync_state(
    article_id: int,
    data: SyncStateRequest,
    _service: None = Depends(_verify_service_token),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id, with_for_update=True)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if data.content != article.content:
        article.content = data.content
        await update_readers(article, data.saved_by, content=True)
    await session.commit()
    return {"status": "ok"}


@router.get("/{article_id}/user-role")
async def get_user_role(
    article_id: int,
    user_id: int = Query(...),
    _service: None = Depends(_verify_service_token),
    session: AsyncSession = Depends(get_session),
):
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    if article.author_id == user_id:
        return {"role": "author", "user_id": user_id}

    if role := _get_collaborator_role(article, user_id):
        return {"role": role, "user_id": user_id}

    raise HTTPException(status_code=403, detail="User has no access to this article")


def _slugify(text: str) -> str:
    import re
    import secrets
    import unicodedata

    normalized = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    cleaned = re.sub(r"[^\w\s-]", "", normalized).strip().lower()
    res = re.sub(r"[-\s]+", "-", cleaned)
    if not res:
        res = secrets.token_hex(4)
    return res


def _get_collaborator_role(article: Article, user_id: int) -> str | None:
    roles = {m.role for m in article.collaborators if m.accepted and m.user_id == user_id}
    return "co_author" if "co_author" in roles else "editor" if "editor" in roles else None


def _user_can_edit(article: Article, user: User) -> bool:
    if article.author_id == user.id:
        return True
    return any(m.accepted and m.user_id == user.id and m.role == "co_author" for m in article.collaborators)


def _user_can_access(article: Article, user: User) -> bool:
    if article.author_id == user.id:
        return True
    return any(m.accepted and m.user_id == user.id for m in article.collaborators)
