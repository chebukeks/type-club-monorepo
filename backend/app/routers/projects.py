"""Project roles govern editing. Administrative permissions are independent."""
from datetime import datetime, timezone
from secrets import token_urlsafe
import json
from uuid import uuid4
from typing import Annotated, Literal, get_args

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import smtp
from app import request_policy
from app.instance import check_publication
from app.article_cover import cover_url
from app.database import get_session
from app.config import settings as config
from app.reader import attribute_local_notes
from app.publication import capture, reader_title_sql, update_readers
from app.collab_reload import notify_collab_server_reload
from app.replies import previews, reply_target
from app.models import Review, Notification, Article, CollaborationMember, Project, ProjectArticle, ProjectChatRead, ProjectLink, ProjectMember, ProjectMessage, User
from app.routers.auth import has_scope, check_scope, get_account_user, get_verified_user, get_optional_user

router = APIRouter(prefix="/api/projects", tags=["projects"])
DB = Annotated[AsyncSession, Depends(get_session)]


async def verified(user: User = Depends(get_account_user)):
    return await get_verified_user(user)


Account = Annotated[User, Depends(verified)]


def scoped(*scopes: str):
    async def authorize(user: User = Depends(get_verified_user)):
        for scope in scopes:
            check_scope(user, scope)
        return user
    return authorize


ProjectReader = Annotated[User, Depends(scoped("projects:read"))]
BoardMover = Annotated[User, Depends(scoped("projects:read", "board:read", "board:move"))]
ProjectWriter = Annotated[User, Depends(scoped("projects:write"))]
ProjectContributor = Annotated[User, Depends(scoped("projects:write", "articles:manage"))]
ProjectInviter = Annotated[User, Depends(scoped("projects:invite"))]
ChatReader = Annotated[User, Depends(scoped("chat:read"))]
ChatSender = Annotated[User, Depends(scoped("chat:send"))]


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


Role = Literal["co_author", "editor"]
Permission = Literal["create_articles", "create_folders", "manage_articles", "manage_folders", "invite", "manage_members",
                     "board_read", "board_move", "board_archive", "board_restore",
                     "board_add_column", "board_rename_column", "board_delete_column"]
Stage = Annotated[str, Field(min_length=1, max_length=16, pattern="^[a-z0-9_]+$")]


def columns(project: Project):
    # Unnamed built-ins retain their localized label until explicitly renamed.
    return project.board_columns or [{"id": key, "name": None} for key in ("idea", "writing", "review", "ready")]


class ColumnName(Input):
    name: str = Field(min_length=1, max_length=48)


class RenameColumn(ColumnName):
    expected: str | None


class RemoveColumn(Input):
    expected: str | None
    destination: Stage | None = None


class ArchiveChange(Input):
    expected: Stage
    archived: bool


class StageChange(Input):
    expected: Stage
    stage: Stage


class Membership(Input):
    role: Role
    permissions: set[Permission]


class Metadata(Input):
    title: str = Field(min_length=1, max_length=500)
    access_state: Literal["private", "link", "public"]


class Folder(Input):
    path: str = Field(min_length=1, max_length=320)
    name: str | None = Field(default=None, min_length=1, max_length=320, pattern="^[^/]+$")


class Invitation(Input):
    nickname: str = Field(min_length=1, max_length=255)
    role: Role


class Message(Input):
    reply_to_id: int | None = Field(default=None, gt=0)
    body: str = Field(min_length=1, max_length=4000)


async def access(db, pid, user, *, owner=False, permission=None, lock=False, pending=False):
    project = await db.get(Project, pid, with_for_update=lock)
    if project and project.owner_id == user.id:
        return project
    if project and not owner:
        member = await db.get(ProjectMember, (pid, user.id))
        if member and (pending or member.accepted):
            if permission and permission not in member.permissions:
                raise HTTPException(403, "Missing project permission")
            return project
    raise HTTPException(404, "Project unavailable")


async def rights(db, project, user):
    if user.id == project.owner_id:
        return set(get_args(Permission))
    member = await db.get(ProjectMember, (project.id, user.id))
    return set(member.permissions) if member and member.accepted else set()


async def reconcile(db, project, article_id=None, user_id=None):
    # Keep direct invitations separate so leaving the project restores their exact scope.
    query = select(Article.id, Article.author_id).join(ProjectArticle).where(ProjectArticle.project_id == project.id)
    if article_id is not None:
        query = query.where(Article.id == article_id)
    authors = dict((await db.execute(query.order_by(Article.id).with_for_update())).all())
    if not authors:
        return
    members = select(ProjectMember).where(ProjectMember.project_id == project.id, ProjectMember.accepted.is_(True))
    grants = select(CollaborationMember).where(CollaborationMember.article_id.in_(authors.keys()),
                                                CollaborationMember.source == "project")
    if user_id is not None:
        members = members.where(ProjectMember.user_id == user_id)
        grants = grants.where(CollaborationMember.user_id == user_id)
    existing = {(g.article_id, g.user_id): g for g in await db.scalars(grants)}
    roles = {m.user_id: m.role for m in await db.scalars(members)}
    if user_id is None:
        roles[project.owner_id] = "co_author"
    for uid, role in roles.items():
        for aid, author in authors.items():
            if author == uid:
                continue
            if grant := existing.get((aid, uid)):
                grant.role = role
            else:
                db.add(CollaborationMember(article_id=aid, user_id=uid, role=role, accepted=True, source="project"))


@router.get("")
async def projects(db: DB, user: ProjectReader, tree: bool = False):
    query = (select(Project.id, Project.name, Project.listed,
        (Project.owner_id == user.id).label("owner"), ProjectMember.accepted, ProjectMember.role,
        User.nickname).join(User, User.id == Project.owner_id).outerjoin(ProjectMember,
        (ProjectMember.project_id == Project.id) & (ProjectMember.user_id == user.id))
        .where((Project.owner_id == user.id) | (ProjectMember.user_id == user.id)).order_by(Project.name))
    if tree:
        query = query.add_columns(ProjectMember.permissions)
    items = await db.execute(query)
    rows = items.mappings().all()
    if not tree:
        return rows
    # Invitations expose only the project name and role until acceptance.
    result = [dict(row) for row in rows]
    joined = {row["id"]: row for row in result if row["owner"] or row["accepted"]}
    for row in result:
        if row["owner"]:
            row["permissions"] = list(get_args(Permission))
        elif not row["accepted"]:
            row.pop("permissions")
    if joined:
        for pid, folders in await db.execute(select(Project.id, Project.folders).where(Project.id.in_(joined))):
            joined[pid].update(folders=folders or [], articles=[])
        documents = await db.execute(select(ProjectArticle.project_id, ProjectArticle.folder,
            Article.id, Article.title, Article.slug, Article.author_id, Article.access_state,
            Article.download_roles, Article.created_at, Article.updated_at,
            User.nickname.label("author_nickname")).select_from(ProjectArticle)
            .join(Article, Article.id == ProjectArticle.article_id).join(User, User.id == Article.author_id)
            .where(ProjectArticle.project_id.in_(joined), Article.access_state != "blocked")
            .order_by(Article.title))
        grants = await db.execute(select(CollaborationMember.article_id, CollaborationMember.role)
            .join(ProjectArticle, ProjectArticle.article_id == CollaborationMember.article_id)
            .where(ProjectArticle.project_id.in_(joined), CollaborationMember.accepted,
                   CollaborationMember.user_id == user.id))
        roles: dict[int, set[str]] = {}
        for aid, role in grants:
            roles.setdefault(aid, set()).add(role)
        for doc in documents.mappings():
            item = dict(doc)
            allowed = item.pop("download_roles")
            own = item["author_id"] == user.id
            assigned = roles.get(item["id"], set())
            item["my_roles"] = ["author"] if own else sorted(assigned)
            effective = "co_author" if "co_author" in assigned else "editor" if "editor" in assigned else None
            item["can_download"] = request_policy.exports_enabled.get() and (own or bool(effective and effective in allowed))
            joined[item["project_id"]]["articles"].append(item)
    return result


@router.post("")
async def create(data: Name, db: DB, user: ProjectWriter):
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


async def contents(db, pid, public=False, include_links=False, uid=None, board=False, covers=False):
    title = reader_title_sql() if public else Article.title
    query = select(Article.id, Article.author_id, title.label("title"), Article.slug, User.nickname, ProjectArticle.folder,
                   Article.access_state).join(User, User.id == Article.author_id).join(
        ProjectArticle, Article.id == ProjectArticle.article_id).where(
        ProjectArticle.project_id == pid, Article.access_state != "blocked")
    if public:
        query = query.where(Article.access_state.in_(["public", "link"] if include_links else ["public"]))
    else:
        query = query.add_columns(ProjectArticle.document_name, Article.updated_at)
        if board:
            query = query.add_columns(ProjectArticle.board_stage, ProjectArticle.board_archived)
    if not public and uid:
        if covers:
            query = query.add_columns(reader_title_sql().label("reader_title"),
                                      # Concatenation forces a fresh in-memory datum. PostgreSQL 16.12
                                      # rejects substr() on a toasted value when the prefix slice cuts
                                      # a multibyte character (invalid UTF-8 in pg_mblen_with_len).
                                      func.substr(Article.published_content.concat(""), 1, 4096).label("opening"))
        if config.participant_sync_enabled:
            query = query.add_columns(Article.download_roles)
        grants = await db.execute(select(CollaborationMember.article_id, CollaborationMember.role)
                                  .join(ProjectArticle, ProjectArticle.article_id == CollaborationMember.article_id)
                                  .where(ProjectArticle.project_id == pid, CollaborationMember.accepted,
                                         CollaborationMember.user_id == uid))
        roles = {}
        for aid, role in grants:
            if roles.get(aid) != "co_author":
                roles[aid] = role
        rows = (await db.execute(query.order_by(ProjectArticle.folder, title))).mappings()
        result = []
        for row in rows:
            item = dict(row)
            opening = item.pop("opening", None)
            if opening and item["access_state"] in ("link", "public"):
                item["cover_url"] = cover_url(opening)
            allowed = item.pop("download_roles", [])
            role = roles.get(item["id"])
            item["my_role"] = "author" if item["author_id"] == uid else role
            if not request_policy.exports_enabled.get():
                item["can_download"] = False
            elif role in ("co_author", "editor") and role in allowed:
                item["sync_role"] = role
            result.append(item)
        return result
    return (await db.execute(query.order_by(ProjectArticle.folder, title))).mappings().all()


@router.get("/{token}/public")
async def public_project(token: str, db: DB):
    project = await db.scalar(select(Project).where(
        Project.reader_token == token, Project.listed, Project.deleted_at.is_(None)
    )) if len(token) == 32 else None
    if not project:
        raise HTTPException(404, "Project unavailable")
    return {"name": project.name, "articles": await contents(db, project.id, True, project.include_links)}


@router.post("/{pid}/links/{role}")
async def generate_link(pid: int, role: Role, db: DB, user: Account):
    await access(db, pid, user, permission="invite", lock=True)
    token = token_urlsafe(32)
    await db.merge(ProjectLink(project_id=pid, role=role, token=token))
    await db.commit()
    return {"token": token}


@router.delete("/{pid}/links/{role}")
async def revoke_link(pid: int, role: Role, db: DB, user: Account):
    await access(db, pid, user, permission="invite", lock=True)
    await db.execute(delete(ProjectLink).where(ProjectLink.project_id == pid, ProjectLink.role == role))
    await db.commit()
    return True


async def shared(db, token, lock=False):
    query = select(Project, ProjectLink.role, User.nickname).join(ProjectLink, ProjectLink.project_id == Project.id).join(
        User, User.id == Project.owner_id).where(ProjectLink.token == token)
    row = (await db.execute(query.with_for_update(of=(Project, ProjectLink)) if lock else query)).first()
    if not row:
        raise HTTPException(404, "Invitation unavailable")
    return row


@router.get("/shared/{token}")
async def preview_link(token: str, db: DB, user: User | None = Depends(get_optional_user)):
    project, role, nickname = await shared(db, token)
    member = await db.get(ProjectMember, (project.id, user.id)) if user else None
    return {"project_id": project.id, "name": project.name, "nickname": nickname,
            "role": member.role if member else role,
            "already_joined": bool(user and (project.owner_id == user.id or (member and member.accepted)))}


@router.post("/shared/{token}/join")
async def join_link(token: str, db: DB, user: Account):
    project, role, _ = await shared(db, token, True)
    if user.id != project.owner_id:
        member = await db.get(ProjectMember, (project.id, user.id))
        if not member:
            member = ProjectMember(project_id=project.id, user_id=user.id, role=role)
            db.add(member)
        member.accepted = True
        member.email_due_at = None
        await db.flush()
        await reconcile(db, project, user_id=user.id)
    await db.commit()
    return True


@router.get("/{pid}")
async def detail(pid: int, db: DB, user: ProjectReader):
    project = await access(db, pid, user)
    members = await db.execute(select(ProjectMember.user_id, User.nickname, ProjectMember.role,
        ProjectMember.accepted, ProjectMember.permissions).join(User).where(ProjectMember.project_id == pid))
    permissions = await rights(db, project, user)
    links = {}
    if "invite" in permissions and getattr(user, "_api_key", None) is None:
        links = dict((await db.execute(select(ProjectLink.role, ProjectLink.token).where(ProjectLink.project_id == pid))).all())
    board = "board_read" in permissions and has_scope(user, "board:read")
    return {"name": project.name, "listed": project.listed, "include_links": project.include_links,
            **({"reader_token": project.reader_token} if project.listed and getattr(user, "_api_key", None) is None else {}),
            **({"board_columns": columns(project)} if board else {}),
            "owner_nickname": await db.scalar(select(User.nickname).where(User.id == project.owner_id)),
            "folders": project.folders, "permissions": permissions, "links": links,
            "articles": await contents(db, pid, uid=user.id,
                                       board=board,
                                       covers=getattr(user, "_api_key", None) is None),
            "members": members.mappings().all()}


@router.patch("/{pid}/articles/{aid}/stage")
async def move_card(pid: int, aid: int, data: StageChange, db: DB, user: BoardMover):
    project = await board_access(db, pid, user, "board_move")
    if data.stage not in {c["id"] for c in columns(project)}:
        raise HTTPException(409, "Unknown board column")
    item = await board_card(db, pid, aid, data.expected)
    if item.board_archived:
        raise HTTPException(409, "Restore this card before moving it")
    item.board_stage = data.stage
    await db.commit()
    return {"board_stage": data.stage}


async def board_access(db, pid, user, permission):
    project = await access(db, pid, user, permission=permission, lock=True)
    if "board_read" not in await rights(db, project, user):
        raise HTTPException(403, "Board access required")
    return project


async def board_card(db, pid, aid, expected):
    item = await db.scalar(select(ProjectArticle).join(Article).where(
        ProjectArticle.project_id == pid, ProjectArticle.article_id == aid,
        Article.access_state != "blocked").with_for_update(of=ProjectArticle))
    if not item:
        raise HTTPException(404, "Article unavailable")
    if item.board_stage != expected:
        raise HTTPException(409, "Card moved. Refresh the board.")
    return item


@router.patch("/{pid}/articles/{aid}/archive")
async def archive_card(pid: int, aid: int, data: ArchiveChange, db: DB, user: Account):
    await board_access(db, pid, user, "board_archive" if data.archived else "board_restore")
    item = await board_card(db, pid, aid, data.expected)
    item.board_archived = data.archived
    await db.commit()
    return {"board_archived": data.archived}


def column_index(items, key, expected):
    for i, column in enumerate(items):
        if column["id"] == key and column["name"] == expected:
            return i
    raise HTTPException(409, "Board column changed")


def unique_name(items, name, exclude=None):
    if any(c["id"] != exclude and (c["name"] or c["id"]).casefold() == name.casefold() for c in items):
        raise HTTPException(409, "Column already exists")


@router.post("/{pid}/columns", status_code=201)
async def add_column(pid: int, data: ColumnName, db: DB, user: Account):
    project = await board_access(db, pid, user, "board_add_column")
    items = columns(project)
    unique_name(items, data.name)
    column = {"id": uuid4().hex[:16], "name": data.name}
    project.board_columns = [*items, column]
    await db.commit()
    return column


@router.patch("/{pid}/columns/{key}")
async def rename_column(pid: int, key: Stage, data: RenameColumn, db: DB, user: Account):
    project = await board_access(db, pid, user, "board_rename_column")
    items = columns(project)
    index = column_index(items, key, data.expected)
    unique_name(items, data.name, key)
    column = {"id": key, "name": data.name}
    project.board_columns = [*items[:index], column, *items[index + 1:]]
    await db.commit()
    return column


@router.post("/{pid}/columns/{key}/remove")
async def remove_column(pid: int, key: Stage, data: RemoveColumn, db: DB, user: Account):
    project = await board_access(db, pid, user, "board_delete_column")
    items = columns(project)
    column_index(items, key, data.expected)
    remaining = [c for c in items if c["id"] != key]
    if not remaining:
        raise HTTPException(409, "The board must have at least one column")
    affected = (ProjectArticle.project_id == pid, ProjectArticle.board_stage == key)
    if await db.scalar(select(ProjectArticle.article_id).where(*affected).limit(1)):
        if "board_move" not in await rights(db, project, user):
            raise HTTPException(403, "Moving cards requires permission")
        if data.destination not in {c["id"] for c in remaining}:
            raise HTTPException(409, "Choose a destination for all cards")
        # Update archived and trashed cards too, so restores always have a valid stage.
        await db.execute(update(ProjectArticle).where(*affected).values(board_stage=data.destination))
    project.board_columns = remaining
    await db.commit()
    return True


@router.post("/{pid}/visibility")
async def visibility(pid: int, listed: bool, db: DB, user: Account, include_links: bool | None = None):
    project = await access(db, pid, user, owner=True, lock=True)
    project.listed = listed
    if not listed:
        project.reader_token = None
    elif not project.reader_token:
        project.reader_token = token_urlsafe(24)
    if include_links is not None:
        project.include_links = include_links
    await db.commit()
    return True


@router.post("/{pid}/reader-link")
async def rotate_reader_link(pid: int, db: DB, user: Account):
    project = await access(db, pid, user, owner=True, lock=True)
    if not project.listed or project.deleted_at:
        raise HTTPException(404, "Project unavailable")
    project.reader_token = token_urlsafe(24)
    await db.commit()
    return {"reader_token": project.reader_token}


def folder_path(value: str) -> str:
    return "/".join(part.strip() for part in value.split("/") if part.strip())


def paths(folder):
    parts = folder.split("/")
    return {"/".join(parts[:i]) for i in range(1, len(parts) + 1)} if folder else set()


async def folders(db, project):
    result = set(project.folders)
    for folder in await db.scalars(select(ProjectArticle.folder).where(ProjectArticle.project_id == project.id).distinct()):
        result.update(paths(folder))
    return result


async def destination(db, project, user, value):
    folder = folder_path(value)
    if folder:
        known = await folders(db, project)
        if folder not in known and "create_folders" not in await rights(db, project, user):
            raise HTTPException(403, "Cannot create folders")
        project.folders = sorted(known | paths(folder))
    return folder


@router.post("/{pid}/folders")
async def create_folder(pid: int, data: Placement, db: DB, user: ProjectWriter):
    project = await access(db, pid, user, permission="create_folders", lock=True)
    folder = folder_path(data.folder)
    known = await folders(db, project)
    if not folder or folder in known:
        raise HTTPException(409, "Invalid folder")
    project.folders = sorted(known | paths(folder))
    await db.commit()
    return True


@router.post("/{pid}/folders/change")
async def change_folder(pid: int, data: Folder, db: DB, user: Account):
    project = await access(db, pid, user, permission="manage_folders", lock=True)
    known = await folders(db, project)
    if data.path not in known:
        raise HTTPException(404, "Folder unavailable")
    parent = data.path.rpartition("/")[0]
    target = folder_path(parent + "/" + (data.name or ""))

    def moved(path):
        return folder_path(target + path[len(data.path):])

    affected = {f for f in known if f == data.path or f.startswith(data.path + "/")}
    new = {moved(f) for f in affected if data.name or f != data.path}
    if new & (known - affected) or any(len(f) > 320 for f in new):
        raise HTTPException(409, "Folder conflict")
    project.folders = sorted((known - affected) | new)
    for item in await db.scalars(select(ProjectArticle).where(ProjectArticle.project_id == pid)):
        if item.folder in affected:
            item.folder = moved(item.folder)
    await db.commit()
    return True


@router.post("/{pid}/articles/{aid}/settings")
async def settings(pid: int, aid: int, data: Metadata, db: DB, user: Account):
    await access(db, pid, user, permission="manage_articles", lock=True)
    article = await db.scalar(select(Article).join(ProjectArticle).where(
        ProjectArticle.project_id == pid, Article.id == aid, Article.access_state != "blocked").with_for_update(of=Article))
    if not article:
        raise HTTPException(404, "Article unavailable")
    if article.author_id != user.id and article.access_state != data.access_state:
        raise HTTPException(403, "Only the author can change article visibility")
    await check_publication(db, user, data.access_state, article.access_state)
    renamed = article.title != data.title
    article.title = data.title
    if data.access_state == "public" and article.access_state != "public":
        article.published_at = datetime.now(timezone.utc)
    if article.access_state != data.access_state and request_policy.review_required.get():
        await db.execute(delete(Review).where(Review.article_id == aid))
    article.access_state = data.access_state
    updated = None
    if article.author_id == user.id and data.access_state in ("link", "public"):
        content = attribute_local_notes(article.content, user.id, user.nickname)
        if content != article.content:
            article.content = updated = content
        if article.published_content is None:
            capture(article, article.title, article.content)
        elif renamed:
            await update_readers(article, user.id, title=True)
    await db.commit()
    if updated is not None:
        await notify_collab_server_reload(aid, updated)
    return True


@router.post("/{pid}/articles")
async def draft(pid: int, data: Draft, db: DB, user: ProjectContributor):
    project = await access(db, pid, user, permission="create_articles", lock=True)
    if not data.title.strip():
        raise HTTPException(422, "Missing title")
    article = Article(author_id=user.id, title=data.title.strip(), content=data.content,
                      slug=uuid4().hex, access_state="private")
    db.add(article)
    await db.flush()
    aid = article.id
    db.add(ProjectArticle(project_id=pid, article_id=aid, board_stage=columns(project)[0]["id"],
                          folder=await destination(db, project, user, data.folder)))
    await db.flush()
    await reconcile(db, project, article_id=aid)
    await db.commit()
    return {"id": aid}


@router.post("/{pid}/articles/{aid}")
async def place(pid: int, aid: int, data: Placement, db: DB, user: ProjectContributor):
    project = await access(db, pid, user, lock=True)
    author = await db.scalar(select(Article.author_id).where(Article.id == aid,
                             Article.access_state != "blocked").with_for_update())
    item = await db.get(ProjectArticle, aid)
    if not author or (item and item.project_id != pid) or (not item and author != user.id):
        raise HTTPException(404, "Article unavailable")
    required = "manage_articles" if item else "create_articles"
    if required not in await rights(db, project, user):
        raise HTTPException(403, "Missing project permission")
    folder = await destination(db, project, user, data.folder)
    if not item:
        item = ProjectArticle(project_id=pid, article_id=aid, board_stage=columns(project)[0]["id"])
        db.add(item)
    if item.folder and item.folder != folder:
        project.folders = sorted(set(project.folders) | paths(item.folder))
    item.folder = folder
    await db.flush()
    await reconcile(db, project, article_id=aid)
    await db.commit()
    return True


@router.delete("/{pid}/articles/{aid}")
async def remove(pid: int, aid: int, db: DB, user: Account):
    project = await access(db, pid, user, permission="manage_articles", lock=True)
    item = await db.get(ProjectArticle, aid)
    if not item or item.project_id != pid:
        raise HTTPException(404, "Article unavailable")
    await db.execute(delete(CollaborationMember).where(CollaborationMember.article_id == aid,
                                                       CollaborationMember.source == "project"))
    project.folders = sorted(set(project.folders) | paths(item.folder))
    await db.delete(item)
    await db.commit()
    return True


@router.post("/{pid}/members")
async def invite(pid: int, data: Invitation, db: DB, user: ProjectInviter):
    project = await access(db, pid, user, permission="invite", lock=True)
    uid = await db.scalar(select(User.id).where(User.nickname == data.nickname))
    if not uid or uid in (user.id, project.owner_id) or await db.get(ProjectMember, (pid, uid)):
        raise HTTPException(409, "Cannot invite user")
    db.add(ProjectMember(project_id=pid, user_id=uid, role=data.role, invited_by=user.nickname,
                         email_due_at=datetime.now(timezone.utc) if await smtp.enabled(db) else None))
    db.add(Notification(user_id=uid, sender_id=user.id, type="project_invite",
                        data=json.dumps({"project_id": pid, "project_name": project.name})))
    await db.commit()
    return True


@router.get("/{pid}/invitation")
async def invitation(pid: int, db: DB, user: User = Depends(get_account_user)):
    member = await db.get(ProjectMember, (pid, user.id))
    if not member or not member.invited_by:
        raise HTTPException(404, "Invitation unavailable")
    project = await db.get(Project, pid)
    return {"project_id": pid, "name": project.name, "nickname": member.invited_by,
            "role": member.role, "already_joined": member.accepted}


@router.post("/{pid}/accept")
async def accept(pid: int, db: DB, user: Account):
    project = await access(db, pid, user, pending=True, lock=True)
    member = await db.get(ProjectMember, (pid, user.id))
    if not member:
        raise HTTPException(404, "Invitation unavailable")
    member.accepted = True
    member.email_due_at = None
    await db.flush()
    await reconcile(db, project, user_id=user.id)
    await db.commit()
    return True


async def manageable(db, pid, uid, user):
    project = await access(db, pid, user, permission="manage_members", lock=True)
    member = await db.get(ProjectMember, (pid, uid))
    if not member or uid in (project.owner_id, user.id):
        raise HTTPException(403, "Cannot manage user")
    allowed = await rights(db, project, user)
    if not allowed.issuperset(member.permissions):
        raise HTTPException(403, "Cannot manage higher privileges")
    return project, member, allowed


@router.post("/{pid}/members/{uid}")
async def update_member(pid: int, uid: int, data: Membership, db: DB, user: Account):
    project, member, allowed = await manageable(db, pid, uid, user)
    if "board_read" not in data.permissions and any(p.startswith("board_") for p in data.permissions):
        raise HTTPException(422, "Board access required")
    if not data.permissions <= allowed:
        raise HTTPException(403, "Cannot grant higher privileges")
    member.role = data.role
    member.permissions = sorted(data.permissions)
    await db.flush()
    if member.accepted:
        await reconcile(db, project, user_id=uid)
    await db.commit()
    return True


@router.delete("/{pid}/members/{uid}")
async def revoke(pid: int, uid: int, db: DB, user: Account):
    if uid == user.id:
        project = await access(db, pid, user, pending=True, lock=True)
        if project.owner_id == user.id:
            raise HTTPException(403, "Cannot remove owner")
    else:
        await manageable(db, pid, uid, user)
    await db.execute(delete(CollaborationMember).where(CollaborationMember.source == "project",
        CollaborationMember.user_id == uid, CollaborationMember.article_id.in_(
            select(ProjectArticle.article_id).where(ProjectArticle.project_id == pid))))
    await db.execute(delete(ProjectMember).where(ProjectMember.project_id == pid, ProjectMember.user_id == uid))
    await db.commit()
    return True


@router.get("/chat/unread")
async def unread_chats(db: DB, user: ChatReader):
    rows = await db.execute(
        select(ProjectMessage.project_id, func.max(ProjectMessage.id))
        .join(Project, Project.id == ProjectMessage.project_id)
        .outerjoin(ProjectMember, (ProjectMember.project_id == Project.id) & (ProjectMember.user_id == user.id))
        .outerjoin(ProjectChatRead, (ProjectChatRead.project_id == Project.id) & (ProjectChatRead.user_id == user.id))
        .where(
            or_(Project.owner_id == user.id, ProjectMember.accepted),
            ProjectMessage.user_id != user.id,
            ProjectMessage.id > func.coalesce(ProjectChatRead.message_id, 0),
        )
        .group_by(ProjectMessage.project_id)
    )
    return dict(rows.tuples().all())


@router.post("/{pid}/messages/{mid}/read")
async def mark_chat_read(pid: int, mid: int, db: DB, user: Account):
    await access(db, pid, user)
    message = await db.get(ProjectMessage, mid)
    if not message or message.project_id != pid:
        raise HTTPException(404, "Message not found")
    cursor = insert(ProjectChatRead).values(project_id=pid, user_id=user.id, message_id=mid)
    await db.execute(cursor.on_conflict_do_update(
        index_elements=[ProjectChatRead.project_id, ProjectChatRead.user_id],
        set_={"message_id": func.greatest(ProjectChatRead.message_id, cursor.excluded.message_id)},
    ))
    await db.commit()
    return True


@router.get("/{pid}/messages")
async def messages(pid: int, db: DB, user: ChatReader, before: int | None = None):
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
async def send(pid: int, data: Message, db: DB, user: ChatSender):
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
