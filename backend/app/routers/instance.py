import asyncio
import base64
import io
import secrets
from datetime import timedelta
from typing import Literal

import httpx
from PIL import Image

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from sqlalchemy.ext.asyncio import AsyncSession

from app import storage_report, member_files, smtp, request_policy
from app.auth import generate_token, hash_password_async, verify_password_async
from app.auth_sessions import revoke_sessions, utcnow
from app.config import settings
from app.database import get_session
from app.instance import check_registration_domain, domain_name, instance_config
from app.models import ExternalIdentity, IdentityProvider, Review, MemberGroup, Membership, Article, ArticleImage, ArticleView, Comment, AuthSession, Instance, LoginBrand, MailConfig, ModerationEvent, Project, User, VerificationToken
from app.rate_limit import limiter
from app.routers.auth import get_account_user, get_verified_user, authenticate_user
from app.schemas import RegisterRequest

router = APIRouter(prefix="/api/instance", tags=["instance"])


async def service_access(request: Request, db: AsyncSession = Depends(get_session)):
    path = request.url.path.rstrip("/")
    if path in {"/api/health", "/api/instance", "/api/auth/login", "/api/auth/me", "/api/auth/logout"}:
        yield
        return
    config = await instance_config(db)
    exports = request_policy.exports_enabled.set(config.exports_enabled)
    review = request_policy.review_required.set(config.publication_policy == "review")
    try:
        await enforce_service_access(path, config, db, request)
        yield
    finally:
        request_policy.exports_enabled.reset(exports)
        request_policy.review_required.reset(review)


async def enforce_service_access(path, config, db, request):
    if (not config.exports_enabled and path.startswith("/api/file-sync/")
            and not path.startswith("/api/file-sync/internal/") and "/proposals" not in path):
        raise HTTPException(403, "File sync disabled")
    if not config.maintenance or not config.owner_id:
        return
    # Allow in-flight collaboration writes to finish. These routes verify the service credential.
    if path.startswith("/api/articles/") and path.endswith(("/sync-state", "/collaboration-finished")):
        return
    if request.headers.get("authorization"):
        actor = await authenticate_user(request.headers["authorization"], db, request)
        if actor.id == config.owner_id and not getattr(actor, "_api_key", None):
            return
    if path.endswith("/collaboration-identity"):
        raise HTTPException(403, "Maintenance")
    raise HTTPException(503, "Maintenance", headers={"Retry-After": "300"})


async def content_access(request: Request, response: Response, db: AsyncSession = Depends(get_session)):
    if not (await instance_config(db)).private:
        return
    response.headers["Cache-Control"] = "private, no-store"
    auth = request.headers.get("authorization")
    if settings.service_token and auth == "Bearer " + settings.service_token:
        if request.headers.get("x-guest-token"):
            raise HTTPException(403, "Guests disabled")
        return  # Internal routes still check their own service credentials.
    await get_verified_user(await authenticate_user(auth, db, request))


async def public_metadata(request: Request, db: AsyncSession = Depends(get_session)):
    config = await instance_config(db)
    request.state.search_indexing = config.search_indexing and not config.private
    if config.private:
        # Nginx serves the SPA shell on 404 without adding any document metadata.
        raise HTTPException(404)


async def owner(user: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    config = await instance_config(db)
    if user.id != config.owner_id:
        raise HTTPException(403, "Owner access required")
    return config


async def staff(user: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    config = await instance_config(db)
    if config.owner_id is None or (user.id != config.owner_id and not user.can_moderate):
        raise HTTPException(403, "Staff access required")
    return config


class Policy(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    registration_open: bool
    session_minutes: int | None = Field(default=None, ge=0, le=525600)
    allowed_domains: list[str] | None = Field(default=None, max_length=50)
    publication_policy: Literal["all", "trusted", "links", "private", "review"] | None = None
    guest_editing: bool | None = None
    view_tracking: bool | None = None
    search_indexing: bool | None = None
    comments_open: bool | None = None
    remote_images: bool | None = None
    exports_enabled: bool | None = None
    api_keys_enabled: bool | None = None

    @field_validator("allowed_domains")
    @classmethod
    def normalize_domains(cls, domains):
        return sorted({domain_name(domain) for domain in domains}) if domains is not None else None


class StorageLimits(BaseModel):
    image_mb: int = Field(ge=1, le=10)
    article_mb: int = Field(ge=1, le=1000000)
    user_mb: int = Field(ge=0, le=1000000)
    server_mb: int = Field(ge=0, le=100000000)


class StorageSettings(StorageLimits):
    storage_mode: Literal["auto", "filesystem", "quota", "hidden"] | None = None
    storage_warning: int | None = Field(default=None, ge=2, le=100)
    storage_critical: int | None = Field(default=None, ge=1, le=99)


@router.patch("/storage", status_code=204)
async def set_storage(data: StorageSettings, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    await db.refresh(config, with_for_update=True)
    changes = data.model_dump(exclude_none=True)
    if changes.get("storage_critical", config.storage_critical) >= changes.get("storage_warning", config.storage_warning):
        raise HTTPException(422, "Critical threshold must be lower than warning")
    for field, value in changes.items():
        setattr(config, field, value)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="storage"))
    await db.commit()


class Branding(BaseModel):
    welcome: str = Field(max_length=500)
    logo: str | None = Field(default=None, max_length=1400000)


def normalize_logo(value: str) -> str:
    try:
        raw = base64.b64decode(value, validate=True)
        if len(raw) > 1024 * 1024:
            raise ValueError()
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP"]) as image:
            if image.width * image.height > 4_000_000:
                raise ValueError()
            image.thumbnail((256, 256))
            output = io.BytesIO()
            clean = image.convert("RGBA")
            clean.info.clear()
            clean.save(output, format="PNG")
            return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode()
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(422, "Invalid logo") from None


@router.patch("/branding", status_code=204)
async def set_branding(data: Branding, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    brand = await db.get(LoginBrand, 1) or LoginBrand(id=1)
    brand.welcome = data.welcome.strip()
    if "logo" in data.model_fields_set:
        brand.logo = normalize_logo(data.logo) if data.logo else None
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="branding"))
    db.add(brand)
    await db.commit()


class Setup(RegisterRequest):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")


class Service(BaseModel):
    maintenance: bool
    announcement: str = Field(max_length=500)
    trash_days: int = Field(ge=1, le=365)
    backup_schedule: Literal["off", "daily", "weekly"]


@router.patch("/service", status_code=204)
async def service(data: Service, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    if data.backup_schedule != "off" and not settings.backup_dir:
        raise HTTPException(409)
    config.maintenance = data.maintenance
    config.announcement = data.announcement.strip()
    config.trash_days = data.trash_days
    config.backup_schedule = data.backup_schedule
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="service"))
    await db.commit()


class Invite(BaseModel):
    nickname: str
    email: EmailStr


@router.get("")
async def status(response: Response, db: AsyncSession = Depends(get_session)):
    config = await instance_config(db)
    response.headers["Cache-Control"] = "no-store"
    brand = await db.get(LoginBrand, 1)
    return dict(providers=list(await db.scalars(select(IdentityProvider.kind))),
                welcome=brand.welcome if brand else "", logo=brand.logo if brand else None,
                exports_enabled=config.exports_enabled, maintenance=config.maintenance, announcement=config.announcement, trash_days=config.trash_days,
                name=config.name, private=config.private, mail=await smtp.enabled(db),
                administration=config.owner_id is not None,
                setup_required=config.private and config.owner_id is None,
                registration_open=config.registration_open and not config.private,
                publication_policy=config.publication_policy,
                guest_editing=config.guest_editing and not config.private, view_tracking=config.view_tracking,
                search_indexing=config.search_indexing and not config.private,
                comments_open=config.comments_open, remote_images=config.remote_images,
                api_keys_enabled=config.api_keys_enabled)


async def create_account(db, data: RegisterRequest) -> User:
    if len(data.password.encode()) > 72 or len(data.email) > 255:
        raise HTTPException(422, "Email or password too long")
    user = User(nickname=data.nickname, email=data.email, locally_approved=True,
                password_hash=await hash_password_async(data.password))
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
    await db.refresh(config, with_for_update=True)
    if data.registration_open and (config.private or (not config.registration_open and not await smtp.enabled(db))):
        raise HTTPException(409, "Open registration requires a public installation with SMTP")
    if config.private and data.guest_editing:
        raise HTTPException(409, "Guest editing requires a public server")
    disable_guests = not config.private and config.guest_editing and data.guest_editing is False
    if config.private and data.search_indexing:
        raise HTTPException(409, "Private servers cannot be indexed")
    config.name = data.name.strip()
    config.registration_open = data.registration_open
    if data.publication_policy and data.publication_policy != config.publication_policy:
        await db.execute(delete(Review))
    for field in ("exports_enabled", "session_minutes", "allowed_domains", "publication_policy", "view_tracking", "search_indexing", "comments_open", "api_keys_enabled", "remote_images"):
        value = getattr(data, field)
        if value is not None:
            setattr(config, field, value)
    if not config.private and data.guest_editing is not None:
        config.guest_editing = data.guest_editing
    if disable_guests:
        await restrict_guest_links(db)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="policy"))
    await db.commit()
    if disable_guests:
        await disconnect_guests()


async def restrict_guest_links(db: AsyncSession):
    # Re-enabling guest editing must not reactivate old anonymous invitations.
    await db.execute(update(Article).where(Article.share_authenticated_only.is_(False))
                     .values(share_authenticated_only=True, updated_at=Article.updated_at))


def visibility_counts():
    return (
        select(func.count(Article.id)).where(Article.deleted_at.is_(None), Article.access_state == "public")
        .scalar_subquery().label("public_articles"),
        select(func.count(Article.id)).where(Article.deleted_at.is_(None), Article.access_state == "link")
        .scalar_subquery().label("link_articles"),
        select(func.count(Project.id)).where(Project.deleted_at.is_(None), Project.listed.is_(True))
        .scalar_subquery().label("listed_projects"),
    )


class VisibilityChange(BaseModel):
    password: str
    public_articles: int
    link_articles: int
    listed_projects: int


class OpenServer(VisibilityChange):
    confirm_public: Literal[True]


class CloseServer(VisibilityChange):
    confirm_private: Literal[True]


async def change_visibility(data: VisibilityChange, actor: User, config: Instance, db: AsyncSession, *, private: bool):
    if len(data.password.encode()) > 72 or not await verify_password_async(data.password, actor.password_hash):
        raise HTTPException(403, "Password confirmation failed")
    await db.refresh(config, with_for_update=True)
    if config.private == private or config.owner_id != actor.id:
        raise HTTPException(409, "Server visibility changed")
    counts = (await db.execute(select(*visibility_counts()))).mappings().one()
    if any(getattr(data, key) != value for key, value in counts.items()):
        raise HTTPException(409, "Visibility counts changed")
    config.private = private
    config.search_indexing = False
    config.registration_open = False
    if private:
        config.scoped_uploads = True
        await restrict_guest_links(db)
    db.add(ModerationEvent(actor_id=actor.id, target_id=actor.id,
                           action="close_server" if private else "open_server"))
    await db.commit()


@router.post("/open", status_code=204)
@limiter.limit("5/minute")
async def open_server(request: Request, data: OpenServer, actor: User = Depends(get_account_user),
                      config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    await change_visibility(data, actor, config, db, private=False)


@router.post("/close", status_code=204)
@limiter.limit("5/minute")
async def close_server(request: Request, data: CloseServer, actor: User = Depends(get_account_user),
                       config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    await change_visibility(data, actor, config, db, private=True)
    await disconnect_guests()


async def disconnect_guests():
    # Older collaboration servers also revalidate each socket on heartbeat.
    if settings.service_token:
        try:
            async with httpx.AsyncClient(timeout=3, trust_env=False) as client:
                await client.post(settings.collab_internal_url.rstrip("/") + "/internal/disconnect-guests",
                                  headers={"Authorization": "Bearer " + settings.service_token})
        except httpx.HTTPError:
            pass


@router.get("/diagnostics")
async def diagnostics(response: Response, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    database = await db.scalar(select(func.version())) is not None
    uploads = await storage_report.bounded(storage_report.writable, settings.uploads_dir, fallback=False)
    mail = "configured" if settings.smtp_host else "off"
    if not settings.smtp_host and (profile := await db.get(MailConfig, 1)):
        try:
            smtp.unseal(profile)
            mail = "configured"
        except ValueError:
            mail = "error"
    try:
        async with httpx.AsyncClient(timeout=3, trust_env=False) as client:
            check = await client.get(settings.collab_internal_url.rstrip("/") + "/health")
            collab = check.status_code == 200 and check.json() == {"service": "collab-server", "status": "ok"}
    except (httpx.HTTPError, ValueError):
        collab = False
    return dict(database=database, uploads=uploads, collab=collab, mail=mail)


@router.get("/overview")
async def overview(response: Response, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    since = utcnow() - timedelta(days=7)
    totals = select(
        select(func.count(func.distinct(AuthSession.user_id))).where(AuthSession.created_at >= since)
        .scalar_subquery().label("signed_in"),
        select(func.count(Article.id)).where(Article.created_at >= since, Article.deleted_at.is_(None))
        .scalar_subquery().label("new_articles"),
        select(func.count(Comment.id)).where(Comment.created_at >= since).scalar_subquery().label("new_comments"),
        select(func.count(ArticleView.id)).where(ArticleView.viewed_at >= since).scalar_subquery().label("views"),
        *visibility_counts(),
        select(func.count(User.id)).scalar_subquery().label("users"),
        select(func.count(Article.id)).where(Article.deleted_at.is_(None)).scalar_subquery().label("articles"),
        select(func.count(Project.id)).where(Project.deleted_at.is_(None)).scalar_subquery().label("projects"),
        select(func.count(AuthSession.id)).where(
            AuthSession.revoked_at.is_(None), AuthSession.expires_at > utcnow()
        ).scalar_subquery().label("sessions"),
        select(func.coalesce(func.sum(ArticleImage.file_size), 0)).scalar_subquery().label("images_bytes"),
    )
    result = dict((await db.execute(totals)).mappings().one(), allowed_domains=config.allowed_domains)
    result["backup_schedule"] = config.backup_schedule if settings.backup_dir else None
    result["session_minutes"] = config.session_minutes
    result["storage"] = StorageLimits.model_validate(config, from_attributes=True).model_dump()
    result["capacity"] = await storage_report.report(config, result["images_bytes"], settings.uploads_dir)
    return result


@router.get("/users")
async def users(response: Response, group: int | None = None, invitations: bool = False, q: str = Query("", max_length=80), offset: int = Query(0, ge=0),
                actor: User = Depends(get_account_user), config: Instance = Depends(staff),
                db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    activation_query = select(VerificationToken.expires_at).where(
        VerificationToken.user_id == User.id, VerificationToken.purpose == "activation",
        VerificationToken.used.is_(False))
    pending = activation_query.exists()
    query = select(User.id, User.nickname, User.role, User.email_verified, User.locally_approved,
                   User.suspended, pending.label("pending"))
    if actor.id == config.owner_id:
        expiry = activation_query.limit(1).scalar_subquery()
        query = query.add_columns(User.email, User.trusted_author, expiry.label("invite_until"))
        if group:
            query = query.where(User.id.in_(select(Membership.user_id).where(Membership.group_id == group)))
        if invitations:
            query = query.where(pending)
    rows = await db.execute(query.where(User.nickname.icontains(q.strip(), autoescape=True))
                            .order_by(User.id.desc()).offset(offset).limit(50))
    results = [dict(row, owner=row["id"] == config.owner_id) for row in rows.mappings()]
    if actor.id == config.owner_id:
        groups = {row["id"]: [] for row in results}
        for uid, gid in await db.execute(select(Membership.user_id, Membership.group_id)
                                         .where(Membership.user_id.in_(groups.keys()))):
            groups[uid].append(gid)
        identities = {uid: {} for uid in groups}
        for item in await db.scalars(select(ExternalIdentity).where(ExternalIdentity.user_id.in_(groups.keys()))):
            identities[item.user_id][item.kind] = item.subject
        for row in results:
            row["groups"] = groups[row["id"]]
            row["identities"] = identities[row["id"]]
    return results


@router.get("/moderation-log")
async def moderation_log(response: Response, before: int | None = Query(None, gt=0),
                         config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    actor, target = aliased(User), aliased(User)
    event = ModerationEvent
    query = (select(event.id, event.created_at, event.action, event.article_id,
                    event.actor_id, actor.nickname.label("actor"), event.target_id, target.nickname.label("target"))
             .select_from(event)
             .outerjoin(actor, actor.id == event.actor_id)
             .outerjoin(target, target.id == event.target_id))
    if before:
        query = query.where(event.id < before)
    rows = (await db.execute(query.order_by(event.id.desc()).limit(26))).mappings().all()
    return {"items": [dict(row) for row in rows[:25]], "more": len(rows) > 25}


@router.delete("/users/{uid}/sessions", status_code=204)
async def sign_out_user(uid: int, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    if uid == config.owner_id:
        raise HTTPException(409, "Use your own session settings")
    if not await db.get(User, uid, with_for_update=True):
        raise HTTPException(404)
    await revoke_sessions(db, uid)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid, action="logout"))
    await db.commit()


class RoleChange(BaseModel):
    role: Literal["user", "moderator"]


@router.post("/users/{uid}/reset-password")
async def issue_password_reset(uid: int, response: Response, config: Instance = Depends(owner),
                               db: AsyncSession = Depends(get_session)):
    if uid == config.owner_id:
        raise HTTPException(409, "Use your account settings")
    account = await db.get(User, uid, with_for_update=True)
    if not account:
        raise HTTPException(404, "User not found")
    pending = await db.scalar(select(VerificationToken.id).where(
        VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
        VerificationToken.used.is_(False)))
    if pending or account.suspended or not account.can_participate:
        raise HTTPException(409, "Account is not active")
    await db.execute(update(VerificationToken).where(
        VerificationToken.user_id == uid, VerificationToken.purpose == "password_reset",
        VerificationToken.used.is_(False)).values(used=True))
    token = generate_token()
    db.add(VerificationToken(user_id=uid, token=token, purpose="password_reset",
                             expires_at=utcnow() + timedelta(minutes=15)))
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid, action="password_reset"))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"token": token}


class AuthorTrust(BaseModel):
    trusted: bool


@router.patch("/users/{uid}/trust", status_code=204)
async def change_trust(uid: int, data: AuthorTrust, config: Instance = Depends(owner),
                       db: AsyncSession = Depends(get_session)):
    if uid == config.owner_id:
        raise HTTPException(409, "Owner is already trusted")
    account = await db.get(User, uid, with_for_update=True)
    if not account:
        raise HTTPException(404)
    if data.trusted:
        pending = await db.scalar(select(VerificationToken.id).where(
            VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
            VerificationToken.used.is_(False)))
        if pending or account.suspended or not account.can_participate:
            raise HTTPException(409, "An active account is required")
    if account.trusted_author != data.trusted:
        account.trusted_author = data.trusted
        db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid,
                               action="trust" if data.trusted else "untrust"))
    await db.commit()


@router.patch("/users/{uid}/role", status_code=204)
async def change_role(uid: int, data: RoleChange, config: Instance = Depends(owner),
                      db: AsyncSession = Depends(get_session)):
    if uid == config.owner_id:
        raise HTTPException(409, "Cannot change owner role")
    account = await db.get(User, uid, with_for_update=True)
    if not account:
        raise HTTPException(404)
    if data.role == "moderator":
        pending = await db.scalar(select(VerificationToken.id).where(
            VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
            VerificationToken.used.is_(False)))
        if pending or account.suspended or not account.can_participate:
            raise HTTPException(409, "An active account is required")
    if account.role != data.role:
        db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid,
                               action="promote" if data.role == "moderator" else "demote"))
    account.role = data.role
    await db.commit()


class Access(BaseModel):
    suspended: bool


@router.patch("/users/{uid}", status_code=204)
async def change_access(uid: int, data: Access, config: Instance = Depends(staff),
                        actor: User = Depends(get_account_user),
                        db: AsyncSession = Depends(get_session)):
    if uid == config.owner_id:
        raise HTTPException(409, "Cannot suspend the owner")
    account = await db.get(User, uid, with_for_update=True)
    if not account:
        raise HTTPException(404)
    if actor.id != config.owner_id:
        if uid == actor.id or account.role != "user" or not data.suspended:
            raise HTTPException(403, "Only the owner may perform this action")
    if account.suspended != data.suspended:
        db.add(ModerationEvent(actor_id=actor.id, target_id=uid,
                               action="suspend" if data.suspended else "restore"))
    account.suspended = data.suspended
    if data.suspended:
        await revoke_sessions(db, uid)
    await db.commit()


@router.post("/invitations", status_code=201)
async def invite(data: Invite, response: Response, config: Instance = Depends(owner),
                 db: AsyncSession = Depends(get_session)):
    user = await invite_user(db, config, data)
    return await activation(db, user.id, response)


async def invite_user(db, config, data):
    check_registration_domain(config, data.email)
    password = generate_token() + "1a"
    try:
        account = RegisterRequest(nickname=data.nickname, email=data.email, password=password,
                                  confirm_password=password)
    except ValueError:
        raise HTTPException(422, "Invalid nickname") from None
    if await db.scalar(select(User.id).where(func.lower(User.email) == account.email)):
        raise HTTPException(409, "Email already registered")
    user = await create_account(db, account)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=user.id, action="invite"))
    return user


@router.delete("/invitations/{uid}", status_code=204)
async def revoke_invitation(uid: int, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    token = await db.scalar(select(VerificationToken).where(
        VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
        VerificationToken.used.is_(False)).with_for_update())
    if not token or token.expires_at <= utcnow():
        raise HTTPException(409, "No live invitation")
    token.token = generate_token()
    token.expires_at = utcnow()
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid, action="revoke_invite"))
    await db.commit()


@router.post("/invitations/{uid}")
async def renew(uid: int, response: Response, config: Instance = Depends(owner),
                db: AsyncSession = Depends(get_session)):
    previous = await db.scalar(select(VerificationToken).where(
        VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
        VerificationToken.used.is_(False)).with_for_update())
    if not previous:
        raise HTTPException(409, "Invitation no longer pending")
    check_registration_domain(config, (await db.get(User, uid)).email)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid, action="renew"))
    previous.used = True
    return await activation(db, uid, response)


async def activation(db, uid, response):
    token = generate_token()
    db.add(VerificationToken(user_id=uid, token=token, purpose="activation",
                             expires_at=utcnow() + timedelta(hours=24)))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"token": token}


class GroupName(BaseModel):
    name: str = Field(min_length=1, max_length=64)


@router.get("/groups")
async def groups(config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    return (await db.scalars(select(MemberGroup).order_by(MemberGroup.name))).all()


@router.post("/groups", status_code=201)
async def add_group(data: GroupName, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    if not data.name.strip():
        raise HTTPException(422)
    group = MemberGroup(name=data.name.strip())
    db.add(group)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="group_add"))
    try:
        await db.commit()
    except IntegrityError:
        raise HTTPException(409) from None
    return group


@router.delete("/groups/{gid}", status_code=204)
async def remove_group(gid: int, config: Instance = Depends(owner), db: AsyncSession = Depends(get_session)):
    group = await db.get(MemberGroup, gid, with_for_update=True)
    if not group:
        raise HTTPException(404)
    await db.delete(group)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="group_delete"))
    await db.commit()


@router.patch("/groups/{gid}/{uid}", status_code=204)
async def membership(gid: int, uid: int, join: bool, config: Instance = Depends(owner),
                     db: AsyncSession = Depends(get_session)):
    if not await db.get(MemberGroup, gid, with_for_update=True) or not await db.get(User, uid):
        raise HTTPException(404)
    current = await db.get(Membership, (gid, uid))
    if join == bool(current):
        return
    if join:
        db.add(Membership(group_id=gid, user_id=uid))
    else:
        await db.delete(current)
    db.add(ModerationEvent(actor_id=config.owner_id, target_id=uid, action="join" if join else "leave"))
    await db.commit()


class Batch(BaseModel):
    content: str = Field(max_length=65536)
    group: int | None = None


@router.post("/batch", status_code=201)
@limiter.limit("5/minute")
async def batch(request: Request, response: Response, data: Batch, config: Instance = Depends(owner),
                db: AsyncSession = Depends(get_session)):
    rows = member_files.parse(data.content.encode(), "csv", "invite")
    links = await import_members(db, config, rows, data.group, "invite")
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return links


async def import_members(db, config, rows, group, mode):
    if group is not None and not await db.get(MemberGroup, group, with_for_update=True):
        raise HTTPException(404, "group")
    links = []
    for number, row in enumerate(rows, 2):
        nickname, email = row[0].strip(), row[1].strip()
        try:
            if mode == "register":
                account = RegisterRequest(nickname=nickname, email=email, password=row[2], confirm_password=row[2])
                check_registration_domain(config, account.email)
                if await db.scalar(select(User.id).where(func.lower(User.email) == account.email)):
                    raise HTTPException(409)
                user = await create_account(db, account)
                db.add(ModerationEvent(actor_id=config.owner_id, target_id=user.id, action="register_member"))
            else:
                user = await invite_user(db, config, Invite(nickname=nickname, email=email))
                token = generate_token()
                db.add(VerificationToken(user_id=user.id, token=token, purpose="activation",
                                         expires_at=utcnow() + timedelta(hours=24)))
                links.append(dict(email=user.email, token=token))
            if group:
                db.add(Membership(group_id=group, user_id=user.id))
        except ValueError:
            raise HTTPException(422, f"fields:{number}") from None
        except HTTPException as error:
            reason = {403: "domain", 409: "duplicate"}.get(error.status_code, "fields")
            raise HTTPException(error.status_code, f"{reason}:{number}") from None
    return links


@router.get("/batch/{mode}/{fmt}", dependencies=[Depends(owner)])
async def template(mode: member_files.Mode, fmt: member_files.Format):
    return member_files.download(fmt, mode, member_files.columns(mode))


@router.post("/batch/{mode}/{fmt}", status_code=201)
@limiter.limit("5/minute")
async def upload_batch(request: Request, response: Response, mode: member_files.Mode, fmt: member_files.Format,
                       group: int | None = Query(None, gt=0), config: Instance = Depends(owner),
                       db: AsyncSession = Depends(get_session)):
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > member_files.MAX_BYTES[fmt]:
            raise HTTPException(413, "size")
        content.extend(chunk)
    rows = await asyncio.to_thread(member_files.parse, bytes(content), fmt, mode)
    links = await import_members(db, config, rows, group, mode)
    if mode == "invite":
        base = settings.frontend_url.rstrip("/") + "/reset-password#activate="
        result = member_files.download(fmt, "invitations", ["email", "url"],
                                       [(item["email"], base + item["token"]) for item in links], status=201)
    else:
        response.headers["Cache-Control"] = "no-store"
        result = {"created": len(rows)}
    await db.commit()
    return result
