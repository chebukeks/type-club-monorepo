"""Exercise the API handlers against an isolated in-memory relational database."""
import os
import unittest

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/test")
os.environ.setdefault("JWT_SECRET_KEY", "local-test-placeholder-not-for-production")

from app.models import Article, Comment, Notification, Base, CollaborationMember, User
from app.routers import comments, projects as p
from app.routers.notifications import _to_response
from app.routers.articles import update_article
from app.schemas import ArticleUpdateRequest


class Database:
    """Expose the subset of AsyncSession used here without a separate database driver."""
    def __init__(self):
        engine = create_engine("sqlite://")
        with engine.connect() as conn:
            conn.exec_driver_sql("PRAGMA foreign_keys = ON")
        Base.metadata.create_all(engine)
        self.session = Session(engine, expire_on_commit=False)
        self.add = self.session.add

    def __getattr__(self, key):
        async def call(*args, **kwargs):
            return getattr(self.session, key)(*args, **kwargs)
        return call


class Projects(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = Database()
        self.addCleanup(self.db.session.bind.dispose)
        self.addCleanup(self.db.session.close)
        self.owner = User(nickname="owner", email="user@example.com", password_hash="unused")
        self.member = User(nickname="member", email="test@example.com", password_hash="unused")
        self.db.add(self.owner)
        self.db.add(self.member)
        await self.db.flush()
        for state in ("private", "link", "public"):
            self.db.add(Article(author_id=self.owner.id, title=state, slug=state, access_state=state))
        self.pid = (await p.create(p.Name(name="Wiki"), self.db, self.owner))["id"]

    async def test_reply_only_notifies_target(self):
        db, owner, member = self.db, self.owner, self.member
        reader = User(nickname="reader", email="support@example.com", password_hash="unused")
        db.add(reader)
        await db.flush()

        async def post(user, parent=None, aid=3):
            data = comments.CommentCreateRequest(content="text", reply_to_id=parent)
            return await comments.create_comment(aid, data, user, db)

        original = await post(member)
        reply = await post(reader, original.id)
        self.assertEqual(reply.reply_to.nickname, member.nickname)
        await post(reader, reply.id)
        own = await post(owner)
        await post(member, own.id)
        with self.assertRaises(HTTPException):
            await post(member, own.id, 2)
        notifications = list(await db.scalars(select(Notification).order_by(Notification.id)))
        self.assertEqual([(n.type, n.user_id) for n in notifications], [
            ("comment", owner.id), ("comment_reply", member.id), ("comment_reply", owner.id)])
        self.assertTrue(_to_response(notifications[1]).link.endswith(f"#comment-{reply.id}"))
        page = await comments.list_comments(Response(), 3, focus_id=reply.id, sort="newest",
                                            page=1, size=1, current_user=member, session=db)
        self.assertEqual(len(page), 1)
        self.assertEqual(page[0].reply_to.id, original.id)
        await db.delete(await db.get(Comment, original.id))
        await db.commit()
        db.session.expire_all()
        saved = await db.get(Comment, reply.id)
        self.assertIsNotNone(saved)
        self.assertIsNone(saved.reply_to_id)

    async def test_project_reply_scope_and_notifications(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        await p.invite(pid, p.Invitation(nickname="member", role="editor"), db, owner)
        await p.accept(pid, db, member)
        await p.send(pid, p.Message(body="first"), db, member)
        mid = (await p.messages(pid, db, owner))[0]["id"]
        reply = p.Message(body="second", reply_to_id=mid)
        await p.send(pid, reply, db, owner)
        await p.send(pid, reply, db, member)
        self.assertEqual((await p.messages(pid, db, owner))[0]["reply_to"]["text"], "first")
        other = (await p.create(p.Name(name="Other"), db, owner))["id"]
        with self.assertRaises(HTTPException):
            await p.send(other, reply, db, owner)
        await p.revoke(pid, member.id, db, owner)
        await p.send(pid, reply, db, owner)
        notifications = list(await db.scalars(select(Notification)))
        self.assertEqual([(n.type, n.user_id) for n in notifications], [("project_reply", member.id)])
        self.assertEqual(_to_response(notifications[0]).link, f"/my-articles?chat={pid}&message={mid + 1}")

    async def test_access_and_visibility(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        await p.place(pid, 1, p.Placement(folder="World / Cities"), db, owner)
        await p.invite(pid, p.Invitation(nickname="member", role="co_author"), db, owner)
        self.assertFalse((await p.projects(db, member))[0]["accepted"])
        with self.assertRaises(HTTPException):
            await p.detail(pid, db, member)
        with self.assertRaises(HTTPException):
            await p.public_project(pid, db)
        await p.accept(pid, db, member)
        await p.place(pid, 2, p.Placement(), db, owner)
        await p.place(pid, 3, p.Placement(), db, owner)
        self.assertEqual(len((await p.detail(pid, db, member))["articles"]), 3)
        self.assertEqual(len(list(await db.scalars(select(CollaborationMember)))), 3)
        with self.assertRaises(HTTPException):
            await p.visibility(pid, True, db, member)
        await p.visibility(pid, True, db, owner)
        self.assertEqual([a["id"] for a in (await p.public_project(pid, db))["articles"]], [3])
        await p.send(pid, p.Message(body="hello"), db, member)
        self.assertEqual((await p.messages(pid, db, owner))[0]["body"], "hello")
        await p.remove(pid, 2, db, owner)
        self.assertEqual(len(list(await db.scalars(select(CollaborationMember)))), 2)
        await p.revoke(pid, member.id, db, owner)
        self.assertEqual(list(await db.scalars(select(CollaborationMember))), [])
        with self.assertRaises(HTTPException):
            await p.messages(pid, db, member)

    async def test_direct_grants_survive_project_removal(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        db.add(CollaborationMember(article_id=1, user_id=member.id, accepted=True, role="editor"))
        await p.place(pid, 1, p.Placement(), db, owner)
        await p.invite(pid, p.Invitation(nickname="member", role="co_author"), db, owner)
        await p.accept(pid, db, member)
        await p.revoke(pid, member.id, db, owner)
        self.assertEqual((await db.scalar(select(CollaborationMember))).role, "editor")

    async def test_import_preserves_markdown(self):
        data = p.Draft(title="City", content="    code  \n", folder="World / Cities")
        result = await p.draft(self.pid, data, self.db, self.owner)
        article = await self.db.get(Article, result["id"])
        self.assertEqual(article.content, "    code  \n")
        self.assertEqual(article.access_state, "private")
        items = await p.contents(self.db, self.pid)
        self.assertEqual(items[0]["folder"], "World/Cities")
        self.assertNotIn("content", items[0])

    async def test_release_date(self):
        async def patch(**changes):
            return await update_article(1, ArticleUpdateRequest(**changes), self.owner, self.db)
        first = (await patch(access_state="public")).published_at
        self.assertIsNotNone(first)
        self.assertEqual((await patch(access_state="public", slug="renamed")).published_at, first)
        await patch(access_state="link")
        self.assertGreater((await patch(access_state="public")).published_at, first)
