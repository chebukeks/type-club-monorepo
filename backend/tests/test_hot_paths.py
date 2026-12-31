"""Regression checks for the API read paths and password worker pool."""
import os
import secrets
import threading
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from fastapi import HTTPException, Request, Response
from sqlalchemy import event

from test_projects import Database
from app import auth, request_policy
from app.models import Base, Article, ArticleLike, ArticleView, CollaborationMember, Comment, Instance, User
from app.routers import articles, auth as accounts, file_sync, stats, users
from app.schemas import ArticleUpdateRequest, LoginRequest, SyncStateRequest, UpdateProfileRequest


class HotPaths(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.getenv("HOT_PATH_TEST_DATABASE")
        if url:
            # Exercise the production dialect in a fresh schema. Commits by
            # handlers only release savepoints inside the outer transaction.
            from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
            from sqlalchemy.schema import CreateSchema

            engine = create_async_engine(url)
            self.addAsyncCleanup(engine.dispose)
            conn = await engine.connect()
            self.addAsyncCleanup(conn.close)
            await conn.begin()
            schema = "hot_paths_" + secrets.token_hex(8)
            await conn.execute(CreateSchema(schema))
            await conn.execution_options(schema_translate_map={None: schema})
            await conn.run_sync(Base.metadata.create_all)
            self.db = AsyncSession(conn, expire_on_commit=False, join_transaction_mode="create_savepoint")
            self.addAsyncCleanup(self.db.close)
            self.session = self.db.sync_session
        else:
            self.db = Database()
            self.session = self.db.session
            self.addCleanup(self.session.bind.dispose)
            self.addCleanup(self.session.close)
        self.owner = User(nickname="owner", email="user@example.com", password_hash="unused", email_verified=True)
        self.member = User(nickname="member", email="test@example.com", password_hash="unused")
        self.session.add_all([self.owner, self.member, Instance(id=1, view_tracking=True)])
        await self.db.flush()
        self.request = Request({"type": "http", "headers": [], "client": ("127.0.0.1", 1)})

    async def test_mcp_probe_checks_revocation_without_profile(self):
        import hashlib
        import httpx
        from fastapi import FastAPI
        from app.models import ApiKey

        token = "tc_pat_" + secrets.token_hex(20)
        key = ApiKey(user_id=self.owner.id, name="test", prefix=token[:12],
                     key_hash=hashlib.sha256(token.encode()).hexdigest())
        self.db.add(key)
        await self.db.commit()
        api = FastAPI()
        api.include_router(accounts.router)
        api.dependency_overrides[accounts.get_session] = lambda: self.db
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api), base_url="http://localhost") as client:
            headers = {"Authorization": f"Bearer {token}"}
            result = await client.head("/api/auth/me", headers=headers)
            self.assertEqual(result.status_code, 204)
            self.assertEqual(result.content, b"")
            self.assertEqual(result.headers["cache-control"], "no-store")
            await self.db.delete(key)
            await self.db.commit()
            self.assertEqual((await client.head("/api/auth/me", headers=headers)).status_code, 401)

    async def article(self):
        article = Article(author_id=self.owner.id, title="Draft", slug="post", access_state="public",
                          content="Working copy", published_title="Released", download_roles=["reader", "co_author"],
                          published_content='<span class="suggestion-insert">' + "x" * 5000
                          + '</span>![cover](/uploads/articles/1/cover.jpg)')
        self.db.add(article)
        await self.db.flush()
        aid = article.id
        self.session.add_all([
            Article(author_id=self.owner.id, title="Hidden", slug="hidden", access_state="private"),
            Article(author_id=self.owner.id, title="Deleted", slug="gone", access_state="public",
                    deleted_at=datetime.now(timezone.utc)),
            ArticleLike(article_id=aid, user_id=self.member.id),
            Comment(article_id=aid, user_id=self.owner.id, content="First"),
            Comment(article_id=aid, user_id=self.member.id, content="Second"),
            CollaborationMember(article_id=aid, user_id=self.member.id, role="editor", accepted=True),
            CollaborationMember(article_id=aid, user_id=self.member.id, role="co_author", accepted=False),
        ])
        await self.db.execute(ArticleView.__table__.insert(), [{"article_id": aid}] * 1000)
        await self.db.commit()
        self.session.expunge_all()
        self.loaded = []
        event.listen(self.session, "loaded_as_persistent", lambda _, obj: self.loaded.append(type(obj)))
        return aid

    async def test_list_profile_detail_and_download_rules(self):
        aid = await self.article()
        response = Response()
        queries = []
        event.listen(self.session.bind, "before_cursor_execute", lambda *args: queries.append(args[2]))
        card, = await articles.list_articles(response, 1, 20, None, "OWNER", None, self.db)
        self.assertEqual(len([q for q in queries if q.lstrip().upper().startswith("SELECT")]), 2, queries)
        self.assertEqual(self.loaded, [])
        self.assertEqual(response.headers["X-Total-Count"], "1")
        self.assertEqual((card.title, card.author_nickname, card.cover_url),
                         ("Released", "owner", "/uploads/articles/1/cover.jpg"))
        self.assertEqual((card.view_count, card.like_count, card.comment_count), (1000, 1, 2))
        self.assertTrue(card.can_download)
        member_card, = await articles.list_articles(response, 1, 20, None, None, self.member, self.db)
        self.assertFalse(member_card.can_download)
        mine, = await articles.list_my_articles(response, 1, 20, None, None, None, None, self.member, self.db)
        self.assertEqual((mine.title, mine.my_roles, mine.can_download), ("Draft", ["editor"], False))
        profile, = await users.get_profile_articles(response, "owner", 1, 20, False, None, self.db)
        self.assertEqual(profile, card.model_copy(update={"can_download": False}))
        token = request_policy.exports_enabled.set(False)
        try:
            own, = await articles.list_articles(response, 1, 20, None, None, self.owner, self.db)
            self.assertFalse(own.can_download)
        finally:
            request_policy.exports_enabled.reset(token)
        self.assertEqual(self.loaded, [])
        detail = await articles.get_article_by_path("owner", "post", self.member, self.db)
        self.assertEqual((detail.view_count, detail.like_count, detail.comment_count), (1000, 1, 2))
        self.assertTrue(detail.liked_by_user)
        self.assertEqual(detail.title, "Released")
        editor = await articles.get_article(aid, self.member, self.db)
        self.assertEqual((editor.title, editor.content), ("Draft", "Working copy"))
        saved = await articles.update_article(aid, ArticleUpdateRequest(title="New title"), self.owner, self.db)
        self.assertEqual((saved.title, saved.author_nickname, saved.view_count), ("New title", "owner", 1000))
        self.assertFalse(set(self.loaded) & {ArticleLike, ArticleView, Comment})

    async def test_coauthor_priority_and_visibility(self):
        aid = await self.article()
        self.db.add(CollaborationMember(article_id=aid, user_id=self.member.id, role="co_author",
                                        source="project", accepted=True))
        await self.db.commit()
        response = Response()
        for role in ("editor", "co_author"):
            page = await articles.list_my_articles(response, 1, 1, "Draft", role, "public", None,
                                                   self.member, self.db)
            self.assertEqual(len(page), int(role == "co_author"))
            self.assertEqual(response.headers["X-Total-Count"], str(len(page)))
        self.assertEqual(page[0].my_roles, ["co_author"])
        self.assertTrue(page[0].can_download)
        self.assertEqual((await articles.get_user_role(aid, self.member.id, None, self.db))["role"], "co_author")
        self.assertTrue((await articles.list_articles(response, 1, 1, None, None, self.member, self.db))[0].can_download)
        with self.assertRaises(HTTPException) as denied:
            await articles.get_article_by_path("owner", "hidden", self.member, self.db)
        self.assertEqual(denied.exception.status_code, 403)

    async def test_stats_sync_and_permissions(self):
        aid = await self.article()
        self.assertEqual((await stats.get_views(aid, self.db)).count, 1000)
        for _ in range(2):
            self.assertEqual((await stats.record_view.__wrapped__(self.request, aid, self.db)).count, 1001)
        self.assertTrue((await stats.get_likes(aid, self.member, self.db)).liked)
        self.assertFalse((await stats.get_likes(aid, None, self.db)).liked)
        self.assertEqual((await stats.toggle_like(aid, self.member, self.db)).count, 0)
        self.assertTrue((await stats.toggle_like(aid, self.member, self.db)).liked)
        self.assertEqual(await articles.get_article_content(aid, None, self.db), {"content": "Working copy"})
        self.assertEqual((await articles.get_user_role(aid, self.member.id, None, self.db))["role"], "editor")
        self.assertEqual((await articles.check_access(aid, str(self.owner.id), None, self.db)).role, "co_author")
        self.assertFalse((await articles.check_access(aid, "999", None, self.db)).has_access)
        self.assertNotIn(Article, self.loaded)
        await articles.sync_state(aid, SyncStateRequest(content="", saved_by=self.member.id), None, self.db)
        self.assertEqual(await articles.get_article_content(aid, None, self.db), {"content": ""})
        self.assertEqual((await file_sync.read(aid, self.db, self.owner))["content"], "")
        self.assertFalse(set(self.loaded) & {ArticleView, Comment, CollaborationMember})
        for call, args in ((stats.get_views, ()), (stats.get_likes, (None,)), (articles.get_article_content, (None,))):
            with self.assertRaises(HTTPException) as missing:
                await call(aid + 2, *args, self.db)
            self.assertEqual(missing.exception.status_code, 404)

    async def test_password_workers_and_login(self):
        password = secrets.token_hex(12) + "a1"
        changed = secrets.token_hex(12) + "b2"
        self.owner.password_hash = await auth.hash_password_async(password)
        await self.db.commit()
        loop_thread = threading.get_ident()
        verify = auth.verify_password
        hash_password = auth.hash_password
        threads = []

        def observe(fn):
            def run(*args):
                threads.append(threading.get_ident())
                return fn(*args)
            return run

        async def login(value):
            return await accounts.login.__wrapped__(
                self.request, LoginRequest(email="owner", password=value), self.db)

        with patch.object(auth, "verify_password", observe(verify)), patch.object(
            auth, "hash_password", observe(hash_password)
        ), patch.object(accounts, "issue_session", return_value="issued") as issue:
            with self.assertRaises(HTTPException) as denied:
                await login(changed)
            self.assertEqual(denied.exception.status_code, 401)
            issue.assert_not_awaited()
            with self.assertRaises(HTTPException) as too_long:
                await login("я" * 37)
            self.assertEqual(too_long.exception.status_code, 401)
            self.assertEqual((await login(password)).access_token, "issued")
            await accounts.update_me(UpdateProfileRequest(old_password=password, password=changed,
                                                          confirm_password=changed), self.owner, self.db)
            self.assertEqual((await login(changed)).access_token, "issued")
            with self.assertRaises(HTTPException):
                await login(password)
            self.assertEqual(len(threads), 6)
            self.assertNotIn(loop_thread, threads)
