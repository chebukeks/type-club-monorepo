"""Run in a dedicated process against a disposable, empty PostgreSQL cluster."""
import asyncio
import os
import secrets
import tempfile

import asyncpg
from fastapi.testclient import TestClient

# No fallback to the application's database.
url = os.environ["INSTANCE_TEST_DATABASE"]
assert url.startswith("postgresql://") and url.endswith("/instance_test")
os.environ.update(DATABASE_URL=url.replace("postgresql:", "postgresql+asyncpg:"),
                  JWT_SECRET_KEY=secrets.token_hex(32), SERVICE_TOKEN=secrets.token_hex(32),
                  SMTP_HOST="", SETUP_TOKEN=secrets.token_hex(32), DEBUG="false")

from app.main import app
from app.database import engine
from app.config import settings


async def prepare():
    conn = await asyncpg.connect(url)
    try:
        assert not await conn.fetchval("SELECT to_regclass('typeclub_users')"), "Expected empty test database"
        await conn.execute("CREATE DATABASE instance_legacy")
    finally:
        await conn.close()


def run(client):
    password = secrets.token_hex(20) + "a1"
    credentials = dict(email="user@example.com", password=password)
    account = dict(**credentials, nickname="owner", confirm_password=password)
    setup = dict(**account, name="Team")
    header = {"X-Setup-Token": settings.setup_token}
    assert client.get("/api/instance").json()["setup_required"]
    assert client.post("/api/auth/register", json=account).status_code == 403
    assert client.post("/api/instance/setup", json=setup).status_code == 403
    assert client.post("/api/instance/setup", json=setup, headers=header).status_code == 201
    assert client.post("/api/instance/setup", json=setup, headers=header).status_code == 409
    assert not client.get("/api/instance").json()["setup_required"]
    for path in ["/api/articles", "/api/projects/1/public", "/api/users/owner", "/uploads/a.png",
                 "/api/articles/shared/test", "/api/instance/users"]:
        assert client.get(path).status_code == 401, path
    for path in ["/api/og/owner", "/api/og-image/owner", "/api/sitemap.xml"]:
        assert client.get(path).status_code == 404, path
    token = client.post("/api/auth/login", json=credentials).json()["access_token"]
    owner = {"Authorization": "Bearer " + token}
    me = client.get("/api/auth/me", headers=owner).json()
    assert me["instance_owner"] and me["can_participate"] and not me["email_verified"]
    assert client.patch("/api/instance", headers=owner, json=dict(name="Org", registration_open=True)).status_code == 409
    assert client.patch("/api/instance", headers=owner, json=dict(name="Org", registration_open=False)).status_code == 204
    assert client.get("/api/instance").json()["name"] == "Org"
    article = client.post("/api/articles", json=dict(title="Notes", content="Text"), headers=owner)
    assert article.status_code == 201, article.status_code
    aid = article.json()["id"]
    overview = client.get("/api/instance/overview", headers=owner).json()
    assert overview["articles"] == overview["users"] == overview["sessions"] == 1
    assert client.post("/api/api-keys", headers=owner, json=dict(name="Initial")).status_code == 403
    assert client.post(f"/api/articles/{aid}/images/from-url", headers=owner,
                       json=dict(url="https://example.com/image.png")).status_code == 403
    policy = dict(name="Org", registration_open=False, comments_open=False, api_keys_enabled=True)
    assert client.patch("/api/instance", headers=owner, json=policy).status_code == 204
    assert client.post(f"/api/articles/{aid}/comments", headers=owner, json=dict(content="Comment")).status_code == 403
    key = client.post("/api/api-keys", headers=owner, json=dict(name="Reader")).json()["token"]
    key_header = {"Authorization": "Bearer " + key}
    assert client.get("/api/instance/overview", headers=key_header).status_code == 403
    assert client.get("/api/articles/my", headers=key_header).status_code == 200
    policy.update(api_keys_enabled=False, comments_open=True)
    assert client.patch("/api/instance", headers=owner, json=policy).status_code == 204
    assert client.get("/api/articles/my", headers=key_header).status_code == 401
    assert client.post(f"/api/articles/{aid}/comments", headers=owner, json=dict(content="Comment")).status_code == 201
    identity = f"/api/articles/{aid}/collaboration-identity"
    service = {"Authorization": "Bearer " + settings.service_token}
    assert client.post(identity, headers={**service, "X-Guest-Token": "guest"}).status_code == 403
    assert client.post(identity, headers={**service, "X-User-Token": token}).status_code == 200
    image = client.post(f"/api/articles/{aid}/images", headers=owner,
                        files={"file": ("sample.png", b"\x89PNG\r\n\x1a\n" + bytes(32), "image/png")})
    assert image.status_code == 200, image.status_code
    path = image.json()["url"]
    assert client.get(path).status_code == 200
    invite = dict(nickname="member", email="test@example.com")
    old = client.post("/api/instance/invitations", headers=owner, json=invite).json()["token"]
    member = client.get("/api/instance/users", headers=owner).json()[0]
    assert member["pending"]
    renew = "/api/instance/invitations/" + str(member["id"])
    new = client.post(renew, headers=owner).json()["token"]
    for code, expected in [(old, 400), (new, 200), (new, 400)]:
        result = client.post("/api/auth/reset-password",
                             json=dict(token=code, password=password, confirm_password=password))
        assert result.status_code == expected, result.status_code
    assert client.post(renew, headers=owner).status_code == 409
    accounts = "/api/instance/users"
    assert client.get(accounts + "?q=MEM", headers=owner).json()[0]["id"] == member["id"]
    assert client.get(accounts + "?q=_", headers=owner).json() == []
    block = dict(suspended=True)
    assert client.patch(accounts + "/" + str(me["id"]), headers=owner, json=block).status_code == 409
    assert client.post("/api/auth/logout", headers=owner).status_code == 204
    assert client.get(path).status_code == 401
    login = client.post("/api/auth/login", json=dict(email=invite["email"], password=password))
    other = {"Authorization": "Bearer " + login.json()["access_token"]}
    assert client.get("/api/auth/me", headers=other).json()["can_participate"]
    assert client.get(path).status_code == 404
    assert client.get("/api/instance/users", headers=other).status_code == 403
    assert client.get("/api/articles/my", headers=other).status_code == 200
    token = client.post("/api/auth/login", json=credentials).json()["access_token"]
    owner = {"Authorization": "Bearer " + token}
    target = accounts + "/" + str(member["id"])
    assert client.patch(target, headers=other, json=block).status_code == 403
    assert client.patch(target, headers=owner, json=block).status_code == 204
    assert client.get("/api/auth/me", headers=other).status_code == 401
    assert client.post("/api/auth/login", json=dict(email=invite["email"], password=password)).status_code == 401
    assert client.patch(target, headers=owner, json=dict(suspended=False)).status_code == 204
    assert client.get("/api/auth/me", headers=other).status_code == 401
    assert client.post("/api/auth/login", json=dict(email=invite["email"], password=password)).status_code == 200


async def seed_legacy(db, password):
    from app.auth import hash_password
    from app.models import Article
    from app.instance import existing_installation
    from sqlalchemy import text
    async with db.begin() as conn:
        # Reproduce the old account table without either new column. No instance row.
        await conn.execute(text("""CREATE TABLE typeclub_users (
            id SERIAL PRIMARY KEY, nickname VARCHAR(255) UNIQUE NOT NULL,
            email VARCHAR(255) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL,
            email_verified BOOLEAN NOT NULL, role VARCHAR(20) NOT NULL DEFAULT 'user',
            avatar_url VARCHAR(500), bio TEXT, legacy_sessions_revoked_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT NOW())"""))
        assert await existing_installation(conn)
        await conn.execute(text("""INSERT INTO typeclub_users
            (nickname, email, password_hash, email_verified, role)
            VALUES ('editor', 'support@example.com', :hash, TRUE, 'moderator')"""),
            {"hash": hash_password(password)})
        await conn.execute(text("""CREATE TABLE typeclub_projects (
            id SERIAL PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES typeclub_users(id),
            name VARCHAR(120) NOT NULL, listed BOOLEAN NOT NULL)"""))
        await conn.execute(text("""INSERT INTO typeclub_projects (owner_id, name, listed)
            VALUES (1, 'Published', TRUE), (1, 'Hidden', FALSE)"""))
        await conn.run_sync(Article.__table__.create)
        await conn.execute(Article.__table__.insert().values(
            author_id=1, title="Existing", content="Original", access_state="public",
            slug="existing", published_title="Existing", published_content="Original",
            share_token=secrets.token_urlsafe(24), share_role="editor", share_authenticated_only=False))
    await db.dispose()


def legacy():
    from unittest.mock import patch
    from app.claim_owner import claim
    from app.database import async_session
    from sqlalchemy.ext.asyncio import create_async_engine
    db = create_async_engine(settings.database_url.replace("/instance_test", "/instance_legacy"))
    password = secrets.token_hex(16) + "a1"
    asyncio.run(seed_legacy(db, password))
    async_session.configure(bind=db)
    with patch("app.main.engine", db), TestClient(app) as client:
        status = client.get("/api/instance").json()
        assert status["registration_open"] and not status["private"] and not status["setup_required"]
        assert status["api_keys_enabled"] and status["remote_images"] and status["comments_open"]
        assert client.get("/api/articles").json()[0]["title"] == "Existing"
        credentials = dict(email="support@example.com", password=password)
        setup = dict(**credentials, confirm_password=password, nickname="editor", name="New")
        assert client.post("/api/instance/setup", json=setup,
                           headers={"X-Setup-Token": settings.setup_token}).status_code == 409
        token = client.post("/api/auth/login", json=credentials).json()["access_token"]
        headers = {"Authorization": "Bearer " + token}
        me = client.get("/api/auth/me", headers=headers).json()
        assert me["role"] == "moderator" and not me["instance_owner"] and me["email_verified"]
        reader = client.get("/api/projects/1", headers=headers).json()["reader_token"]
        assert "reader_token" not in client.get("/api/projects/2", headers=headers).json()
        assert client.get("/api/projects/1/public").status_code == 404
        assert client.get(f"/api/projects/{reader}/public").json()["name"] == "Published"
        rotated = client.post("/api/projects/1/reader-link", headers=headers).json()["reader_token"]
        assert client.get(f"/api/projects/{reader}/public").status_code == 404
        assert client.get(f"/api/projects/{rotated}/public").status_code == 200
        assert client.get("/api/instance/users", headers=headers).status_code == 403
        assert not client.get("/api/articles/1/share-link", headers=headers).json()["authenticated_only"]
        client.portal.call(claim, 1)
        assert client.get("/api/auth/me", headers=headers).json()["instance_owner"]
        assert client.patch("/api/instance", headers=headers,
                            json=dict(registration_open=False, name="Legacy")).status_code == 204
        assert client.get("/api/articles").json()[0]["title"] == "Existing"
        assert client.post("/api/auth/register", json=setup).status_code == 403
        client.portal.call(db.dispose)


if __name__ == "__main__":
    asyncio.run(prepare())
    with tempfile.TemporaryDirectory() as folder:
        settings.uploads_dir = folder
        from app.instance import InstanceUploads
        for route in app.routes:
            if isinstance(getattr(route, "app", None), InstanceUploads):
                route.app = InstanceUploads(directory=folder)
        with TestClient(app) as client:
            run(client)
            client.portal.call(engine.dispose)
    legacy()
    print("Private setup, owner, invitations, restricted content, uploads and legacy policy passed")
