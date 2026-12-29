from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.models import Instance, Article, Project, ProjectArticle, CollaborationMember, ProjectLink
from app.routers.auth import get_verified_user, get_account_user, check_scope
from app.routers.projects import access, reconcile


router = APIRouter(prefix="/api/trash", tags=["trash"])


def cutoff():
    return func.now() - select(Instance.trash_days).where(Instance.id == 1).scalar_subquery() * timedelta(days=1)


def trashed(uid: int):
    return select(Article).where(
        Article.author_id == uid, Article.deleted_at > cutoff(),
    ).execution_options(include_trashed=True)


@router.get("/articles")
async def list_trash(user=Depends(get_verified_user), db: AsyncSession = Depends(get_session)):
    check_scope(user, "articles:delete")
    rows = await db.execute(trashed(user.id).with_only_columns(
        Article.id, Article.title, Article.deleted_at, Article.delete_everywhere,
    ).order_by(Article.deleted_at.desc()))
    return [dict(row) for row in rows.mappings()]


@router.post("/articles/{aid}/restore")
async def restore(aid: int, user=Depends(get_verified_user), db: AsyncSession = Depends(get_session)):
    check_scope(user, "articles:manage")
    article = await db.scalar(trashed(user.id).where(Article.id == aid).with_for_update())
    if not article:
        raise HTTPException(404, "Deleted article unavailable")
    article.deleted_at = None
    article.delete_everywhere = False
    await db.flush()
    placement = await db.get(ProjectArticle, aid)
    if placement:
        project = await db.get(Project, placement.project_id)
        if project:
            await reconcile(db, project, article_id=aid)
    await db.commit()
    return {"id": aid}


@router.post("/projects/{pid}")
async def remove_project(pid: int, user=Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    project = await access(db, pid, user, owner=True, lock=True)
    project.deleted_at = datetime.now(timezone.utc)
    project.listed = False
    project.reader_token = None
    ids = select(ProjectArticle.article_id).where(ProjectArticle.project_id == pid)
    await db.execute(delete(CollaborationMember).where(
        CollaborationMember.source == "project", CollaborationMember.article_id.in_(ids)))
    await db.execute(delete(ProjectLink).where(ProjectLink.project_id == pid))
    await db.commit()
    return {"id": pid}


@router.get("/projects")
async def list_projects(user=Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    rows = await db.execute(select(Project.id, Project.name, Project.deleted_at).where(
        Project.owner_id == user.id, Project.deleted_at > cutoff(),
    ).execution_options(include_trashed=True).order_by(Project.deleted_at.desc()))
    return [dict(row) for row in rows.mappings()]


@router.post("/projects/{pid}/restore")
async def restore_project(pid: int, user=Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    project = await db.scalar(select(Project).where(
        Project.id == pid, Project.owner_id == user.id, Project.deleted_at > cutoff(),
    ).execution_options(include_trashed=True).with_for_update())
    if not project:
        raise HTTPException(404, "Deleted project unavailable")
    project.deleted_at = None
    await db.flush()
    await reconcile(db, project)
    await db.commit()
    return {"id": pid}


async def purge_expired(db: AsyncSession):
    await db.execute(delete(Project).where(Project.deleted_at <= cutoff()))
    await db.execute(delete(Article).where(Article.deleted_at <= cutoff()))
    await db.commit()
