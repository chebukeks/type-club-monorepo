import datetime
import hashlib
import logging
import secrets
from typing import Optional

from fastapi import Response, APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import raiseload

from app import smtp
from app.rate_limit import limiter

from app.auth import (
    generate_token,
    generate_verification_code,
    hash_password_async,
    verify_password_async,
)
from app.auth_sessions import client_details, issue_session, resolve_session, revoke_sessions, utcnow
from app.config import settings
from app.database import get_session
from app.mail import send_reset_password_email, send_verification_email
from app.instance import check_registration_domain, instance_config, set_media_cookie
from app.models import ApiKey, AuthSession, User, VerificationToken, QRSession, SyncActivity
from app.schemas import (
    AuthSessionResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    PasswordSaved,
    RegisterRequest,
    ResendVerificationResponse,
    ResetPasswordRequest,
    TokenResponse,
    UpdateProfileRequest,
    UserResponse,
    VerifyEmailRequest,
    QRInitResponse,
    QRStatusResponse,
    QRActionRequest,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

logger = logging.getLogger(__name__)


async def _resolve_token_user(
    token: str, session: AsyncSession, request: Request | None
) -> User | None:
    if token.startswith("tc_pat_"):
        if not (await instance_config(session)).api_keys_enabled:
            return None
        key_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        result = await session.execute(
            select(ApiKey).where(ApiKey.key_hash == key_hash)
        )
        api_key = result.scalar_one_or_none()
        if not api_key:
            return None
        now = datetime.datetime.now(datetime.timezone.utc)
        if api_key.expires_at and api_key.expires_at < now:
            return None
        api_key.last_used_at = now
        await session.commit()
        user = await session.get(User, api_key.user_id, options=[raiseload("*")])
        if user is not None and user.suspended:
            return None
        if user is not None:
            setattr(user, "_api_key", api_key)
        return user
    user, session_id = await resolve_session(token, session, request)
    if user is not None and user.suspended:
        return None
    if user is not None:
        setattr(user, "_auth_session_id", session_id)
        user.instance_owner = (await instance_config(session)).owner_id == user.id
    return user


async def authenticate_user(
    authorization: str | None, session: AsyncSession, request: Request | None = None
) -> User:
    if not authorization:
        raise HTTPException(status_code=401, detail="Not authenticated")
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    user = await _resolve_token_user(token, session, request)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return user


async def get_current_user(
    request: Request,
    session: AsyncSession = Depends(get_session),
    authorization: str | None = Header(None),
) -> User:
    return await authenticate_user(authorization, session, request)


async def get_optional_user(
    request: Request,
    session: AsyncSession = Depends(get_session),
    authorization: str | None = Header(None),
) -> User | None:
    if not authorization:
        return None
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        return None
    return await _resolve_token_user(token, session, request)


async def get_account_user(current_user: User = Depends(get_current_user)) -> User:
    if getattr(current_user, "_api_key", None) is not None:
        raise HTTPException(status_code=403, detail="A device session is required")
    return current_user


def has_scope(user: User | None, scope: str, *alternatives: str) -> bool:
    api_key: ApiKey | None = getattr(user, "_api_key", None)
    if api_key is None:
        return True
    granted = {s.strip() for s in api_key.scopes.split(",") if s.strip()}
    return any(candidate in granted for candidate in (scope, *alternatives))


def check_scope(user: User | None, scope: str, *alternatives: str) -> None:
    if not has_scope(user, scope, *alternatives):
        raise HTTPException(
            status_code=403,
            detail=f"API key missing required scope: {' or '.join((scope, *alternatives))}",
        )


def require_scope(required_scope: str):
    async def _dependency(current_user: User = Depends(get_current_user)) -> User:
        check_scope(current_user, required_scope)
        return current_user
    return _dependency


async def get_verified_user(
    current_user: User = Depends(get_current_user),
) -> User:
    if not current_user.can_participate:
        raise HTTPException(status_code=403, detail="Email not verified")
    return current_user


async def get_moderator_user(
    current_user: User = Depends(get_current_user),
) -> User:
    if not current_user.can_moderate:
        raise HTTPException(status_code=403, detail="Moderator access required")
    return current_user


async def _create_and_send_verification(user: User, session: AsyncSession) -> None:
    code_str = generate_verification_code()
    token = VerificationToken(
        user_id=user.id,
        token=code_str,
        purpose="email_verify",
        expires_at=datetime.datetime.now(datetime.timezone.utc)
        + datetime.timedelta(minutes=settings.verify_email_token_minutes),
    )
    session.add(token)
    await session.commit()
    try:
        await send_verification_email(user.email, user.nickname, code_str)
    except Exception:
        logger.exception("Failed to send verification email to %s", user.email)


@router.post("/register", response_model=TokenResponse, status_code=201)
@limiter.limit("5/minute")
async def register(
    request: Request,
    data: RegisterRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
):
    config = await instance_config(session, lock=True)
    if config.private or not config.registration_open:
        raise HTTPException(403, "Registration is closed")
    check_registration_domain(config, data.email)
    existing = (await session.execute(select(User).where(func.lower(User.email) == data.email.lower().strip()))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")

    existing_nick = (await session.execute(select(User).where(User.nickname == data.nickname))).scalar_one_or_none()
    if existing_nick:
        raise HTTPException(status_code=409, detail="Nickname already taken")

    user = User(
        nickname=data.nickname,
        email=data.email.lower().strip(),
        password_hash=await hash_password_async(data.password),
    )
    session.add(user)
    await session.flush()
    jwt_token = await issue_session(session, user.id, client_details(request))
    await session.commit()
    background_tasks.add_task(_create_and_send_verification, user, session)
    return TokenResponse(access_token=jwt_token)


@router.post("/login", response_model=TokenResponse)
@limiter.limit("10/minute")
async def login(
    request: Request,
    data: LoginRequest,
    session: AsyncSession = Depends(get_session),
):
    identifier = data.email
    match = func.lower(User.email) == identifier.lower() if "@" in identifier else User.nickname == identifier
    user = (await session.execute(select(User).options(raiseload("*")).where(match))).scalar_one_or_none()
    if not user or user.suspended or len(data.password.encode()) > 72 or not await verify_password_async(data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    expire = settings.jwt_expire_minutes if data.remember_me else 120
    token = await issue_session(session, user.id, client_details(request), expire)
    await session.commit()
    return TokenResponse(access_token=token)


@router.post("/qr/init", response_model=QRInitResponse)
@limiter.limit("20/minute")
async def init_qr_login(
    request: Request,
    session: AsyncSession = Depends(get_session),
):
    session_id = secrets.token_urlsafe(32)
    now = utcnow()
    expires_at = now + datetime.timedelta(minutes=5)
    await session.execute(delete(QRSession).where(QRSession.expires_at <= now))
    qr_session = QRSession(
        id=session_id,
        status="pending",
        expires_at=expires_at,
        **client_details(request),
    )
    session.add(qr_session)
    await session.commit()
    qr_url = f"{settings.site_url.rstrip('/')}/qr-login?session={session_id}"
    return QRInitResponse(session_id=session_id, url=qr_url, expires_at=expires_at)


@router.get("/qr/status/{session_id}", response_model=QRStatusResponse)
async def get_qr_status(
    session_id: str,
    session: AsyncSession = Depends(get_session),
):
    qr_session = (await session.execute(select(QRSession).where(QRSession.id == session_id))).scalar_one_or_none()
    if not qr_session:
        raise HTTPException(status_code=404, detail="QR session not found")

    now = datetime.datetime.now(datetime.timezone.utc)
    if qr_session.expires_at < now:
        return QRStatusResponse(status="expired")

    return QRStatusResponse(status=qr_session.status, access_token=qr_session.token)


@router.post("/qr/approve")
async def approve_qr_login(
    data: QRActionRequest,
    current_user: User = Depends(get_account_user),
    session: AsyncSession = Depends(get_session),
):
    qr_session = await session.get(QRSession, data.session_id, with_for_update=True)
    if not qr_session:
        raise HTTPException(status_code=404, detail="QR session not found")

    now = datetime.datetime.now(datetime.timezone.utc)
    if qr_session.expires_at < now or qr_session.status != "pending":
        raise HTTPException(status_code=400, detail="QR session is no longer active")

    expire = settings.jwt_expire_minutes if data.remember_me else 120
    token = await issue_session(session, current_user.id, {
        "ip_address": qr_session.ip_address,
        "operating_system": qr_session.operating_system or "unknown",
        "client_type": qr_session.client_type or "unknown",
    }, expire)
    qr_session.status = "approved"
    qr_session.user_id = current_user.id
    qr_session.token = token
    qr_session.ip_address = None
    qr_session.operating_system = None
    qr_session.client_type = None
    await session.commit()
    return {"status": "approved"}


@router.post("/qr/reject")
async def reject_qr_login(
    data: QRActionRequest,
    session: AsyncSession = Depends(get_session),
):
    qr_session = await session.get(QRSession, data.session_id, with_for_update=True)
    if not qr_session:
        raise HTTPException(status_code=404, detail="QR session not found")

    if qr_session.status != "pending" or qr_session.expires_at <= utcnow():
        raise HTTPException(status_code=400, detail="QR session is no longer active")
    qr_session.status = "rejected"
    await session.commit()
    return {"status": "rejected"}


@router.head("/me", status_code=204)
async def verify_session(current_user: User = Depends(get_current_user)):
    # Remote MCP checks every request, including revocations. It only needs
    # the status, not a profile, media cookie or a second instance lookup.
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.get("/me", response_model=UserResponse)
async def get_me(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    config = await instance_config(session)
    if getattr(current_user, "_auth_session_id", None):
        if config.scoped_uploads:
            set_media_cookie(request, response, current_user._auth_session_id)
    response.headers["Cache-Control"] = "no-store"
    return current_user


@router.get("/sessions", response_model=list[AuthSessionResponse])
async def list_sessions(
    current_user: User = Depends(get_account_user),
    session: AsyncSession = Depends(get_session),
):
    rows = await session.execute(
        select(AuthSession, SyncActivity).outerjoin(SyncActivity, SyncActivity.session_id == AuthSession.id).where(
            AuthSession.user_id == current_user.id,
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > utcnow(),
        ).order_by(AuthSession.created_at.desc())
    )
    return [
        AuthSessionResponse(
            id=row.id,
            ip_address=row.ip_address,
            operating_system=row.operating_system,
            client_type=row.client_type,
            created_at=row.created_at,
            current=row.id == current_user._auth_session_id,
            last_sync=activity.last_sync if activity else None,
            connections=activity.connections if activity else None,
        )
        for row, activity in rows
    ]


@router.delete("/sessions", status_code=204)
async def logout_all(
    current_user: User = Depends(get_account_user),
    session: AsyncSession = Depends(get_session),
):
    await revoke_sessions(session, current_user.id)
    await session.commit()


@router.delete("/sessions/{session_id}", status_code=204)
async def logout_device(
    session_id: str,
    current_user: User = Depends(get_account_user),
    session: AsyncSession = Depends(get_session),
):
    await revoke_sessions(session, current_user.id, session_id)
    await session.commit()


@router.post("/logout", status_code=204)
async def logout_current(
    current_user: User = Depends(get_account_user),
    session: AsyncSession = Depends(get_session),
):
    await revoke_sessions(session, current_user.id, current_user._auth_session_id)
    await session.commit()


@router.patch("/me", response_model=UserResponse)
async def update_me(
    data: UpdateProfileRequest,
    current_user: User = Depends(get_account_user),
    session: AsyncSession = Depends(get_session),
):
    await get_verified_user(current_user)
    if data.nickname is not None:
        existing = (
            await session.execute(
                select(User).where(User.nickname == data.nickname, User.id != current_user.id)
            )
        ).scalar_one_or_none()
        if existing:
            raise HTTPException(status_code=409, detail="Nickname already taken")
        current_user.nickname = data.nickname

    if data.avatar_url is not None:
        if data.avatar_url and not data.avatar_url.startswith("/uploads/"):
            raise HTTPException(status_code=400, detail="Invalid avatar URL. Use the upload endpoint.")
        current_user.avatar_url = data.avatar_url

    if data.bio is not None:
        if len(data.bio) > 1000:
            raise HTTPException(status_code=400, detail="Bio is too long (max 1000 characters)")
        current_user.bio = data.bio

    if data.password is not None:
        if len(data.password) < 8:
            raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
        if not (any(c.isalpha() for c in data.password) and any(c.isdigit() for c in data.password)):
            raise HTTPException(status_code=400, detail="Password must contain at least one letter and one digit")
        if not data.old_password or not await verify_password_async(data.old_password, current_user.password_hash):
            raise HTTPException(status_code=403, detail="Current password is incorrect")
        current_user.password_hash = await hash_password_async(data.password)

    await session.commit()
    await session.refresh(current_user)
    return current_user


@router.post("/verify-email", response_model=ResendVerificationResponse)
@limiter.limit("5/minute")
async def verify_email(
    request: Request,
    data: VerifyEmailRequest,
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    code_to_check = (data.code or data.token or "").strip()
    if not code_to_check:
        raise HTTPException(status_code=400, detail="Verification code is required")

    target_user_id = current_user.id if current_user else None
    if not target_user_id and data.email:
        u = (await session.execute(select(User).where(func.lower(User.email) == data.email.lower().strip()))).scalar_one_or_none()
        if u:
            target_user_id = u.id

    if not target_user_id:
        raise HTTPException(status_code=400, detail="User identification required (login or provide email)")

    query = select(VerificationToken).where(
        VerificationToken.token == code_to_check,
        VerificationToken.purpose == "email_verify",
        VerificationToken.used == False,
        VerificationToken.user_id == target_user_id,
    )

    token = (await session.execute(query.order_by(VerificationToken.created_at.desc()))).scalars().first()

    if not token:
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")

    if token.expires_at < datetime.datetime.now(datetime.timezone.utc):
        await session.delete(token)
        await session.commit()
        raise HTTPException(status_code=400, detail="Verification code has expired")

    user = await session.get(User, token.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    user.email_verified = True
    token.used = True
    await session.commit()
    return ResendVerificationResponse(message="Email verified successfully")


@router.post("/resend-verification", response_model=ResendVerificationResponse)
@limiter.limit("3/10minutes")
async def resend_verification(
    request: Request,
    data: Optional[VerifyEmailRequest] = None,
    current_user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
):
    if (await instance_config(session)).scoped_uploads and not await smtp.enabled(session):
        raise HTTPException(409, "Mail disabled")
    user = current_user
    if not user and data and data.email:
        user = (await session.execute(select(User).where(func.lower(User.email) == data.email.lower().strip()))).scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated or email not found")

    if user.email_verified:
        return ResendVerificationResponse(message="Email already verified")

    await session.execute(
        update(VerificationToken)
        .where(
            VerificationToken.user_id == user.id,
            VerificationToken.purpose == "email_verify",
            VerificationToken.used == False,
        )
        .values(used=True)
    )

    code_str = generate_verification_code()
    token = VerificationToken(
        user_id=user.id,
        token=code_str,
        purpose="email_verify",
        expires_at=datetime.datetime.now(datetime.timezone.utc)
        + datetime.timedelta(minutes=settings.verify_email_token_minutes),
    )
    session.add(token)
    await session.commit()

    try:
        await send_verification_email(user.email, user.nickname, code_str)
    except Exception:
        logger.exception("Failed to send verification email to %s", user.email)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not send the verification email right now. Please try again later.",
        )
    return ResendVerificationResponse(message="Verification code sent")


@router.post("/forgot-password", response_model=ForgotPasswordResponse)
@limiter.limit("3/10minutes")
async def forgot_password(
    request: Request,
    data: ForgotPasswordRequest,
    session: AsyncSession = Depends(get_session),
):
    user = (await session.execute(select(User).where(func.lower(User.email) == data.email.lower().strip()))).scalar_one_or_none()
    if user and (not user.locally_approved or user.email_verified):
        await session.execute(
            update(VerificationToken)
            .where(
                VerificationToken.user_id == user.id,
                VerificationToken.purpose == "password_reset",
                VerificationToken.used == False,
            )
            .values(used=True)
        )

        token_str = generate_token()
        token = VerificationToken(
            user_id=user.id,
            token=token_str,
            purpose="password_reset",
            expires_at=datetime.datetime.now(datetime.timezone.utc)
            + datetime.timedelta(minutes=settings.reset_password_token_minutes),
        )
        session.add(token)
        await session.commit()

        await send_reset_password_email(user.email, user.nickname, token_str)

    return ForgotPasswordResponse(message="If the email is registered, a reset link has been sent")


@router.post("/reset-password", response_model=PasswordSaved, response_model_exclude_none=True)
@limiter.limit("5/minute")
async def reset_password(
    request: Request,
    data: ResetPasswordRequest,
    response: Response,
    session: AsyncSession = Depends(get_session),
):
    token = (
        await session.execute(
            select(VerificationToken).where(
                VerificationToken.token == data.token,
                VerificationToken.purpose.in_(("password_reset", "activation")),
                VerificationToken.used == False,
            ).with_for_update()
        )
    ).scalar_one_or_none()

    if not token:
        raise HTTPException(status_code=400, detail="Invalid or expired token")

    if token.expires_at <= utcnow():
        # An unused activation also records that the invitation can be reissued.
        if token.purpose != "activation":
            await session.delete(token)
            await session.commit()
        raise HTTPException(status_code=400, detail="Token has expired")

    user = await session.get(User, token.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.suspended:
        raise HTTPException(403, "Account suspended")
    if len(data.password.encode()) > 72:
        raise HTTPException(422, "Password exceeds 72 bytes")
    user.password_hash = await hash_password_async(data.password)
    token.used = True
    await revoke_sessions(session, user.id)
    await session.commit()
    response.headers["Cache-Control"] = "no-store"
    if token.purpose == "activation":
        return PasswordSaved(message="Account activated", activated_email=user.email,
                             activated_nickname=user.nickname)
    return PasswordSaved(message="Password reset successfully")
