"""Persistent installation policy. Visibility is fixed at provisioning time."""
from datetime import timedelta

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


async def initialize_instance(conn, existing: bool) -> bool:
    table = Instance.__table__
    private = await conn.scalar(select(table.c.private).where(table.c.id == 1))
    if private is None:
        private = not existing and bool(settings.setup_token)
        if private and len(settings.setup_token.strip()) < 32:
            raise RuntimeError("SETUP_TOKEN must contain at least 32 characters")
        await conn.execute(table.insert().values(id=1, private=private, registration_open=not private,
                                                 remote_images=not private, api_keys_enabled=not private))
    return private


async def instance_config(db: AsyncSession, *, lock=False) -> Instance:
    config = await db.get(Instance, 1, with_for_update=lock)
    if config is None:
        raise HTTPException(503, "Instance configuration unavailable")
    return config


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


async def can_read_upload(db, path: str, uid: int) -> bool:
    url = "/uploads/" + path
    if "/" not in path:
        return bool(await db.scalar(select(User.id).where(User.avatar_url == url).limit(1)))
    member = select(CollaborationMember.id).where(
        CollaborationMember.article_id == Article.id, CollaborationMember.user_id == uid,
        CollaborationMember.accepted.is_(True)
    ).exists()
    return bool(await db.scalar(
        select(Article.id).join(ArticleImage, ArticleImage.article_id == Article.id)
        .where(ArticleImage.url == url, Article.deleted_at.is_(None),
               (Article.author_id == uid) | Article.access_state.in_(("public", "link")) | member)
    ))


class InstanceUploads(StaticFiles):
    async def get_response(self, path, scope):
        request = Request(scope)
        if not request.app.state.private:
            return await super().get_response(path, scope)
        try:
            claims = jwt.decode(request.cookies.get("tc_media", ""), settings.jwt_secret_key,
                                algorithms=["HS256"], audience="uploads",
                                options={"require": ["exp", "sid", "aud"]})
        except jwt.InvalidTokenError:
            raise HTTPException(401, "Sign in required") from None
        async with async_session() as db:
            device = await db.get(AuthSession, claims["sid"])
            if not device or device.revoked_at or device.expires_at <= utcnow():
                raise HTTPException(401, "Session expired")
            if not await can_read_upload(db, path.replace("\\", "/"), device.user_id):
                raise HTTPException(404)
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response
