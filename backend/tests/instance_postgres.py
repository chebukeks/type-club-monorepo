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
                  BACKUP_DIR="", SMTP_HOST="", SMTP_ENCRYPTION_KEY=secrets.token_hex(32), SETUP_TOKEN=secrets.token_hex(32), DEBUG="false")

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


def check_mail(client, owner):
    from unittest.mock import patch
    path = "/api/instance/mail"
    password = secrets.token_hex(24)
    profile = dict(host="smtp.example.com", port=587, mode="starttls", sender="support@example.com",
                   username="mailer", password=password)
    assert client.get(path).status_code == 401
    with patch("app.mail.aiosmtplib.send") as send:
        assert client.post(path + "/test", headers=owner, json=profile).status_code == 204
        assert not client.get("/api/instance").json()["mail"]
        assert client.post(path + "/save", headers=owner, json=profile).status_code == 204
        assert send.call_args.kwargs["start_tls"] and send.call_args.args[0]["To"] == "user@example.com"
        assert client.get("/api/instance").json()["mail"]
        saved = client.get(path, headers=owner).json()["profile"]
        assert "password" not in saved and saved["host"] == profile["host"]
        assert client.post(path + "/test", headers=owner, json=saved).status_code == 204
        assert send.call_args.kwargs["password"] == password
        assert client.post(path + "/save", headers=owner, json=dict(saved, port=465)).status_code == 422
        assert client.post(path + "/save", headers=owner, json=dict(profile, mode="relay")).status_code == 422
        send.side_effect = OSError()
        assert client.post(path + "/save", headers=owner, json=dict(profile, port=25)).status_code == 502
        assert client.get(path, headers=owner).json()["profile"] == saved
    with patch.object(settings, "smtp_host", "mail.example.com"):
        assert client.get(path, headers=owner).json() == {"source": "environment"}
        assert client.delete(path, headers=owner).status_code == 409
    assert client.delete(path, headers=owner).status_code == 204
    assert not client.get("/api/instance").json()["mail"]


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
    import base64
    import io
    from PIL import Image
    image_bytes = io.BytesIO()
    Image.new("RGB", (300, 80)).save(image_bytes, format="PNG")
    branding = "/api/instance/branding"
    style = dict(welcome="Welcome", logo=base64.b64encode(image_bytes.getvalue()).decode())
    assert client.patch(branding, headers=owner, json=dict(style, logo="invalid")).status_code == 422
    assert client.patch(branding, headers=owner, json=style).status_code == 204
    display = client.get("/api/instance").json()
    assert display["welcome"] == "Welcome" and display["logo"].startswith("data:image/png;")
    assert client.patch(branding, headers=owner, json=dict(welcome="", logo=None)).status_code == 204
    assert not client.get("/api/instance").json()["logo"]
    import httpx
    from unittest.mock import patch
    with patch("httpx.AsyncClient.get", return_value=httpx.Response(200, json=dict(service="collab-server", status="ok"))):
        checks = client.get("/api/instance/diagnostics", headers=owner)
        assert checks.json() == dict(database=True, uploads=True, collab=True, mail="off")
    with patch("httpx.AsyncClient.get", side_effect=httpx.TimeoutException("timeout")):
        assert not client.get("/api/instance/diagnostics", headers=owner).json()["collab"]
    backups = "/api/instance/backups"
    assert not client.get(backups, headers=owner).json()["enabled"]
    from pathlib import Path
    with tempfile.TemporaryDirectory() as folder, patch.object(settings, "backup_dir", folder):
        root = Path(folder)
        (root / "heartbeat").touch()
        job = dict(action="create", password=password)
        assert client.post(backups, headers=owner, json=dict(job, password=password+"1")).status_code == 403
        assert client.post(backups, headers=owner, json=job).status_code == 202
        assert client.post(backups, headers=owner, json=job).status_code == 409
        assert client.get(backups, headers=owner).json()["running"]
        file = root / "typeclub-20261228-122300.tar.gz"
        file.write_bytes(b"fixture")
        job.update(action="download", name=file.name)
        assert client.post(backups, headers=owner, json=job).content == b"fixture"
        assert client.post(backups, headers=owner, json=dict(job, action="delete")).status_code == 204
        assert not file.exists()
    index_policy = "/api/index-policy"
    assert "Disallow: /" in client.get("/api/robots.txt").text
    indexing = dict(name="Org", registration_open=False, search_indexing=True)
    assert client.patch("/api/instance", headers=owner, json=indexing).status_code == 409
    assert client.patch("/api/instance", headers=owner, json=dict(indexing, search_indexing=False, guest_editing=True)).status_code == 409
    check_mail(client, owner)
    article = client.post("/api/articles", json=dict(title="Notes", content="Text"), headers=owner)
    assert article.status_code == 201, article.status_code
    aid = article.json()["id"]
    overview = client.get("/api/instance/overview", headers=owner).json()
    assert overview["signed_in"] == overview["new_articles"] == 1
    assert overview["new_comments"] == overview["views"] == 0
    assert "disk_total" not in overview and "disk_free" not in overview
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
    storage = "/api/instance/storage"
    limits = dict(image_mb=10, article_mb=500, user_mb=0, server_mb=0)
    assert overview["storage"] == limits
    assert "capacity" not in client.get("/api/instance").json()
    assert overview["capacity"]["mode"] == "auto"
    assert client.patch(storage, headers=owner, json=dict(limits, storage_warning=5)).status_code == 422
    assert client.patch(storage, headers=owner, json=dict(limits, storage_mode="invalid")).status_code == 422
    for mode in ("filesystem", "quota", "hidden", "auto"):
        updated = dict(limits, storage_mode=mode, storage_warning=25, storage_critical=10)
        assert client.patch(storage, headers=owner, json=updated).status_code == 204
        assert client.patch(storage, headers=owner, json=limits).status_code == 204
        with patch("app.storage_report.source", return_value=("ext4","wsl")), patch(
                "app.storage_report.measure", return_value=dict(total=100, used=92, available=8)):
            result = client.get("/api/instance/overview", headers=owner).json()["capacity"]
            assert result["mode"] == mode and result["warning"] == 25 and result["critical"] == 10
            assert ("disk" in result) == (mode == "filesystem")
            if mode == "filesystem":
                assert result["disk_level"] == "critical"
    with patch("app.storage_report.measure", side_effect=OSError):
        assert client.get("/api/instance/overview", headers=owner).json()["capacity"]["reason"] == "unavailable"
    assert client.patch(storage, headers=owner, json=dict(limits, image_mb=0)).status_code == 422
    for field in ("image", "article", "user", "server"):
        limited = {**limits, field + "_mb": 1}
        assert client.patch(storage, headers=owner, json=limited).status_code == 204
        payload = b"\x89PNG\r\n\x1a\n" + bytes(1024 * 1024 - (7 if field == "image" else 8))
        result = client.post(f"/api/articles/{aid}/images", headers=owner, files={"file": ("quota.png", payload, "image/png")})
        assert result.status_code == 413 and result.json()["detail"] == field + "_limit", result.status_code
    assert client.patch(storage, headers=owner, json=limits).status_code == 204
    assert client.get("/api/instance/overview", headers=owner).json()["images_bytes"] == 40
    assert client.get(path).status_code == 200
    invite = dict(nickname="member", email="test@example.com")
    for domains in [["*.example.com"], ["https://example.com"], [""]]:
        assert client.patch("/api/instance", headers=owner, json=dict(policy, allowed_domains=domains)).status_code == 422
    assert client.patch("/api/instance", headers=owner, json=dict(policy, allowed_domains=["other.example.com"])).status_code == 204
    assert client.post("/api/instance/invitations", headers=owner, json=invite).status_code == 403
    assert "allowed_domains" not in client.get("/api/instance").json()
    assert client.patch("/api/instance", headers=owner, json=dict(policy, allowed_domains=["EXAMPLE.COM", "example.com"])).status_code == 204
    assert client.get("/api/instance/overview", headers=owner).json()["allowed_domains"] == ["example.com"]
    old = client.post("/api/instance/invitations", headers=owner, json=invite).json()["token"]
    member = client.get("/api/instance/users", headers=owner).json()[0]
    assert member["pending"] and member["email"] == invite["email"]
    reset = f"/api/instance/users/{member['id']}/reset-password"
    assert client.post(reset, headers=owner).status_code == 409
    assert client.post(f"/api/instance/users/{me['id']}/reset-password", headers=owner).status_code == 409
    promote = dict(role="moderator")
    assert client.patch(f"/api/instance/users/{member['id']}/role", headers=owner, json=promote).status_code == 409
    renew = "/api/instance/invitations/" + str(member["id"])
    assert client.get("/api/instance/users?invitations=true", headers=owner).json() == [member]
    assert client.delete(renew, headers=owner).status_code == 204
    assert client.delete(renew, headers=owner).status_code == 409
    assert client.post("/api/auth/reset-password", json=dict(token=old, password=password, confirm_password=password)).status_code == 400
    new = client.post(renew, headers=owner).json()["token"]
    for code, expected in [(old, 400), (new, 200), (new, 400)]:
        result = client.post("/api/auth/reset-password",
                             json=dict(token=code, password=password, confirm_password=password))
        assert result.status_code == expected, result.status_code
        if expected == 200:
            assert result.json()["activated_email"] == invite["email"]
            assert result.json()["activated_nickname"] == invite["nickname"]
            assert result.headers["cache-control"] == "no-store"
        else:
            assert "activated_email" not in result.json()
    assert client.post(renew, headers=owner).status_code == 409
    accounts = "/api/instance/users"
    assert client.get(accounts + "?q=MEM", headers=owner).json()[0]["id"] == member["id"]
    assert client.get(accounts + "?q=_", headers=owner).json() == []
    block = dict(suspended=True)
    assert client.patch(accounts + "/" + str(me["id"]), headers=owner, json=block).status_code == 409
    assert client.post("/api/auth/logout", headers=owner).status_code == 204
    assert client.get(path).status_code == 401
    login = client.post("/api/auth/login", json=dict(email=invite["nickname"], password=password))
    assert login.status_code == 200
    other = {"Authorization": "Bearer " + login.json()["access_token"]}
    assert client.get("/api/auth/me", headers=other).json()["can_participate"]
    assert client.get(path).status_code == 404
    assert client.get("/api/instance/users", headers=other).status_code == 403
    assert client.get("/api/articles/my", headers=other).status_code == 200
    token = client.post("/api/auth/login", json=credentials).json()["access_token"]
    owner = {"Authorization": "Bearer " + token}
    target = accounts + "/" + str(member["id"])
    trust = target + "/trust"
    assert client.patch(trust, headers=other, json={"trusted": True}).status_code == 403
    for mode in ("private", "links", "trusted"):
        assert client.patch("/api/instance", headers=owner, json=dict(policy, publication_policy=mode)).status_code == 204
        assert client.post("/api/articles", headers=other, json=dict(title="Denied", access_state="public")).status_code == 403
    assert client.patch(trust, headers=owner, json={"trusted": True}).status_code == 204
    assert client.get("/api/auth/me", headers=other).json()["trusted_author"]
    trusted = client.post("/api/articles", headers=other, json=dict(title="Trusted", access_state="link"))
    assert trusted.status_code == 201
    assert client.patch(trust, headers=owner, json={"trusted": False}).status_code == 204
    assert client.patch("/api/instance", headers=owner, json=dict(policy, publication_policy="all")).status_code == 204
    assert client.patch(target, headers=other, json=block).status_code == 403
    assert client.patch(target + "/role", headers=other, json=promote).status_code == 403
    assert client.patch(target + "/role", headers=owner, json=promote).status_code == 204
    assert client.get("/api/auth/me", headers=other).json()["role"] == "moderator"
    opening = "/api/instance/open"
    confirmation = dict(password=password, confirm_public=True, public_articles=0, link_articles=1, listed_projects=0)
    assert client.post(opening, headers=other, json=confirmation).status_code == 403
    closing = "/api/instance/close"
    close = dict(password=password, confirm_private=True, public_articles=1, link_articles=1, listed_projects=0)
    assert client.post(closing, headers=other, json=close).status_code == 403
    assert client.delete(renew, headers=other).status_code == 403
    assert client.patch(branding, headers=other, json=style).status_code == 403
    assert client.get("/api/instance/diagnostics", headers=other).status_code == 403
    assert client.get(backups, headers=other).status_code == 403
    assert client.patch(storage, headers=other, json=limits).status_code == 403
    staff_list = client.get(accounts, headers=other)
    assert staff_list.status_code == 200 and all("email" not in row for row in staff_list.json())
    assert client.post(reset, headers=other).status_code == 403
    assert client.get("/api/instance/mail", headers=other).status_code == 403
    assert client.get("/api/instance/overview", headers=other).status_code == 403
    assert client.patch("/api/instance", headers=other, json=policy).status_code == 403
    assert client.patch(target, headers=other, json=block).status_code == 403
    assert client.patch(accounts + "/" + str(me["id"]), headers=other, json=block).status_code == 409
    assert client.get(f"/api/articles/{aid}", headers=other).status_code == 403
    assert client.delete(f"/api/articles/{aid}", headers=other).status_code == 403
    assert client.post(f"/api/articles/{aid}/moderate", headers=other, json={"action": "block"}).status_code == 403
    published = client.post("/api/articles", headers=owner, json=dict(title="Published", access_state="public"))
    public_id = published.json()["id"]
    counts = client.get("/api/instance/overview", headers=owner).json()
    assert counts["public_articles"] == 1 and counts["link_articles"] == 1 and counts["listed_projects"] == 0
    assert client.get("/api/instance/overview", headers=other).status_code == 403
    assert client.post(f"/api/articles/{public_id}/moderate", headers=other, json={"action": "block"}).status_code == 200
    assert client.delete(f"/api/articles/{public_id}", headers=other).status_code == 204
    assert client.get("/api/instance/overview", headers=owner).json()["public_articles"] == 0
    third = dict(nickname="reader", email="support@example.com")
    code = client.post("/api/instance/invitations", headers=owner, json=third).json()["token"]
    assert client.post("/api/auth/reset-password", json=dict(token=code, password=password, confirm_password=password)).status_code == 200
    reader = accounts + "/" + str(client.get(accounts, headers=owner).json()[0]["id"])
    session = client.post("/api/auth/login", json=dict(email=third["email"], password=password)).json()
    reader_header = {"Authorization": "Bearer " + session["access_token"]}
    assert client.patch(reader + "/role", headers=other, json=promote).status_code == 403
    assert client.patch(reader + "/role", headers=owner, json=promote).status_code == 204
    assert client.patch(reader, headers=other, json=block).status_code == 403
    assert client.patch(reader + "/role", headers=owner, json=dict(role="user")).status_code == 204
    assert client.patch(reader, headers=other, json=block).status_code == 204
    assert client.get("/api/auth/me", headers=reader_header).status_code == 401
    assert client.post(reader + "/reset-password", headers=owner).status_code == 409
    log = "/api/instance/moderation-log"
    assert client.get(log, headers=other).status_code == 403
    rows = client.get(log, headers=owner).json()["items"]
    assert [row["action"] for row in rows if row["action"] in {"suspend","demote","promote","delete","block","untrust","trust","revoke_invite"}] == ["suspend", "demote", "promote", "delete", "block", "promote", "untrust", "trust", "revoke_invite"]
    assert rows[0]["actor"] == "member" and rows[0]["target"] == "reader"
    assert next(row for row in rows if row["action"] == "delete")["article_id"] == public_id
    assert {"policy", "invite", "renew"} <= {row["action"] for row in rows}
    assert client.get(log + "?before=" + str(rows[0]["id"]), headers=owner).json()["items"] [:len(rows)-1] == rows[1:]
    assert client.patch(reader, headers=other, json=dict(suspended=False)).status_code == 403
    assert client.patch(target + "/role", headers=owner, json=dict(role="user")).status_code == 204
    assert client.get(accounts, headers=other).status_code == 403
    assert client.patch(target, headers=owner, json=block).status_code == 204
    assert client.get("/api/auth/me", headers=other).status_code == 401
    assert client.post("/api/auth/login", json=dict(email=invite["email"], password=password)).status_code == 401
    assert client.patch(target, headers=owner, json=dict(suspended=False)).status_code == 204
    assert client.get("/api/auth/me", headers=other).status_code == 401
    assert client.patch("/api/instance", headers=owner, json=dict(policy, session_minutes=15)).status_code == 204
    signed_in = client.post("/api/auth/login", json=dict(email=invite["email"].upper(), password=password))
    assert signed_in.status_code == 200
    before = {"Authorization": "Bearer " + signed_in.json()["access_token"]}
    from app.auth import decode_jwt
    claims = decode_jwt(signed_in.json()["access_token"])
    assert claims["exp"] - claims["iat"] == 900
    assert client.delete(target + "/sessions", headers=before).status_code == 403
    assert client.delete(target + "/sessions", headers=owner).status_code == 204
    assert client.get("/api/auth/me", headers=before).status_code == 401
    app.state.limiter.reset()
    again = client.post("/api/auth/login", json=dict(email=invite["email"], password=password))
    before = {"Authorization": "Bearer " + again.json()["access_token"]}
    first = client.post(reset, headers=owner)
    assert first.status_code == 200 and first.headers["cache-control"] == "no-store"
    second = client.post(reset, headers=owner).json()["token"]
    assert client.get("/api/auth/me", headers=before).status_code == 200
    assert client.get(log, headers=owner).json()["items"][0]["action"] == "password_reset"
    new_password = password + "2"
    app.state.limiter.reset()
    for code, expected in [(first.json()["token"], 400), (second, 200), (second, 400)]:
        result = client.post("/api/auth/reset-password",
                                json=dict(token=code, password=new_password, confirm_password=new_password))
        assert result.status_code == expected, result.status_code
    assert client.post("/api/auth/login", json=dict(email=invite["email"], password=password)).status_code == 401
    assert client.post("/api/auth/login", json=dict(email=invite["email"], password=new_password)).status_code == 200
    assert client.get("/api/auth/me", headers=before).status_code == 401


    published = client.post("/api/articles", headers=owner, json=dict(title="Welcome", access_state="public"))
    public_id = published.json()["id"]
    public_path = client.post(f"/api/articles/{public_id}/images", headers=owner,
                              files={"file": ("sample.png", b"\x89PNG\r\n\x1a\n" + bytes(32), "image/png")}).json()["url"]
    client.cookies.clear()
    assert client.get(public_path).status_code == 401
    assert client.post(opening, headers=owner, json=confirmation).status_code == 409
    confirmation.update(public_articles=1)
    assert client.post(opening, headers=owner, json=dict(confirmation, password=password+"1")).status_code == 403
    assert client.get("/api/articles").status_code == 401
    assert client.post(opening, headers=owner, json=confirmation).status_code == 204
    assert client.post(opening, headers=owner, json=confirmation).status_code == 409
    status = client.get("/api/instance").json()
    assert not status["private"] and not status["registration_open"] and not status["api_keys_enabled"]
    assert not status["search_indexing"]
    assert client.get("/api/sitemap.xml").status_code == 404
    assert "Sitemap:" not in client.get("/api/robots.txt").text
    assert client.get(index_policy).headers["x-robots-tag"].startswith("noindex")
    assert client.patch("/api/instance", headers=owner, json=indexing).status_code == 204
    assert "Sitemap:" in client.get("/api/robots.txt").text
    slug = published.json()["slug"]
    assert "/owner/" + slug in client.get("/api/sitemap.xml").text
    assert client.get(index_policy, headers={"X-Page-Path": "/owner/" + slug}).headers["x-robots-tag"] == "index, follow"
    assert client.get(index_policy, headers={"X-Page-Path": "/owner/unknown"}).headers["x-robots-tag"].startswith("noindex")
    assert 'content="index,follow"' in client.get("/api/og/owner/" + slug).text
    assert client.patch("/api/instance", headers=owner, json=dict(indexing, search_indexing=False)).status_code == 204
    assert 'content="noindex,follow"' in client.get("/api/og/owner/" + slug).text
    assert client.patch("/api/instance", headers=owner, json=indexing).status_code == 204
    assert client.get("/api/articles").json()[0]["title"] == "Welcome"
    assert client.get(public_path).status_code == 200
    assert client.get(path).status_code == 404
    assert client.get("/api/auth/me", headers=owner).status_code == 200
    assert client.get(path).status_code == 200
    assert client.post("/api/auth/register", json=account).status_code == 403
    assert client.patch("/api/instance", headers=owner, json=dict(name="Org", registration_open=True)).status_code == 409
    assert "open_server" in [row["action"] for row in client.get(log, headers=owner).json()["items"]]

    app.state.limiter.reset()
    assert client.post(closing, headers=owner, json=confirmation).status_code == 422
    assert client.post(closing, headers=owner, json=dict(close, password=password+"1")).status_code == 403
    assert client.post(closing, headers=owner, json=dict(close, public_articles=0)).status_code == 409
    share = f"/api/articles/{public_id}/share-link"
    link = client.post(share, headers=owner, json=dict(role="editor", authenticated_only=False)).json()
    guest = "/api/articles/shared/" + link["token"] + "/guest"
    assert client.post(guest).status_code == 200
    view = f"/api/articles/{public_id}/view"
    assert client.post(view).json()["count"] == 1
    with patch("httpx.AsyncClient.post", return_value=httpx.Response(204)) as notify:
        assert client.patch("/api/instance", headers=owner, json=dict(indexing, guest_editing=False, view_tracking=False)).status_code == 204
        assert notify.called
    assert client.post(view, headers={"User-Agent": "second"}).json()["count"] == 1
    assert client.post(guest).status_code == 403
    assert client.post(share, headers=owner, json=dict(role="editor", authenticated_only=False)).status_code == 403
    assert client.patch("/api/instance", headers=owner, json=dict(indexing, guest_editing=True, view_tracking=True)).status_code == 204
    assert client.post(view, headers={"User-Agent": "second"}).json()["count"] == 2
    assert client.post(guest).status_code == 403
    link = client.post(share, headers=owner, json=dict(role="editor", authenticated_only=False)).json()
    guest = "/api/articles/shared/" + link["token"] + "/guest"
    assert client.post(guest).status_code == 200
    with patch("httpx.AsyncClient.post", return_value=httpx.Response(204)) as notify:
        assert client.post(closing, headers=owner, json=close).status_code == 204
        assert notify.call_args.args[0].endswith("/internal/disconnect-guests")
    assert client.post(closing, headers=owner, json=close).status_code == 409
    assert client.get(log, headers=owner).json()["items"][0]["action"] == "close_server"
    assert client.get("/api/articles", headers=owner).json()[0]["title"] == "Welcome"
    assert client.get(public_path).status_code == 200
    client.cookies.clear()
    for url in [public_path, "/api/articles", "/api/users/owner"]:
        assert client.get(url).status_code == 401
    assert client.get("/api/sitemap.xml").status_code == 404
    assert client.post(guest).status_code == 401
    assert client.post(opening, headers=owner, json=confirmation).status_code == 204
    assert client.post(guest).status_code == 403
    assert not client.get("/api/instance").json()["search_indexing"]
    assert client.get(public_path).status_code == 200
    assert client.get(path).status_code == 404
    assert not client.get("/api/instance").json()["registration_open"]


    assert client.patch("/api/instance", headers=owner, json=dict(policy, publication_policy="review")).status_code == 204
    draft = dict(title="Review", content="First")
    aid = client.post("/api/articles", headers=owner, json=draft).json()["id"]
    article_url = f"/api/articles/{aid}"
    mine = f"/api/reviews/mine/{aid}"
    assert client.patch(article_url, headers=owner, json=dict(access_state="public")).status_code == 403
    assert client.post(mine, headers=owner, json=draft).status_code == 204
    assert client.get("/api/reviews").status_code in (401, 403)
    decision = "/api/reviews/" + str(client.get("/api/reviews", headers=owner).json()[0]["id"])
    assert client.get(decision, headers=owner).json()["content"] == "First"
    assert client.patch(article_url, headers=owner, json=dict(content="Second")).status_code == 200
    assert client.post(decision+"?approve=true", headers=owner).status_code == 409
    assert client.post(decision+"?approve=false", headers=owner).status_code == 204
    assert client.get(mine, headers=owner).json()["state"] == "declined"
    draft.update(content="Second")
    assert client.post(mine, headers=owner, json=draft).status_code == 204
    assert client.delete(mine, headers=owner).status_code == 204
    assert client.get("/api/reviews", headers=owner).json() == []
    assert client.post(mine, headers=owner, json=draft).status_code == 204
    decision = "/api/reviews/" + str(client.get("/api/reviews", headers=owner).json()[0]["id"])
    assert client.post(decision+"?approve=true", headers=owner).status_code == 204
    assert client.patch(article_url, headers=owner, json=dict(publish_snapshot=draft)).status_code == 403
    assert client.get(article_url, headers=owner).json()["access_state"] == "public"
    assert client.patch("/api/instance", headers=owner, json=dict(policy, publication_policy="all")).status_code == 204
    download = f"/api/articles/{public_id}/download"
    assert client.get(download, headers=owner).status_code == 200
    assert client.patch("/api/instance", headers=owner, json=dict(policy, exports_enabled=False)).status_code == 204
    assert client.get(download, headers=owner).status_code == 403
    ws = {"Authorization": "Bearer " + settings.service_token, "X-User-Token": owner["Authorization"].split()[1]}
    assert client.post(f"/api/articles/{public_id}/collaboration-identity",
                       headers={**ws, "X-File-Sync":"1"}).status_code == 403
    assert client.post(f"/api/articles/{public_id}/collaboration-identity", headers=ws).status_code == 200
    assert client.get("/api/articles").json()[0]["can_download"] is False
    assert client.get(f"/api/file-sync/articles/{public_id}", headers=owner).status_code == 403
    assert client.patch("/api/instance", headers=owner, json=dict(policy, exports_enabled=True)).status_code == 204
    assert client.get(download, headers=owner).status_code == 200
    service = "/api/instance/service"
    change = dict(maintenance=True, announcement="Test", trash_days=7, backup_schedule="off")
    assert client.patch(service, headers=owner, json=change).status_code == 204
    assert client.get("/api/articles").status_code == 503
    assert client.get("/api/instance").json()["announcement"] == "Test"
    assert client.get("/api/instance/overview", headers=owner).status_code == 200
    assert client.get("/api/trash/articles", headers=owner).status_code == 200
    assert client.patch(service, headers=owner, json=dict(change, maintenance=False)).status_code == 204
    assert client.get("/api/articles").status_code == 200
    from identity_fixture import exercise
    app.state.limiter.reset()
    exercise(client, owner, password, member["id"])
    groups = "/api/instance/groups"
    assert client.get(groups).status_code in (401, 403)
    gid = client.post(groups, json={"name":"Class"}, headers=owner).json()["id"]
    batch = "/api/instance/batch"
    rows = "nickname,email\nstudent,noreply@type-club.ru"
    assert client.patch("/api/instance", headers=owner, json=dict(policy, allowed_domains=[])).status_code == 204
    assert client.post(batch, headers=owner, json=dict(content=rows+"\nstudent,user@example.com")).status_code == 409
    result = client.post(batch+f"/invite/csv?group={gid}", headers=owner, content=rows.encode())
    assert result.status_code == 201 and "/reset-password#activate=" in result.text
    listing = client.get("/api/instance/users?group="+str(gid), headers=owner).json()
    assert len(listing) == 1 and listing[0]["groups"] == [gid]
    path_group = f"{groups}/{gid}"
    for join in ("false", "true"):
        assert client.patch(f"{path_group}/{listing[0]['id']}?join={join}", headers=owner).status_code == 204
    assert client.delete(path_group, headers=owner).status_code == 204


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


def check_member_files(client, owner):
    from io import BytesIO
    from openpyxl import load_workbook

    app.state.limiter.reset()
    path = "/api/instance/batch/"
    assert client.post(path+"register/xlsx", headers=owner, content=b"invalid").status_code == 422
    assert client.post(path+"register/csv", headers=owner, content=b"x"*65537).status_code == 413
    oversized = "nickname,email,password\n" + "student,test@example.com,x\n"*51
    assert client.post(path+"register/csv", headers=owner, content=oversized.encode()).json()["detail"] == "format"
    app.state.limiter.reset()
    group = client.post("/api/instance/groups", headers=owner, json={"name":"Students"}).json()["id"]
    password = secrets.token_hex(18) + "a1 "
    url = path + f"register/csv?group={group}"
    csv = f"nickname;email;password\nstudent;test@example.com;{password}"
    assert client.post(url, content=csv.encode()).status_code in (401, 403)
    assert client.post(url, headers=owner, content=csv.encode()).status_code == 403
    policy = dict(registration_open=False, name="Legacy", allowed_domains=[])
    assert client.patch("/api/instance", headers=owner, json=policy).status_code == 204
    invalid = client.post(url, headers=owner, content=(csv+"\nother;user@example.com;x").encode())
    assert invalid.status_code == 422 and invalid.json()["detail"] == "fields:3" and password not in invalid.text
    result = client.post(url, headers=owner, content=csv.encode())
    assert result.status_code == 201 and result.json() == {"created":1}
    duplicate = client.post(url, headers=owner, content=csv.encode())
    assert duplicate.status_code == 409 and duplicate.json()["detail"] == "duplicate:2"
    app.state.limiter.reset()
    for mode, name, email in [("register","student2","user@example.com"), ("invite","student3","noreply@type-club.ru")]:
        url = path + mode + "/xlsx"
        book = load_workbook(BytesIO(client.get(url, headers=owner).content))
        sheet = book.active
        sheet.append([name, email] + ([password] if mode == "register" else []))
        def send():
            content = BytesIO()
            book.save(content)
            return client.post(url + f"?group={group}", headers=owner, content=content.getvalue())
        if mode == "register":
            for value in (123456789, "=1+2"):
                sheet["C2"] = value
                assert send().status_code == 422
            sheet["C2"] = password
        response = send()
        assert response.status_code == 201 and response.headers["cache-control"] == "no-store"
        if mode == "invite":
            out = load_workbook(BytesIO(response.content)).active
            assert out["A2"].value == email and "/reset-password#activate=" in out["B2"].value
        else:
            assert response.json() == {"created":1}
    people = client.get(f"/api/instance/users?group={group}", headers=owner).json()
    assert len(people) == 3 and sum(p["pending"] for p in people) == 1
    for email in ["test@example.com", "user@example.com"]:
        auth = client.post("/api/auth/login", json=dict(email=email, password=password))
        assert auth.status_code == 200
        member = {"Authorization":"Bearer " + auth.json()["access_token"]}
        assert client.get(path+"register/xlsx", headers=member).status_code == 403
    assert password not in client.get("/api/instance/moderation-log", headers=owner).text


def legacy():
    from unittest.mock import patch
    import httpx
    from app.claim_owner import claim
    from app.database import async_session
    from sqlalchemy.ext.asyncio import create_async_engine
    db = create_async_engine(settings.database_url.replace("/instance_test", "/instance_legacy"))
    password = secrets.token_hex(16) + "a1"
    asyncio.run(seed_legacy(db, password))
    async_session.configure(bind=db)
    with patch("app.main.engine", db), TestClient(app) as client:
        status = client.get("/api/instance").json()
        assert not status["administration"]
        assert status["search_indexing"]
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
        assert client.get("/api/instance").json()["administration"]
        assert client.get("/api/auth/me", headers=headers).json()["instance_owner"]
        assert client.patch("/api/instance", headers=headers, json=dict(name="Legacy", registration_open=True, allowed_domains=["other.example.com"])).status_code == 204
        assert client.post("/api/auth/register", json=setup).status_code == 403
        assert client.patch("/api/instance", headers=headers,
                            json=dict(registration_open=False, name="Legacy")).status_code == 204
        assert client.get("/api/articles").json()[0]["title"] == "Existing"
        assert client.post("/api/auth/register", json=setup).status_code == 403
        close = dict(password=password, confirm_private=True, public_articles=1, link_articles=0, listed_projects=1)
        app.state.limiter.reset()
        with patch("httpx.AsyncClient.post", side_effect=httpx.ConnectError("offline")):
            assert client.post("/api/instance/close", headers=headers, json=close).status_code == 204
        assert client.get("/api/instance").json()["private"]
        assert client.get("/api/articles/1/share-link", headers=headers).json()["authenticated_only"]
        assert client.get(f"/api/projects/{rotated}/public").status_code == 401
        assert client.get("/uploads/unknown.png").status_code == 401
        assert client.get(f"/api/projects/{rotated}/public", headers=headers).status_code == 200
        check_member_files(client, headers)
        client.portal.call(db.dispose)


async def previous_storage_schema():
    # Recreate an existing self-host with quotas before the reporting fields existed.
    conn = await asyncpg.connect(url)
    try:
        assert await conn.fetchval("SELECT current_database()") == "instance_test"
        await conn.execute("""UPDATE typeclub_instance SET image_mb=3, article_mb=27, user_mb=89, server_mb=301;
            ALTER TABLE typeclub_instance DROP COLUMN storage_mode, DROP COLUMN storage_warning,
                                         DROP COLUMN storage_critical""")
        return await conn.fetchval("SELECT to_jsonb(i) FROM typeclub_instance i")
    finally:
        await conn.close()


async def verify_storage_upgrade(before):
    conn = await asyncpg.connect(url)
    try:
        assert before == await conn.fetchval("""SELECT to_jsonb(i) - 'storage_mode' - 'storage_warning' - 'storage_critical'
                                                FROM typeclub_instance i""")
        assert tuple(await conn.fetchrow("SELECT storage_mode, storage_warning, storage_critical FROM typeclub_instance")) == ("auto",15,5)
    finally:
        await conn.close()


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
        previous = asyncio.run(previous_storage_schema())
        with TestClient(app) as restarted:
            restarted.portal.call(verify_storage_upgrade, previous)
            assert not restarted.get("/api/instance").json()["private"]
            assert restarted.get("/uploads/unknown.png").status_code == 404
            restarted.portal.call(engine.dispose)
    legacy()
    print("Private setup, owner, invitations, restricted content, uploads and legacy policy passed")
