"""Persistent installation policy. Upload protection survives a change in visibility."""
from datetime import timedelta

import idna
import jwt
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import inspect, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.staticfiles import StaticFiles

from app.auth_sessions import utcnow
from app.config import settings
from app.database import async_session, get_session
from app.models import Article, ArticleImage, AuthSession, CollaborationMember, Instance, User


async def existing_installation(conn):
    return await conn.run_sync(lambda c: inspect(c).has_table(User.__tablename__))


async def initialize_instance(conn, existing: bool) -> None:
    table = Instance.__table__
    private = await conn.scalar(select(table.c.private).where(table.c.id == 1))
    if private is None:
        private = not existing and bool(settings.setup_token)
        if private and len(settings.setup_token.strip()) < 32:
            raise RuntimeError("SETUP_TOKEN must contain at least 32 characters")
        await conn.execute(table.insert().values(id=1, private=private, registration_open=not private, search_indexing=not private,
                                                 remote_images=not private, api_keys_enabled=not private))
    if private:
        await conn.execute(table.update().where(table.c.id == 1, table.c.scoped_uploads.is_(False))
                           .values(scoped_uploads=True))


async def instance_config(db: AsyncSession, *, lock=False) -> Instance:
    config = await db.get(Instance, 1, with_for_update=lock, populate_existing=lock)
    if config is None:
        raise HTTPException(503, "Instance configuration unavailable")
    return config


def domain_name(value: str) -> str:
    try:
        domain = idna.encode(value.strip(), uts46=True, std3_rules=True).decode("ascii").lower()
    except idna.IDNAError:
        raise ValueError("Invalid domain") from None
    if "." not in domain or domain.endswith(".") or domain.rsplit(".", 1)[1].isdigit():
        raise ValueError("Invalid domain")
    return domain


def check_registration_domain(config: Instance, email: str):
    if config.allowed_domains and domain_name(email.rsplit("@", 1)[-1]) not in config.allowed_domains:
        raise HTTPException(403, "Email domain not allowed")


async def check_publication(db: AsyncSession, author: User, target: str | None, current: str = "private"):
    # Leave existing publications editable and always allow withdrawal.
    if target not in ("public", "link") or target == current:
        return
    config = await instance_config(db)
    if config.publication_policy == "all":
        return
    if config.publication_policy == "trusted" and (author.id == config.owner_id or author.trusted_author):
        return
    if config.publication_policy == "links" and target == "link":
        return
    raise HTTPException(403, "Publication restricted by server policy")


def require_feature(field: str):
    async def check(db: AsyncSession = Depends(get_session)):
        if not getattr(await instance_config(db), field):
            raise HTTPException(403, "Disabled by the server owner")
    return Depends(check)


def set_media_cookie(request: Request, response: Response, sid: str):
    # Image tags cannot attach the API Authorization header. This credential
    # only identifies a live device session and is invalid for API calls.
    token = jwt.encode({"sid": sid, "aud": "uploads", "exp": utcnow() + timedelta(hours=1)},
                       settings.jwt_secret_key, algorithm="HS256")
    response.set_cookie("tc_media", token, path="/uploads/", httponly=True, samesite="strict",
                        secure=request.url.scheme == "https" or settings.frontend_url.startswith("https://"))


async def can_read_upload(db, path: str, uid: int | None) -> bool:
    url = "/uploads/" + path
    if "/" not in path:
        return bool(await db.scalar(select(User.id).where(User.avatar_url == url).limit(1)))
    member = select(CollaborationMember.id).where(
        CollaborationMember.article_id == Article.id, CollaborationMember.user_id == uid,
        CollaborationMember.accepted.is_(True)
    ).exists()
    visible = Article.access_state.in_(("public", "link"))
    if uid is not None:
        visible = visible | (Article.author_id == uid) | member
    return bool(await db.scalar(
        select(Article.id).join(ArticleImage, ArticleImage.article_id == Article.id)
        .where(ArticleImage.url == url, Article.deleted_at.is_(None),
               visible)
    ))


class InstanceUploads(StaticFiles):
    async def get_response(self, path, scope):
        request = Request(scope)
        try:
            claims = jwt.decode(request.cookies.get("tc_media", ""), settings.jwt_secret_key,
                                algorithms=["HS256"], audience="uploads",
                                options={"require": ["exp", "sid", "aud"]})
        except jwt.InvalidTokenError:
            claims = None
        async with async_session() as db:
            config = await instance_config(db)
            if not config.maintenance and not config.private and not config.scoped_uploads:
                return await super().get_response(path, scope)
            device = await db.get(AuthSession, claims["sid"]) if claims else None
            uid = device.user_id if device and not device.revoked_at and device.expires_at > utcnow() else None
            if config.maintenance and uid != config.owner_id:
                raise HTTPException(503)
            if uid is None and config.private:
                raise HTTPException(401, "Sign in required")
            if not await can_read_upload(db, path.replace("\\", "/"), uid):
                raise HTTPException(404)
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response
