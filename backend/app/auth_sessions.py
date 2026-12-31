import datetime
import hashlib
import ipaddress
import uuid

from fastapi import Request
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import raiseload

from app.auth import create_jwt, decode_jwt
from app.config import settings
from app.models import AuthSession, Instance, User


def utcnow() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc)


def client_details(request: Request) -> dict:
    agent = request.headers.get("user-agent", "").lower()
    platform = request.headers.get("sec-ch-ua-platform", "").strip('"').lower()
    if "android" in agent or platform == "android":
        os_name = "Android"
    elif any(device in agent for device in ("iphone", "ipad", "ipod")) or platform in ("ios", "ipados"):
        os_name = "iOS"
    elif "windows" in agent or platform == "windows":
        os_name = "Windows"
    elif "cros" in agent or platform == "chrome os":
        os_name = "ChromeOS"
    elif "macintosh" in agent or platform == "macos":
        os_name = "macOS"
    elif "linux" in agent or platform == "linux":
        os_name = "Linux"
    else:
        os_name = "unknown"

    ip_address = None
    if request.client:
        try:
            ip_address = str(ipaddress.ip_address(request.client.host))
        except ValueError:
            pass

    return {
        "ip_address": ip_address,
        "operating_system": os_name,
        "client_type": "desktop" if "electron/" in agent or request.headers.get("x-typeclub-client") == "desktop" else "web",
    }


async def issue_session(
    session: AsyncSession, user_id: int, details: dict, expire_minutes: int | None = None
) -> str:
    now = utcnow()
    minutes = settings.jwt_expire_minutes if expire_minutes is None else expire_minutes
    cap = await session.scalar(select(Instance.session_minutes).where(Instance.id == 1))
    if cap:
        minutes = min(minutes, cap)
    expires_at = now + datetime.timedelta(minutes=minutes)
    session_id = uuid.uuid4().hex
    await session.execute(delete(AuthSession).where(
        AuthSession.user_id == user_id, AuthSession.expires_at <= now
    ))
    session.add(AuthSession(
        id=session_id, user_id=user_id, created_at=now, expires_at=expires_at, **details
    ))
    return create_jwt(user_id, session_id, now, expires_at)


async def resolve_session(
    token: str, session: AsyncSession, request: Request | None
) -> tuple[User | None, str | None]:
    claims = decode_jwt(token)
    if not claims:
        return None, None
    try:
        user_id = int(claims["sub"])
        issued_at = datetime.datetime.fromtimestamp(claims["iat"], datetime.timezone.utc)
        expires_at = datetime.datetime.fromtimestamp(claims["exp"], datetime.timezone.utc)
    except (ValueError, TypeError, OverflowError, OSError):
        return None, None

    user = await session.get(User, user_id, options=[raiseload("*")])
    if user is None:
        return None, None

    session_id = claims.get("sid")
    if session_id is not None:
        if not isinstance(session_id, str):
            return None, None
        active = await session.get(AuthSession, session_id)
        if active is None or active.user_id != user_id or active.revoked_at or active.expires_at <= utcnow():
            return None, None
        return user, session_id

    # JWTs issued before device tracking have no session id. Register them on
    # the first client request and retain revoked rows until the JWT expires.
    if user.legacy_sessions_revoked_at and issued_at <= user.legacy_sessions_revoked_at:
        return None, None
    session_id = hashlib.sha256(token.encode()).hexdigest()
    active = await session.get(AuthSession, session_id)
    if active is None and request is not None:
        # Serialize first use with sign-out-everywhere so a revoked legacy
        # token cannot leave a new active-looking device row.
        cutoff = await session.scalar(
            select(User.legacy_sessions_revoked_at).where(User.id == user_id).with_for_update(read=True)
        )
        if cutoff and issued_at <= cutoff:
            return None, None
        await session.execute(insert(AuthSession).values(
            id=session_id, user_id=user_id, created_at=issued_at,
            expires_at=expires_at, **client_details(request),
        ).on_conflict_do_nothing(index_elements=[AuthSession.id]))
        await session.commit()
        active = await session.get(AuthSession, session_id)
    if active and active.revoked_at:
        return None, None
    return user, session_id


async def revoke_sessions(session: AsyncSession, user_id: int, session_id: str | None = None) -> None:
    now = utcnow()
    query = update(AuthSession).where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    if session_id is None:
        await session.execute(update(User).where(User.id == user_id).values(legacy_sessions_revoked_at=now))
    else:
        query = query.where(AuthSession.id == session_id)
    await session.execute(query.values(
        revoked_at=now, ip_address=None, operating_system="unknown", client_type="unknown"
    ))
