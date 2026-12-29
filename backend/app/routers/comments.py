import json
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.instance import require_feature
from app.replies import previews, reply_target
from app.models import Article, Comment, Notification, User
from app.publication import reader_title
from app.routers.auth import check_scope, get_current_user, get_optional_user, get_verified_user
from app.schemas import CommentCreateRequest, CommentResponse, CommentUpdateRequest

router = APIRouter(tags=["comments"])


def _comment_to_response(comment: Comment, author: User, reply=None) -> CommentResponse:
    return CommentResponse(
        id=comment.id,
        reply_to=reply,
        article_id=comment.article_id,
        user_id=comment.user_id,
        author_nickname=author.nickname,
        content=comment.content,
        created_at=comment.created_at,
        updated_at=comment.updated_at,
    )


@router.get(
    "/api/articles/{article_id}/comments",
    response_model=list[CommentResponse],
)
async def list_comments(
    response: Response,
    article_id: int,
    focus_id: int | None = None,
    sort: str = Query("newest", pattern="^(newest|oldest)$"),
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    if current_user:
        check_scope(current_user, "articles:read")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    is_author = current_user and current_user.id == article.author_id
    is_moderator = current_user and current_user.can_moderate and article.access_state == "blocked"
    is_collab = current_user and any(
        m.user_id == current_user.id for m in article.collaborators
    ) if current_user else False

    if not is_author and not is_moderator and not is_collab and article.access_state not in ("public", "link"):
        raise HTTPException(status_code=403, detail="Access denied")

    offset = (page - 1) * size

    total = (
        await session.execute(
            select(func.count(Comment.id)).where(Comment.article_id == article_id)
        )
    ).scalar_one()

    order_col = Comment.created_at.asc() if sort == "oldest" else Comment.created_at.desc()

    result = await session.execute(
        select(Comment, User)
        .join(User, Comment.user_id == User.id)
        .where(Comment.article_id == article_id, Comment.id == focus_id if focus_id is not None else True)
        .order_by(order_col, Comment.id.asc() if sort == "oldest" else Comment.id.desc())
        .offset(offset)
        .limit(size)
    )
    rows = result.all()

    response.headers["X-Total-Count"] = str(total)
    parents = await previews(session, Comment, Comment.content, Comment.article_id == article_id,
                             (c.reply_to_id for c, _ in rows))
    return [_comment_to_response(c, author, parents.get(c.reply_to_id)) for c, author in rows]


async def comment_response(session, comment, author):
    parents = await previews(session, Comment, Comment.content, Comment.article_id == comment.article_id,
                             [comment.reply_to_id])
    return _comment_to_response(comment, author, parents.get(comment.reply_to_id))


@router.post(
    "/api/articles/{article_id}/comments",
    response_model=CommentResponse,
    dependencies=[require_feature("comments_open")],
    status_code=201,
)
async def create_comment(
    article_id: int,
    data: CommentCreateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:write")
    article = await session.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="Article not found")

    is_author = current_user.id == article.author_id
    is_moderator = current_user.can_moderate and article.access_state == "blocked"
    is_collab = any(
        m.user_id == current_user.id for m in article.collaborators
    )

    if not is_author and not is_moderator and not is_collab and article.access_state not in ("public", "link"):
        raise HTTPException(status_code=403, detail="Access denied")

    target = await reply_target(session, Comment, Comment.article_id == article_id, data.reply_to_id)
    comment = Comment(
        reply_to_id=data.reply_to_id,
        article_id=article_id,
        user_id=current_user.id,
        content=data.content,
    )
    session.add(comment)

    await session.flush()
    recipient = target if target is not None else article.author_id
    if recipient != current_user.id:
        kind = "comment_reply" if target is not None else "comment"
        session.add(Notification(
            user_id=recipient, sender_id=current_user.id, article_id=article_id, type=kind,
            data=json.dumps({"snippet": data.content[:100], "article_title": reader_title(article),
                             "comment_id": comment.id}),
        ))

    await session.commit()
    await session.refresh(comment)

    return await comment_response(session, comment, current_user)


@router.patch(
    "/api/comments/{comment_id}",
    response_model=CommentResponse,
)
async def update_comment(
    comment_id: int,
    data: CommentUpdateRequest,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    comment = await session.get(Comment, comment_id)
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    if comment.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not your comment")

    comment.content = data.content
    await session.commit()
    await session.refresh(comment)

    author = await session.get(User, comment.user_id)
    return await comment_response(session, comment, author)


@router.delete("/api/comments/{comment_id}", status_code=204)
async def delete_comment(
    comment_id: int,
    current_user: User = Depends(get_verified_user),
    session: AsyncSession = Depends(get_session),
):
    check_scope(current_user, "articles:delete")
    comment = await session.get(Comment, comment_id)
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")

    article = await session.get(Article, comment.article_id)
    if comment.user_id != current_user.id and (not current_user.can_moderate or not article or article.access_state == "private"):
        raise HTTPException(status_code=403, detail="Not your comment")

    await session.delete(comment)
    await session.commit()
    return None
