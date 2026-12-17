"""Project membership grants ordinary collaboration access, never publication rights."""
import json
from uuid import uuid4
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.replies import previews, reply_target
from app.models import Notification, Article, CollaborationMember, Project, ProjectArticle, ProjectMember, ProjectMessage, User
from app.routers.auth import get_account_user, get_verified_user

router = APIRouter(prefix="/api/projects", tags=["projects"])
DB = Annotated[AsyncSession, Depends(get_session)]


async def verified(user: User = Depends(get_account_user)):
    return await get_verified_user(user)


Account = Annotated[User, Depends(verified)]


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Name(Input):
    name: str = Field(min_length=1, max_length=120)


class Placement(Input):
    folder: str = Field(default="", max_length=320)


class Draft(BaseModel):
    # Keep Markdown whitespace intact (including indentation and trailing spaces).
    title: str = Field(min_length=1, max_length=500)
    folder: str = Field(default="", max_length=320)
    content: str = ""


class Invitation(Input):
    nickname: str = Field(min_length=1, max_length=255)
    role: Literal["co_author", "editor"]


class Message(Input):
    reply_to_id: int | None = Field(default=None, gt=0)
    body: str = Field(min_length=1, max_length=4000)


async def access(db, pid, user, *, owner=False, lock=False, pending=False):
    project = await db.get(Project, pid, with_for_update=lock)
    if project and project.owner_id == user.id:
        return project
    if project and not owner:
        member = await db.get(ProjectMember, (pid, user.id))
        if member and (pending or member.accepted):
            return project
    raise HTTPException(404, "Project unavailable")


async def reconcile(db, pid, article_id=None, user_id=None):
    # Lock in article order, just like individual invitations. Never revoke independent grants.
    query = select(Article.id).join(ProjectArticle).where(ProjectArticle.project_id == pid)
    if article_id is not None:
        query = query.where(Article.id == article_id)
    ids = list(await db.scalars(query.order_by(Article.id).with_for_update()))
    if not ids:
        return
    members = select(ProjectMember).where(ProjectMember.project_id == pid, ProjectMember.accepted.is_(True))
    grants = select(CollaborationMember.article_id, CollaborationMember.user_id).where(
        CollaborationMember.article_id.in_(ids))
    if user_id is not None:
        members = members.where(ProjectMember.user_id == user_id)
        grants = grants.where(CollaborationMember.user_id == user_id)
    existing = set((await db.execute(grants)).all())
    for member in await db.scalars(members):
        for aid in ids:
            if (aid, member.user_id) not in existing:
                db.add(CollaborationMember(article_id=aid, user_id=member.user_id,
                                           role=member.role, accepted=True, source="project"))


@router.get("")
async def projects(db: DB, user: Account):
    items = await db.execute(select(Project.id, Project.name, Project.listed,
        (Project.owner_id == user.id).label("owner"), ProjectMember.accepted, ProjectMember.role,
        User.nickname).join(User, User.id == Project.owner_id).outerjoin(ProjectMember,
        (ProjectMember.project_id == Project.id) & (ProjectMember.user_id == user.id))
        .where((Project.owner_id == user.id) | (ProjectMember.user_id == user.id)).order_by(Project.name))
    return items.mappings().all()


@router.post("")
async def create(data: Name, db: DB, user: Account):
    project = Project(name=data.name, owner_id=user.id)
    db.add(project)
    await db.flush()
    pid = project.id
    await db.commit()
    return {"id": pid}


@router.get("/available")
async def available(db: DB, user: Account):
    rows = await db.execute(select(Article.id, Article.title).where(
        Article.author_id == user.id, Article.access_state != "blocked",
        Article.id.not_in(select(ProjectArticle.article_id))).order_by(Article.title))
    return rows.mappings().all()


async def contents(db, pid, public=False):
    query = select(Article.id, Article.title, Article.slug, User.nickname, ProjectArticle.folder,
                   Article.access_state).join(User, User.id == Article.author_id).join(
        ProjectArticle, Article.id == ProjectArticle.article_id).where(
        ProjectArticle.project_id == pid, Article.access_state != "blocked")
    if public:
        query = query.where(Article.access_state == "public")
    return (await db.execute(query.order_by(ProjectArticle.folder, Article.title))).mappings().all()


@router.get("/{pid}/public")
async def public_project(pid: int, db: DB):
    project = await db.get(Project, pid)
    if not project or not project.listed:
        raise HTTPException(404, "Project unavailable")
    return {"name": project.name, "articles": await contents(db, pid, True)}


@router.get("/{pid}")
async def detail(pid: int, db: DB, user: Account):
    project = await access(db, pid, user)
    members = await db.execute(select(ProjectMember.user_id, User.nickname, ProjectMember.role,
        ProjectMember.accepted).join(User).where(ProjectMember.project_id == pid))
    return {"name": project.name, "listed": project.listed, "articles": await contents(db, pid),
            "members": members.mappings().all()}


@router.post("/{pid}/visibility")
async def visibility(pid: int, listed: bool, db: DB, user: Account):
    project = await access(db, pid, user, owner=True, lock=True)
    project.listed = listed
    await db.commit()
    return True


def folder_path(value: str) -> str:
    return "/".join(part.strip() for part in value.split("/") if part.strip())


@router.post("/{pid}/articles")
async def draft(pid: int, data: Draft, db: DB, user: Account):
    await access(db, pid, user, owner=True, lock=True)
    if not data.title.strip():
        raise HTTPException(422, "Missing title")
    article = Article(author_id=user.id, title=data.title.strip(), content=data.content,
                      slug=uuid4().hex, access_state="private")
    db.add(article)
    await db.flush()
    aid = article.id
    db.add(ProjectArticle(project_id=pid, article_id=aid, folder=folder_path(data.folder)))
    await db.flush()
    await reconcile(db, pid, article_id=aid)
    await db.commit()
    return {"id": aid}


@router.post("/{pid}/articles/{aid}")
async def place(pid: int, aid: int, data: Placement, db: DB, user: Account):
    await access(db, pid, user, owner=True, lock=True)
    if not await db.scalar(select(Article.id).where(Article.id == aid, Article.author_id == user.id,
                                                     Article.access_state != "blocked").with_for_update()):
        raise HTTPException(404, "Article unavailable")
    item = await db.get(ProjectArticle, aid)
    if item and item.project_id != pid:
        raise HTTPException(409, "Already in another project")
    if not item:
        item = ProjectArticle(project_id=pid, article_id=aid)
        db.add(item)
    item.folder = folder_path(data.folder)
    await db.flush()
    await reconcile(db, pid, article_id=aid)
    await db.commit()
    return True


@router.delete("/{pid}/articles/{aid}")
async def remove(pid: int, aid: int, db: DB, user: Account):
    await access(db, pid, user, owner=True, lock=True)
    item = await db.get(ProjectArticle, aid)
    if not item or item.project_id != pid:
        raise HTTPException(404, "Article unavailable")
    await db.execute(delete(CollaborationMember).where(CollaborationMember.article_id == aid,
                                                       CollaborationMember.source == "project"))
    await db.delete(item)
    await db.commit()
    return True


@router.post("/{pid}/members")
async def invite(pid: int, data: Invitation, db: DB, user: Account):
    await access(db, pid, user, owner=True, lock=True)
    uid = await db.scalar(select(User.id).where(User.nickname == data.nickname))
    if not uid or uid == user.id or await db.get(ProjectMember, (pid, uid)):
        raise HTTPException(409, "Cannot invite user")
    db.add(ProjectMember(project_id=pid, user_id=uid, role=data.role))
    await db.commit()
    return True


@router.post("/{pid}/accept")
async def accept(pid: int, db: DB, user: Account):
    await access(db, pid, user, pending=True, lock=True)
    member = await db.get(ProjectMember, (pid, user.id))
    if not member:
        raise HTTPException(404, "Invitation unavailable")
    member.accepted = True
    await db.flush()
    await reconcile(db, pid, user_id=user.id)
    await db.commit()
    return True


@router.delete("/{pid}/members/{uid}")
async def revoke(pid: int, uid: int, db: DB, user: Account):
    await access(db, pid, user, owner=uid != user.id, pending=True, lock=True)
    await db.execute(delete(CollaborationMember).where(CollaborationMember.source == "project",
        CollaborationMember.user_id == uid, CollaborationMember.article_id.in_(
            select(ProjectArticle.article_id).where(ProjectArticle.project_id == pid))))
    await db.execute(delete(ProjectMember).where(ProjectMember.project_id == pid, ProjectMember.user_id == uid))
    await db.commit()
    return True


@router.get("/{pid}/messages")
async def messages(pid: int, db: DB, user: Account, before: int | None = None):
    await access(db, pid, user)
    query = select(ProjectMessage.id, ProjectMessage.reply_to_id, User.nickname, ProjectMessage.body, ProjectMessage.sent_at).join(
        User).where(ProjectMessage.project_id == pid)
    if before is not None:
        query = query.where(ProjectMessage.id < before)
    rows = (await db.execute(query.order_by(ProjectMessage.id.desc()).limit(50))).mappings().all()
    parents = await previews(db, ProjectMessage, ProjectMessage.body, ProjectMessage.project_id == pid,
                             (m.reply_to_id for m in rows))
    return [dict(m, reply_to=parents.get(m.reply_to_id)) for m in rows]


@router.post("/{pid}/messages")
async def send(pid: int, data: Message, db: DB, user: Account):
    project = await access(db, pid, user, lock=data.reply_to_id is not None)
    target = await reply_target(db, ProjectMessage, ProjectMessage.project_id == pid, data.reply_to_id)
    message = ProjectMessage(project_id=pid, user_id=user.id, body=data.body, reply_to_id=data.reply_to_id)
    db.add(message)
    if target is not None and target != user.id:
        member = await db.get(ProjectMember, (pid, target))
        if target == project.owner_id or (member and member.accepted):
            await db.flush()
            db.add(Notification(user_id=target, sender_id=user.id, type="project_reply",
                                data=json.dumps({"project_id": pid, "message_id": message.id,
                                                 "project_name": project.name})))
    await db.commit()
    return True
