"""Additional sign-in methods for explicitly linked, activated accounts."""
import asyncio
import base64
import hashlib
import json
import secrets
import ssl
from typing import Literal
from urllib.parse import urlencode, urlsplit

import httpx
import jwt
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import smtp
from app.auth import generate_token, verify_password_async
from app.auth_sessions import client_details, issue_session, revoke_sessions
from app.config import settings
from app.database import get_session
from app.instance import instance_config
from app.models import ExternalIdentity, IdentityProvider, ModerationEvent, User, VerificationToken
from app.rate_limit import limiter
from app.routers.auth import get_account_user
from app.routers.instance import owner

router = APIRouter(prefix="/api/identity", tags=["identity"])
Kind = Literal["oidc", "ldap"]
COOKIE = "tc_oidc"
COOKIE_PATH = "/api/identity/complete"


def callback():
    return settings.frontend_url.rstrip("/") + "/login"


def endpoint(url: str, scheme="https"):
    parts = urlsplit(url)
    if (parts.scheme != scheme or not parts.hostname or parts.username is not None
            or parts.query or parts.fragment or any(c.isspace() or c == chr(92) for c in url)):
        raise ValueError
    if scheme == "ldaps" and (parts.path or not 1 <= (parts.port or 636) <= 65535):
        raise ValueError
    return url


def key():
    cipher = smtp.cipher()
    if not cipher:
        raise HTTPException(503, "Encryption key unavailable")
    return cipher


class Provider(BaseModel):
    endpoint: str = Field(max_length=512)
    client_id: str = Field(default="", max_length=255)
    secret: SecretStr = SecretStr("")
    password: SecretStr


@router.get("", dependencies=[Depends(owner)])
async def providers(response: Response, db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    return dict(callback=callback(), available=bool(smtp.cipher()), items=[
        dict(kind=p.kind, endpoint=p.endpoint, client_id=p.client_id)
        for p in await db.scalars(select(IdentityProvider))])


@router.patch("/provider/{kind}", dependencies=[Depends(owner)], status_code=204)
@limiter.limit("5/minute")
async def configure(request: Request, kind: Kind, data: Provider, actor: User = Depends(get_account_user),
                    db: AsyncSession = Depends(get_session)):
    password = data.password.get_secret_value()
    if len(password.encode()) > 72 or not await verify_password_async(password, actor.password_hash):
        raise HTTPException(403)
    await instance_config(db, lock=True)
    provider = await db.get(IdentityProvider, kind, with_for_update=True)
    if not data.endpoint:
        if provider:
            await db.delete(provider)
    else:
        try:
            url = endpoint(data.endpoint.rstrip("/"), "ldaps" if kind == "ldap" else "https")
        except ValueError:
            raise HTTPException(422, "Invalid provider address") from None
        client = data.client_id.strip() if kind == "oidc" else ""
        if kind == "oidc" and not client:
            raise HTTPException(422)
        if provider and (provider.endpoint != url or provider.client_id != client):
            raise HTTPException(409, "Disable the previous provider before replacing it")
        if not provider:
            provider = IdentityProvider(kind=kind, endpoint=url, client_id=client, encrypted="")
            db.add(provider)
        provider.revision = generate_token()
        if kind == "oidc" and data.secret.get_secret_value():
            provider.encrypted = key().encrypt(data.secret.get_secret_value().encode()).decode()
        if kind == "oidc" and not provider.encrypted:
            raise HTTPException(422)
    db.add(ModerationEvent(actor_id=actor.id, target_id=actor.id, action="provider"))
    await db.commit()


class Link(BaseModel):
    subject: str = Field(max_length=512)
    password: SecretStr


@router.patch("/link/{kind}/{uid}", status_code=204)
@limiter.limit("10/minute")
async def link(request: Request, kind: Kind, uid: int, data: Link, config=Depends(owner),
               actor: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    password = data.password.get_secret_value()
    if len(password.encode()) > 72 or not await verify_password_async(password, actor.password_hash):
        raise HTTPException(403)
    if uid == config.owner_id or not await db.get(IdentityProvider, kind, with_for_update=True):
        raise HTTPException(403)
    account = await db.get(User, uid, with_for_update=True)
    if not account or await db.scalar(select(VerificationToken.id).where(
            VerificationToken.user_id == uid, VerificationToken.purpose == "activation",
            VerificationToken.used.is_(False))):
        raise HTTPException(409)
    current = await db.get(ExternalIdentity, (kind, uid))
    value = data.subject.strip()
    if current:
        await revoke_sessions(db, uid)
        await db.delete(current)
        await db.flush()
    if value:
        db.add(ExternalIdentity(kind=kind, user_id=uid, subject=value))
    db.add(ModerationEvent(actor_id=actor.id, target_id=uid, action="identity"))
    try:
        await db.commit()
    except IntegrityError:
        raise HTTPException(409) from None


async def authorize(db, request, response, provider, revision, subject):
    await db.refresh(provider, with_for_update=True)
    if provider.revision != revision:
        raise HTTPException(401)
    uid = await db.scalar(select(ExternalIdentity.user_id).where(
        ExternalIdentity.kind == provider.kind, ExternalIdentity.subject == subject))
    account = await db.get(User, uid, with_for_update=True) if uid else None
    if (not account or account.suspended or not account.can_participate
            or uid == (await instance_config(db)).owner_id):
        raise HTTPException(401, "Identity not linked")
    token = await issue_session(db, uid, client_details(request))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"access_token": token}


def bind(url, subject, password):
    from ldap3 import Connection, NONE, SIMPLE, Server, Tls
    parts = urlsplit(url)
    server = Server(parts.hostname, port=parts.port or 636, use_ssl=True, get_info=NONE,
                    tls=Tls(validate=ssl.CERT_REQUIRED), connect_timeout=5)
    conn = Connection(server, user=subject, password=password, authentication=SIMPLE,
                      auto_referrals=False, receive_timeout=5)
    try:
        return conn.bind()
    finally:
        conn.unbind()


class DirectoryLogin(BaseModel):
    identifier: str = Field(min_length=1, max_length=255)
    password: SecretStr


@router.post("/ldap")
@limiter.limit("10/minute")
async def directory(request: Request, response: Response, data: DirectoryLogin, db: AsyncSession = Depends(get_session)):
    provider = await db.get(IdentityProvider, "ldap")
    match = User.nickname == data.identifier
    if "@" in data.identifier:
        match = func.lower(User.email) == data.identifier.lower()
    subject = await db.scalar(select(ExternalIdentity.subject).join(User, User.id == ExternalIdentity.user_id)
                              .where(ExternalIdentity.kind == "ldap", match, User.suspended.is_(False)))
    password = data.password.get_secret_value()
    if not provider or not subject or not password or len(password) > 1024:
        raise HTTPException(401)
    revision = provider.revision
    try:
        accepted = await asyncio.to_thread(bind, provider.endpoint, subject, password)
    except Exception:
        accepted = False
    if not accepted:
        raise HTTPException(401)
    return await authorize(db, request, response, provider, revision, subject)


async def discover(client, provider):
    result = await client.get(provider.endpoint + "/.well-known/openid-configuration")
    metadata = result.raise_for_status().json()
    if metadata["issuer"] != provider.endpoint:
        raise ValueError
    return {name: endpoint(metadata[name]) for name in ("authorization_endpoint", "token_endpoint", "jwks_uri")}


@router.get("/start")
@limiter.limit("10/minute")
async def start(request: Request, db: AsyncSession = Depends(get_session)):
    provider = await db.get(IdentityProvider, "oidc")
    if not provider:
        raise HTTPException(404)
    try:
        async with httpx.AsyncClient(timeout=6) as client:
            metadata = await discover(client, provider)
    except (ValueError, KeyError, TypeError, httpx.HTTPError):
        raise HTTPException(503, "Provider unavailable") from None
    flow = dict(state=generate_token(), nonce=generate_token(), verifier=generate_token(), revision=provider.revision)
    digest = hashlib.sha256(flow["verifier"].encode()).digest()
    params = dict(response_type="code", scope="openid", client_id=provider.client_id,
                  redirect_uri=callback(), state=flow["state"], nonce=flow["nonce"],
                  code_challenge_method="S256", code_challenge=base64.urlsafe_b64encode(digest).decode().rstrip("="))
    response = RedirectResponse(metadata["authorization_endpoint"] + "?" + urlencode(params), status_code=302)
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(COOKIE, key().encrypt(json.dumps(flow).encode()).decode(), httponly=True,
                        secure=callback().startswith("https://"), samesite="lax", max_age=300, path=COOKIE_PATH)
    return response


class Code(BaseModel):
    code: str = Field(min_length=1, max_length=4096)
    state: str = Field(min_length=1, max_length=128)


async def exchange(provider, code, flow):
    async with httpx.AsyncClient(timeout=6) as client:
        metadata = await discover(client, provider)
        result = await client.post(metadata["token_endpoint"],
            auth=(provider.client_id, key().decrypt(provider.encrypted.encode()).decode()),
            data=dict(grant_type="authorization_code", code=code, redirect_uri=callback(), code_verifier=flow["verifier"]))
        token = result.raise_for_status().json()["id_token"]
        jwks = (await client.get(metadata["jwks_uri"])).raise_for_status().json()
    kid = jwt.get_unverified_header(token)["kid"]
    signing = next((item for item in jwks["keys"] if item.get("kid") == kid and item.get("kty") == "RSA"
                   and item.get("use", "sig") == "sig" and item.get("alg", "RS256") == "RS256"), None)
    if not signing:
        raise ValueError
    claims = jwt.decode(token, jwt.PyJWK.from_dict(signing).key, algorithms=["RS256"],
                        issuer=provider.endpoint, audience=provider.client_id,
                        options={"require": ["iss", "aud", "exp", "iat", "sub", "nonce"]})
    if (claims["nonce"] != flow["nonce"] or claims.get("azp", provider.client_id) != provider.client_id
            or (isinstance(claims["aud"], list) and len(claims["aud"]) > 1 and "azp" not in claims)
            or not isinstance(claims["sub"], str) or not claims["sub"]):
        raise ValueError
    return claims["sub"]


@router.post("/complete")
@limiter.limit("10/minute")
async def complete(request: Request, response: Response, data: Code, db: AsyncSession = Depends(get_session)):
    provider = await db.get(IdentityProvider, "oidc")
    if not provider:
        raise HTTPException(404)
    try:
        flow = json.loads(key().decrypt(request.cookies.get(COOKIE, "").encode(), ttl=300))
        if not secrets.compare_digest(flow["state"], data.state) or flow["revision"] != provider.revision:
            raise ValueError
        subject = await exchange(provider, data.code, flow)
    except (InvalidToken, ValueError, TypeError, KeyError, StopIteration, httpx.HTTPError, jwt.PyJWTError):
        raise HTTPException(401, "Sign-in failed") from None
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return await authorize(db, request, response, provider, flow["revision"], subject)
