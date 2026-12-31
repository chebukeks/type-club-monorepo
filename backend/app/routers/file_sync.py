"""Device-only Markdown exchange. No route here grants publication access."""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, UploadFile, Form
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import raiseload
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.publication import update_readers
from app.models import Article, AuthSession, SyncPart, SyncReceipt, User
from app.routers import projects
from app.models import ProjectArticle, CollaborationMember, FileProposal, SyncActivity, ArticleImage
from app.routers.articles import _verify_service_token
from app.routers.auth import get_verified_user


router = APIRouter(prefix="/api/file-sync", tags=["file-sync"])
DB = Annotated[AsyncSession, Depends(get_session)]


def device(user: User = Depends(get_verified_user)) -> User:
    if not settings.file_sync_enabled:
        raise HTTPException(503, "File sync paused")
    if not getattr(user, "_auth_session_id", None) or getattr(user, "_api_key", None):
        raise HTTPException(403, "Device session required")
    return user


Account = Annotated[User, Depends(device)]


@router.post("/activity")
async def activity(db: DB, user: Account, connections: int = 0):
    if not 0 <= connections <= 10000000:
        raise HTTPException(422, "Invalid connection count")
    await db.merge(SyncActivity(session_id=user._auth_session_id, connections=connections,
                                last_sync=datetime.now(timezone.utc)))
    await db.commit()
    return True


@router.get("/articles/{aid}/images/{name}")
async def cache_image(aid: int, name: str, db: DB, user: Account):
    from base64 import b64encode
    from pathlib import Path
    from asyncio import to_thread
    article, _ = await accessible(db, aid, user.id)
    image = await db.scalar(select(ArticleImage).where(ArticleImage.article_id == aid, ArticleImage.filename == name))
    if (not image or image.url not in article.content or image.file_size > 10 * 1024 * 1024 or
            image.mime_type not in {"image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"}):
        raise HTTPException(404, "Image unavailable")
    try:
        content = await to_thread(Path(image.file_path).read_bytes)
    except OSError:
        raise HTTPException(404, "Image unavailable") from None
    return {"src": f"data:{image.mime_type};base64," + b64encode(content).decode("ascii")}


class ProjectPlacement(BaseModel):
    project: int = Field(gt=0)
    folder: str = Field(default="", max_length=320)
    document_name: str | None = Field(default=None, max_length=255, pattern=r"^[^/\\]+$")


async def project_guard(db, user, placement: ProjectPlacement | None, aid: int | None):
    if not placement:
        return None
    if not settings.project_sync_enabled:
        raise HTTPException(503, "Project sync paused")
    project = await projects.access(db, placement.project, user, lock=True,
                                    permission="create_articles" if aid is None else None)
    if aid is not None:
        assigned = await db.get(ProjectArticle, aid)
        if not assigned or assigned.project_id != project.id or assigned.folder != placement.folder:
            raise HTTPException(409, "Project placement changed")
    return project


class CreateDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    title: str = Field(min_length=1, max_length=500)
    content: str
    placement: ProjectPlacement | None = None


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def outcome(receipt: SyncReceipt, request_hash: str):
    if receipt.request_hash != request_hash:
        raise HTTPException(409, "Operation ID already used")
    return {"article_id": receipt.article_id, "revision": receipt.revision}


async def owned(db: AsyncSession, aid: int, uid: int):
    article = await db.scalar(select(Article).options(raiseload("*")).where(
        Article.id == aid, Article.author_id == uid, Article.access_state != "blocked"))
    if not article:
        raise HTTPException(404, "Article unavailable")
    return article


Role = Literal["author", "co_author", "editor"]


async def accessible(db, aid: int, uid: int, expected: Role | None = None, lock=False):
    query = select(Article).options(raiseload("*")).where(Article.id == aid, Article.access_state != "blocked")
    article = await db.scalar(query.with_for_update() if lock else query)
    if not article:
        raise HTTPException(404, "Article unavailable")
    role = "author"
    if article.author_id != uid:
        grants = select(CollaborationMember.role).where(
            CollaborationMember.article_id == aid, CollaborationMember.user_id == uid, CollaborationMember.accepted)
        roles = set(await db.scalars(grants.with_for_update() if lock else grants))
        role = "co_author" if "co_author" in roles else "editor" if "editor" in roles else None
        if not settings.participant_sync_enabled or not role or role not in article.download_roles:
            raise HTTPException(403, "Offline access not permitted")
    if expected and expected != role:
        raise HTTPException(403, "Role changed")
    return article, role


@router.post("/articles/{aid}/images")
async def upload(aid: int, db: DB, user: Account, file: UploadFile, role: Role = Form(...),
                 placement: str | None = Form(None)):
    from app.routers.images import read_image, detect_mime_type, save_image_record
    content = await read_image(file, db)
    if placement:
        try:
            target = ProjectPlacement.model_validate_json(placement)
        except ValueError:
            raise HTTPException(422, "Invalid placement") from None
        await project_guard(db, user, target, aid)
    await accessible(db, aid, user.id, role, lock=True)
    mime = detect_mime_type(content)
    if mime not in {"image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"}:
        raise HTTPException(422, "Unsupported image")
    image = await save_image_record(aid, user.id, "image", mime, content, db)
    return {"url": image.url}


@router.get("/articles/{aid}")
async def read(aid: int, db: DB, user: Account, project: int | None = None, folder: str = ""):
    if project is not None:
        if project <= 0 or len(folder) > 320:
            raise HTTPException(422, "Invalid placement")
        await project_guard(db, user, ProjectPlacement(project=project, folder=folder), aid)
    everywhere = await db.scalar(select(Article.delete_everywhere).where(
        Article.id == aid, Article.author_id == user.id, Article.deleted_at.is_not(None),
    ).execution_options(include_trashed=True))
    if everywhere:
        raise HTTPException(410, "Removal requested on all devices")
    article, role = await accessible(db, aid, user.id)
    return {"article_id": aid, "title": article.title, "content": article.content, "role": role,
            "revision": digest(article.content)}


@router.post("/articles")
async def create(data: CreateDraft, db: DB, user: Account):
    op = str(data.operation_id)
    fingerprint = digest("create:" + data.model_dump_json(exclude_none=True))
    # Serialize duplicate creation across workers before allocating an ID.
    await db.scalar(select(User.id).where(User.id == user.id).with_for_update())
    receipt = await db.get(SyncReceipt, (user.id, op))
    if receipt:
        await owned(db, receipt.article_id, user.id)
        await project_guard(db, user, data.placement, receipt.article_id)
        return outcome(receipt, fingerprint)
    project = await project_guard(db, user, data.placement, None)
    article = Article(author_id=user.id, title=data.title, content=data.content,
                      access_state="private", slug="draft-" + secrets.token_hex(12))
    db.add(article)
    await db.flush()
    if project:
        folder = await projects.destination(db, project, user, data.placement.folder)
        db.add(ProjectArticle(project_id=project.id, article_id=article.id, folder=folder,
                              board_stage=projects.columns(project)[0]["id"],
                              document_name=data.placement.document_name))
        await db.flush()
        await projects.reconcile(db, project, article_id=article.id)
    receipt = SyncReceipt(user_id=user.id, operation_id=op, request_hash=fingerprint,
                          article_id=article.id, revision=digest(article.content))
    db.add(receipt)
    result = outcome(receipt, fingerprint)
    await db.commit()
    return result


class Move(ProjectPlacement):
    role: Role = "author"
    previous: str = Field(max_length=320)


@router.post("/articles/{aid}/move")
async def move(aid: int, data: Move, db: DB, user: Account):
    if not settings.project_sync_enabled:
        raise HTTPException(503, "Project sync paused")
    await accessible(db, aid, user.id, data.role)
    await projects.access(db, data.project, user, permission="manage_articles", lock=True)
    placement = await db.get(ProjectArticle, aid)
    if not placement or placement.project_id != data.project or placement.folder not in (data.previous, data.folder):
        raise HTTPException(409, "Project placement changed")
    placement.document_name = data.document_name
    if placement.folder == data.folder:
        await db.commit()
        return True
    return await projects.place(data.project, aid, projects.Placement(folder=data.folder), db, user)


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Role = "author"
    proposal_id: UUID | None = None
    operation_id: UUID
    expected: str = Field(pattern=r"^[a-f0-9]{64}$")
    content: str
    placement: ProjectPlacement | None = None

    def fingerprint(self, aid: int):
        return digest(f"replace:{aid}:" + self.model_dump_json(exclude_none=True))


class Commit(BaseModel):
    user_id: int
    session_id: str
    change: Change


@router.post("/articles/{aid}")
async def replace(aid: int, data: Change, db: DB, user: Account):
    uid = user.id
    await project_guard(db, user, data.placement, aid)
    if data.role == "editor":
        return await propose(db, aid, uid, data)
    await accessible(db, aid, uid, data.role)
    receipt = await db.get(SyncReceipt, (uid, str(data.operation_id)))
    if receipt:
        return outcome(receipt, data.fingerprint(aid))
    payload = Commit(user_id=uid, session_id=user._auth_session_id, change=data)
    # Release the connection before the room calls back, even with a small pool.
    await db.commit()
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                settings.collab_internal_url.rstrip("/") + f"/internal/file-sync/{aid}",
                headers={"Authorization": f"Bearer {settings.service_token}"},
                json=payload.model_dump(mode="json"),
            )
    except httpx.RequestError:
        raise HTTPException(503, "Delivery not confirmed") from None
    if response.status_code in (401, 403, 404, 409, 413, 422, 423):
        raise HTTPException(response.status_code, "File change not applied")
    if response.status_code != 200:
        raise HTTPException(503, "Delivery not confirmed")
    return response.json()


class Part(BaseModel):
    article: int | None = None
    role: Role = "author"
    placement: ProjectPlacement | None = None
    position: int = Field(ge=0, lt=512)
    content: str = Field(min_length=1, max_length=196608)


class Finalize(BaseModel):
    role: Role = "author"
    placement: ProjectPlacement | None = None
    count: int = Field(ge=1, le=512)
    checksum: str = Field(pattern=r"^[a-f0-9]{64}$")
    title: str | None = Field(default=None, min_length=1, max_length=500)
    article: int | None = None
    expected: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


def parts(uid: int, op: UUID):
    return (SyncPart.user_id == uid, SyncPart.operation_id == str(op))


@router.get("/transfers/{op}")
async def received(op: UUID, db: DB, user: Account):
    return list(await db.scalars(select(SyncPart.position).where(*parts(user.id, op))))


@router.post("/transfers/{op}")
async def stage(op: UUID, part: Part, db: DB, user: Account):
    await project_guard(db, user, part.placement, part.article)
    if part.article:
        await accessible(db, part.article, user.id, part.role)
    await db.scalar(select(User.id).where(User.id == user.id).with_for_update())
    old = await db.get(SyncPart, (user.id, str(op), part.position))
    if old:
        if old.content != part.content:
            raise HTTPException(409, "Transfer part changed")
        return True
    # Bound temporary storage per account. Unfinished transfers expire.
    count = await db.scalar(select(func.count()).select_from(SyncPart).where(SyncPart.user_id == user.id))
    if count >= 1024:
        raise HTTPException(413, "Temporary storage full")
    db.add(SyncPart(user_id=user.id, operation_id=str(op), position=part.position, content=part.content))
    await db.commit()
    return True


@router.post("/transfers/{op}/finish")
async def finish(op: UUID, data: Finalize, db: DB, user: Account):
    rows = (await db.execute(select(SyncPart.position, SyncPart.content).where(
        *parts(user.id, op)).order_by(SyncPart.position))).all()
    if [row.position for row in rows] != list(range(data.count)):
        raise HTTPException(425, "Incomplete transfer")
    text = "".join(row.content for row in rows)
    if digest(text) != data.checksum:
        raise HTTPException(422, "Transfer checksum mismatch")
    if data.article and data.expected:
        change = Change(operation_id=op, expected=data.expected, content=text, placement=data.placement, role=data.role)
        result = await replace(data.article, change, db, user)
    elif data.article is None and data.title:
        result = await create(CreateDraft(operation_id=op, title=data.title, content=text, placement=data.placement), db, user)
    else:
        raise HTTPException(422, "Missing destination")
    await db.execute(delete(SyncPart).where(*parts(user.id, op)))
    await db.commit()
    return result


async def purge_transfers(db: AsyncSession):
    await db.execute(delete(SyncPart).where(SyncPart.created_at < datetime.now(timezone.utc) - timedelta(days=1)))
    await db.commit()


@router.post("/internal/commit/{aid}", dependencies=[Depends(_verify_service_token)])
async def commit_change(aid: int, data: Commit, db: DB):
    """Atomic visibility boundary for both idle documents and active rooms."""
    if not settings.file_sync_enabled:
        raise HTTPException(503, "File sync paused")
    uid = data.user_id
    valid = await db.scalar(select(AuthSession.id).where(
        AuthSession.id == data.session_id, AuthSession.user_id == uid,
        AuthSession.revoked_at.is_(None), AuthSession.expires_at > datetime.now(timezone.utc),
    ).with_for_update())
    if not valid:
        raise HTTPException(401, "Session expired")
    user = await db.scalar(select(User).where(User.id == uid).with_for_update())
    await project_guard(db, user, data.change.placement, aid)
    change = data.change
    if change.role == "editor":
        raise HTTPException(403, "Suggestions only")
    article, _ = await accessible(db, aid, uid, change.role, lock=True)
    op = str(change.operation_id)
    fingerprint = change.fingerprint(aid)
    receipt = await db.get(SyncReceipt, (uid, op))
    if receipt:
        return {**outcome(receipt, fingerprint), "replayed": True}
    if digest(article.content) != change.expected:
        raise HTTPException(409, "Article changed")
    if change.proposal_id:
        proposal = await db.get(FileProposal, str(change.proposal_id), with_for_update=True)
        if (article.author_id != uid or not proposal or proposal.article_id != aid or
                proposal.status != "pending" or proposal.proposed != change.content or
                proposal.original != article.content):
            raise HTTPException(409, "Proposal changed")
        proposal.status = "accepted"
    article.content = change.content
    await update_readers(article, uid, content=True)
    receipt = SyncReceipt(user_id=uid, operation_id=op, request_hash=fingerprint,
                          article_id=aid, revision=digest(change.content))
    db.add(receipt)
    result = outcome(receipt, fingerprint)
    await db.commit()
    return result


async def propose(db, aid, uid, data):
    article, _ = await accessible(db, aid, uid, "editor", lock=True)
    op = str(data.operation_id)
    fingerprint = data.fingerprint(aid)
    receipt = await db.get(SyncReceipt, (uid, op))
    if receipt:
        return {**outcome(receipt, fingerprint), "proposal": op}
    if digest(article.content) != data.expected or await db.get(FileProposal, op):
        raise HTTPException(409, "Review the latest draft")
    db.add(FileProposal(id=op, article_id=aid, user_id=uid, original=article.content, proposed=data.content))
    db.add(SyncReceipt(user_id=uid, operation_id=op, request_hash=fingerprint, article_id=aid, revision=data.expected))
    await db.commit()
    return {"article_id": aid, "revision": data.expected, "proposal": op}


@router.get("/articles/{aid}/proposals")
async def proposals(aid: int, db: DB, user: Account):
    await owned(db, aid, user.id)
    rows = await db.execute(select(FileProposal.id, FileProposal.original, FileProposal.proposed, User.nickname)
                            .join(User, FileProposal.user_id == User.id)
                            .where(FileProposal.article_id == aid, FileProposal.status == "pending")
                            .order_by(FileProposal.created_at))
    return rows.mappings().all()


@router.get("/articles/{aid}/proposals/{pid}")
async def proposal_status(aid: int, pid: UUID, db: DB, user: Account):
    await accessible(db, aid, user.id)
    row = await db.get(FileProposal, str(pid))
    if not row or row.article_id != aid or row.user_id != user.id:
        raise HTTPException(404, "Proposal unavailable")
    return {"status": row.status}


@router.post("/articles/{aid}/proposals/{pid}/{choice}")
async def decide(aid: int, pid: UUID, choice: Literal["accept", "reject"], db: DB, user: Account):
    await owned(db, aid, user.id)
    row = await db.get(FileProposal, str(pid), with_for_update=True)
    if not row or row.article_id != aid or row.status != "pending":
        raise HTTPException(409, "Proposal unavailable")
    if choice == "reject":
        row.status = "rejected"
        await db.commit()
        return True
    change = Change(operation_id=uuid4(), proposal_id=pid, content=row.proposed, expected=digest(row.original))
    return await replace(aid, change, db, user)
