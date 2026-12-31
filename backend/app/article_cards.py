"""Read-only projections for feeds, profiles and the personal library."""
from sqlalchemy import case, func, select

from app import request_policy
from app.article_cover import cover_url
from app.models import Article, ArticleLike, ArticleView, CollaborationMember, Comment, User
from app.reader import reader_markdown
from app.schemas import ArticleListItem


def article_count(model):
    return (select(func.count()).select_from(model).where(model.article_id == Article.id)
            .correlate(Article).scalar_subquery())


def liked_by(user: User | None):
    if user is None:
        return False
    return select(ArticleLike.id).where(
        ArticleLike.article_id == Article.id, ArticleLike.user_id == user.id
    ).exists()


def counters():
    # Separate indexed counts avoid multiplying rows across independent collections.
    return [
        article_count(model).label(name)
        for model, name in ((ArticleView, "view_count"), (ArticleLike, "like_count"), (Comment, "comment_count"))
    ]


def member_role(uid: int):
    member = CollaborationMember
    return (select(member.role).where(
        member.article_id == Article.id, member.user_id == uid, member.accepted.is_(True),
        member.role.in_(("co_author", "editor")),
    ).order_by((member.role == "co_author").desc()).limit(1).correlate(Article)
        .scalar_subquery().label("member_role"))


def card_query(user: User | None = None):
    source = func.coalesce(Article.published_content, Article.content)
    # Concatenation forces a fresh in-memory datum. PostgreSQL 16.12 rejects
    # substr() on a toasted value when the prefix slice cuts a multibyte UTF-8 character.
    prefix = func.substr(source.concat(""), 1, 4096)
    # Legacy annotations can hide the first image or move it past the prefix.
    # In that case filter the full source before applying the cover parser's limit.
    opening = case(
        (Article.access_state.not_in(("public", "link")), None),
        (prefix.contains("<"), source),
        else_=prefix,
    )
    query = select(
        Article.id, Article.author_id, Article.title, Article.published_title, Article.access_state,
        Article.slug, Article.download_roles, Article.created_at, Article.updated_at, Article.published_at,
        User.nickname, opening.label("opening"), *counters(),
    ).join(User, User.id == Article.author_id)
    return query.add_columns(member_role(user.id)) if user else query


def download_allowed(author_id: int, access_state: str, download_roles: list[str],
                     user: User | None, role: str | None) -> bool:
    if not request_policy.exports_enabled.get():
        return False
    if user and user.id == author_id:
        return True
    if role:
        return role in download_roles
    return access_state in ("link", "public") and "reader" in download_roles


def card_item(row, user: User | None = None, my_roles: list[str] | None = None, *, profile=False) -> ArticleListItem:
    published = row.access_state in ("public", "link")
    use_snapshot = my_roles is None and (not profile or published)
    can_download = not profile and download_allowed(
        row.author_id, row.access_state, row.download_roles, user, row.member_role if user else None,
    )
    return ArticleListItem(
        id=row.id,
        title=row.published_title if use_snapshot and row.published_title is not None else row.title,
        access_state=row.access_state, slug=row.slug, author_nickname=row.nickname,
        cover_url=cover_url(reader_markdown(row.opening)) if row.opening else None,
        view_count=row.view_count, like_count=row.like_count, comment_count=row.comment_count,
        created_at=row.created_at, updated_at=row.updated_at, published_at=row.published_at,
        my_roles=my_roles, can_download=can_download,
    )
