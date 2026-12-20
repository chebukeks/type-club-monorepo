import hashlib
import json
from datetime import datetime, timedelta, timezone
import secrets
import httpx
import jwt

from fastapi import APIRouter, Depends, HTTPException, Header, Query, Request, Response
from sqlalchemy import func, select, or_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import Article, ArticleLike, CollaborationMember, Notification, User, ProjectArticle, Project
from app.routers.projects import rights
from app.config import settings
from app.rate_limit import limiter
from app.reader import attribute_local_notes, reader_markdown
from app.collab_reload import notify_collab_server_reload
from app.utils import escape_like
from app.routers.auth import authenticate_user, check_scope, get_current_user, get_moderator_user, get_optional_user, get_verified_user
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
    ShareLinkResponse,
    SyncStateRequest,
    TaskStateRequest,
)

router = APIRouter(prefix="/api/articles", tags=["articles"])


def _can_download(article: Article, user: User | None) -> bool:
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
        title=article.title,
        content=article.content if editor else reader_markdown(article.content),
        access_state=article.access_state,
        publication=PublicationOptions(download_roles=article.download_roles, checkbox_mode=article.checkbox_mode),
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
        title=article.title,
        access_state=article.access_state,
        slug=article.slug,
        author_nickname=article.author.nickname,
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
    if not (current_user and current_user.role == "moderator"):
        conditions.append(Article.access_state == "public")
    if q and q.strip():
        conditions.append(Article.title.ilike(f"%{escape_like(q.strip())}%", escape="\\"))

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

    total = (
        await session.execute(select(func.count(Article.id)).where(*filters))
    ).scalar_one()
    result = await session.execute(
        select(Article)
        .where(*filters)
        .order_by(Article.updated_at.desc())
        .offset(offset)
        .limit(size)
    )
    articles = result.scalars().all()
    response.headers["X-Total-Count"] = str(total)

    items = []
    for a in articles:
        my_roles = []
        if a.author_id == current_user.id:
            my_roles.append("author")
        collab_role = collab_role_by_article.get(a.id)
        if collab_role:
            my_roles.append(collab_role)
        items.append(_article_to_list_item(a, my_roles, current_user))
    return items


@router.post("", response_model=ArticleResponse, status_code=201)
async def create_article(
    data: ArticleCreateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:manage")
    slug = data.slug or _slugify(data.title)
    existing = (
        await session.execute(
            select(Article).where(Article.author_id == current_user.id, Article.slug == slug)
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
    is_moderator = current_user and current_user.role == "moderator"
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
    is_moderator = current_user and current_user.role == "moderator"
    is_collab = current_user and _user_can_access(article, current_user)
    if not is_author and not is_moderator and not is_collab and article.access_state not in ("public", "link"):
        raise HTTPException(status_code=403, detail="Access denied")

    author = await session.get(User, article.author_id)
    response = _article_to_response(article, author, current_user, editor=bool(is_collab))
    response.can_rename = await _can_rename(session, article, current_user)
    return response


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
    return {"content": reader_markdown(article.content)}


@router.patch("/{article_id}/task-state", status_code=204)
async def update_task_state(
    article_id: int,
    data: TaskStateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "tasks:write", "articles:write")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if article.checkbox_mode != "document" or (
        article.access_state not in ("public", "link") and not _user_can_access(article, current_user)
    ):
        raise HTTPException(status_code=403, detail="Shared checkboxes are unavailable")

    # Write through the active Yjs document so a checkbox update cannot replace concurrent edits.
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
    if data.title is not None or data.access_state is not None or data.slug is not None or data.publication is not None:
        check_scope(current_user, "articles:manage")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if not _user_can_edit(article, current_user):
        raise HTTPException(status_code=403, detail="Not your article")
    if current_user.id != article.author_id and (
        data.access_state is not None or data.slug is not None or data.publication is not None
    ):
        raise HTTPException(status_code=403, detail="Only the author can publish")

    if article.access_state == "blocked" and data.access_state and data.access_state != "blocked":
        raise HTTPException(status_code=403, detail="Cannot change state of blocked article")

    if data.title is not None and data.title != article.title:
        if not await _can_rename(session, article, current_user):
            raise HTTPException(403, "Cannot rename project article")
        article.title = data.title
    content = data.content if data.content is not None else article.content
    if data.access_state in ("link", "public") or (data.content is not None and article.author_id == current_user.id):
        content = attribute_local_notes(content, current_user.id, current_user.nickname)
    content_updated = content != article.content
    if content_updated:
        article.content = content
    if data.access_state is not None:
        if data.access_state == "public" and article.access_state != "public":
            article.published_at = datetime.now(timezone.utc)
        article.access_state = data.access_state
    if data.publication is not None:
        article.download_roles = data.publication.download_roles
        article.checkbox_mode = data.publication.checkbox_mode
    if data.slug is not None:
        existing = (
            await session.execute(
                select(Article).where(
                    Article.author_id == current_user.id,
                    Article.slug == data.slug,
                    Article.id != article_id,
                )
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

    if data.action == "block":
        article.access_state = "blocked"
    elif data.action == "unblock":
        if article.access_state != "blocked":
            raise HTTPException(status_code=400, detail="Article is not blocked")
        article.access_state = "private"

    await session.commit()
    return ModerateResponse(message=f"Article {data.action}ed")


@router.delete("/{article_id}", status_code=204)
async def delete_article(
    article_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:delete")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    if article.author_id != current_user.id and current_user.role != "moderator":
        raise HTTPException(status_code=403, detail="Not your article")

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
            if current_user and current_user.email_verified and member.user_id == current_user.id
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
):
    article = await session.get(Article, article_id)
    if not article or article.access_state == "blocked":
        raise HTTPException(status_code=404, detail="Article not found")
    if x_guest_token:
        return _guest_identity(article, x_guest_token)
    user = await authenticate_user(f"Bearer {x_user_token or ''}", session)
    await get_verified_user(user)
    check_scope(user, "articles:write")
    role = "author" if article.author_id == user.id else _get_collaborator_role(article, user.id)
    if not role:
        raise HTTPException(status_code=403, detail="User has no access to this article")
    return {"user_id": user.id, "nickname": user.nickname, "role": role}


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
            email_due_at=datetime.now(timezone.utc) if settings.smtp_host else None,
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
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")
    article.content = data.content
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
