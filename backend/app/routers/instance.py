import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import generate_token, hash_password
from app.auth_sessions import revoke_sessions, utcnow
from app.config import settings
from app.database import get_session
from app.instance import instance_config
from app.models import Article, ArticleImage, AuthSession, Instance, Project, User, VerificationToken
from app.rate_limit import limiter
from app.routers.auth import get_account_user, get_verified_user, authenticate_user
from app.schemas import RegisterRequest

router = APIRouter(prefix="/api/instance", tags=["instance"])


async def content_access(request: Request, response: Response, db: AsyncSession = Depends(get_session)):
    if not request.app.state.private:
        return
    response.headers["Cache-Control"] = "private, no-store"
    auth = request.headers.get("authorization")
    if settings.service_token and auth == "Bearer " + settings.service_token:
        if request.headers.get("x-guest-token"):
            raise HTTPException(403, "Guests disabled")
        return  # Internal routes still check their own service credentials.
    await get_verified_user(await authenticate_user(auth, db, request))


async def public_metadata(request: Request):
    if request.app.state.private:
        # Nginx serves the SPA shell on 404 without adding any document metadata.
        raise HTTPException(404)


async def owner(user: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    config = await instance_config(db)
    if user.id != config.owner_id:
        raise HTTPException(403, "Owner access required")
    return config


class Policy(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    registration_open: bool
    comments_open: bool | None = None
    remote_images: bool | None = None
    api_keys_enabled: bool | None = None


class Setup(RegisterRequest):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")


class Invite(BaseModel):
    nickname: str
    email: EmailStr


@router.get("")
async def status(response: Response, db: AsyncSession = Depends(get_session)):
    config = await instance_config(db)
    response.headers["Cache-Control"] = "no-store"
    return dict(name=config.name, private=config.private, mail=bool(settings.smtp_host),
                setup_required=config.private and config.owner_id is None,
                registration_open=config.registration_open and not config.private,
                comments_open=config.comments_open, remote_images=config.remote_images,
                api_keys_enabled=config.api_keys_enabled)


async def create_account(db, data: RegisterRequest) -> User:
    if len(data.password.encode()) > 72 or len(data.email) > 255:
        raise HTTPException(422, "Email or password too long")
    user = User(nickname=data.nickname, email=data.email, locally_approved=True,
                password_hash=hash_password(data.password))
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Nickname or email already registered") from None
    return user


@router.post("/setup", status_code=201)
@limiter.limit("5/minute")
async def setup(request: Request, data: Setup, x_setup_token: str = Header(""),
                db: AsyncSession = Depends(get_session)):
    if len(settings.setup_token.strip()) < 32 or not secrets.compare_digest(
        settings.setup_token.encode(), x_setup_token.encode()
    ):
        raise HTTPException(403, "Invalid setup code")
    config = await instance_config(db, lock=True)
    if not config.private or config.owner_id is not None or await db.scalar(select(User.id).limit(1)):
        raise HTTPException(409, "Setup unavailable")
    user = await create_account(db, data)
    config.name = data.name.strip()
    config.owner_id = user.id
    await db.commit()
    return {"id": user.id}


@router.patch("", status_code=204)
async def configure(data: Policy, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    if data.registration_open and (config.private or (not config.registration_open and not settings.smtp_host)):
        raise HTTPException(409, "Open registration requires a public installation with SMTP")
    config.name = data.name.strip()
    config.registration_open = data.registration_open
    for field in ("comments_open", "api_keys_enabled", "remote_images"):
        value = getattr(data, field)
        if value is not None:
            setattr(config, field, value)
    await db.commit()


@router.get("/overview")
async def overview(response: Response, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    totals = select(
        select(func.count(User.id)).scalar_subquery().label("users"),
        select(func.count(Article.id)).where(Article.deleted_at.is_(None)).scalar_subquery().label("articles"),
        select(func.count(Project.id)).where(Project.deleted_at.is_(None)).scalar_subquery().label("projects"),
        select(func.count(AuthSession.id)).where(
            AuthSession.revoked_at.is_(None), AuthSession.expires_at > utcnow()
        ).scalar_subquery().label("sessions"),
        select(func.coalesce(func.sum(ArticleImage.file_size), 0)).scalar_subquery().label("images_bytes"),
    )
    return dict((await db.execute(totals)).mappings().one())


@router.get("/users")
async def users(response: Response, q: str = Query("", max_length=80), offset: int = Query(0, ge=0),
                config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    pending = select(VerificationToken.id).where(
        VerificationToken.user_id == User.id, VerificationToken.purpose == "activation",
        VerificationToken.used.is_(False)).exists()
    rows = await db.execute(select(User.id, User.nickname, User.email_verified, User.locally_approved,
                                   User.suspended, pending.label("pending"))
                            .where(User.nickname.icontains(q.strip(), autoescape=True))
                            .order_by(User.id.desc()).offset(offset).limit(50))
    return [dict(row) for row in rows.mappings()]


class Access(BaseModel):
    suspended: bool


@router.patch("/users/{uid}", status_code=204)
async def change_access(uid: int, data: Access, config: Instance = Depends(owner),
                        db: AsyncSession = Depends(get_session)):
    if uid == config.owner_id:
        raise HTTPException(409, "Cannot suspend the owner")
    account = await db.get(User, uid, with_for_update=True)
    if not account:
        raise HTTPException(404)
    account.suspended = data.suspended
    if data.suspended:
        await revoke_sessions(db, uid)
    await db.commit()


@router.post("/invitations", status_code=201)
async def invite(data: Invite, response: Response, config: Instance = Depends(owner),
                 db: AsyncSession = Depends(get_session)):
    password = generate_token() + "1a"
    try:
        account = RegisterRequest(nickname=data.nickname, email=data.email, password=password,
                                  confirm_password=password)
    except ValueError:
        raise HTTPException(422, "Invalid nickname") from None
    if await db.scalar(select(User.id).where(func.lower(User.email) == account.email)):
        raise HTTPException(409, "Email already registered")
    user = await create_account(db, account)
    return await activation(db, user.id, response)


@router.post("/invitations/{uid}")
async def renew(uid: int, response: Response, config: Instance = Depends(owner),
                db: AsyncSession = Depends(get_session)):
    previous = await db.scalar(select(VerificationToken).where(
        VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
        VerificationToken.used.is_(False)).with_for_update())
    if not previous:
        raise HTTPException(409, "Invitation no longer pending")
    previous.used = True
    return await activation(db, uid, response)


async def activation(db, uid, response):
    token = generate_token()
    db.add(VerificationToken(user_id=uid, token=token, purpose="activation",
                             expires_at=utcnow() + timedelta(hours=24)))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"token": token}
