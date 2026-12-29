"""Only an author's explicit submission may become a public edition."""
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select, delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth_sessions import utcnow
from app.database import get_session
from app.instance import instance_config
from app.models import Article, ModerationEvent, Review, User
from app.publication import capture, retained_tasks
from app.reader import reader_markdown
from app.routers.auth import get_account_user
from app.routers.instance import staff
from app.schemas import PublicationSnapshot


async def enabled(response: Response, db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    if (await instance_config(db)).publication_policy != "review":
        raise HTTPException(409, "Review is disabled")


router = APIRouter(prefix="/api/reviews", dependencies=[Depends(enabled)])


async def authored(db, aid, actor):
    article = await db.get(Article, aid, with_for_update=True)
    if not article or actor.id != article.author_id or not actor.can_participate or article.access_state == "blocked":
        raise HTTPException(403)
    return article


@router.get("/mine/{aid}")
async def status(aid: int, actor: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    await authored(db, aid, actor)
    row = await db.scalar(select(Review).where(Review.article_id == aid))
    return {"state": ("declined" if row.declined else "pending") if row else "idle"}


@router.post("/mine/{aid}", status_code=204)
async def submit(aid: int, data: PublicationSnapshot, actor: User = Depends(get_account_user),
                 db: AsyncSession = Depends(get_session)):
    article = await authored(db, aid, actor)
    if article.title != data.title or reader_markdown(article.content) != reader_markdown(data.content):
        raise HTTPException(409, "Save your draft first")
    await db.execute(delete(Review).where(Review.article_id == aid))
    db.add(Review(article_id=aid, title=article.title, content=reader_markdown(article.content),
                  slug=article.slug, previous_state=article.access_state))
    await db.commit()


@router.delete("/mine/{aid}", status_code=204)
async def withdraw(aid: int, actor: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    await authored(db, aid, actor)
    await db.execute(delete(Review).where(Review.article_id == aid))
    await db.commit()


@router.get("", dependencies=[Depends(staff)])
async def queue(db: AsyncSession = Depends(get_session)):
    rows = await db.execute(select(Review.id, Review.title, Review.slug, User.nickname)
                            .select_from(Review).join(Article, Article.id == Review.article_id)
                            .join(User, User.id == Article.author_id)
                            .where(Review.declined.is_(False)).order_by(Review.id))
    return [dict(row) for row in rows.mappings()]


@router.get("/{rid}", dependencies=[Depends(staff)])
async def preview(rid: int, db: AsyncSession = Depends(get_session)):
    row = await db.get(Review, rid)
    if not row or row.declined:
        raise HTTPException(404)
    return {"content": row.content}


@router.post("/{rid}", dependencies=[Depends(staff)], status_code=204)
async def decide(rid: int, approve: bool, actor: User = Depends(get_account_user),
                 db: AsyncSession = Depends(get_session)):
    aid = await db.scalar(select(Review.article_id).where(Review.id == rid))
    if aid is None:
        raise HTTPException(404)
    article = await db.get(Article, aid, with_for_update=True)
    row = await db.get(Review, rid, with_for_update=True)
    if not article or not row or row.declined:
        raise HTTPException(409)
    if approve:
        author = await db.get(User, article.author_id)
        if (author.suspended or not author.can_participate or article.access_state == "blocked"
                or article.access_state != row.previous_state or article.slug != row.slug
                or article.title != row.title or reader_markdown(article.content) != row.content):
            raise HTTPException(409, "Draft or author changed")
        article.shared_tasks = await retained_tasks(article, row.content)
        capture(article, row.title, row.content)
        if article.access_state != "public":
            article.published_at = utcnow()
        article.access_state = "public"
        article.auto_update = False
        await db.delete(row)
    else:
        row.declined = True
        row.content = ""
    db.add(ModerationEvent(actor_id=actor.id, target_id=article.author_id, article_id=aid,
                           action="approve" if approve else "decline"))
    await db.commit()
