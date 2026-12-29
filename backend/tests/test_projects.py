"""Exercise the API handlers against an isolated in-memory relational database."""
import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/test")
os.environ.setdefault("JWT_SECRET_KEY", "local-test-placeholder-not-for-production")

from app.models import Article, Comment, Notification, Base, CollaborationMember, ProjectMember, User
from app.tasks.collaboration_mail import _send_project_invitation
from app.routers import articles, comments, og, projects as p
from app.routers.notifications import _to_response
from app.routers.articles import update_article
from app.schemas import ArticleCreateRequest, ArticleUpdateRequest, PublicationOptions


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
        from app.models import Instance
        self.db = Database()
        self.db.add(Instance(id=1))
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

    async def test_suggestion_key_cannot_replace_content(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        from app.schemas import ArticleSuggestionRequest, ApiKeyCreateRequest

        key = ApiKeyCreateRequest(name="Advisor", scopes=["articles:read", "articles:suggest"])
        self.owner._api_key = SimpleNamespace(scopes=",".join(key.scopes))
        data = ArticleSuggestionRequest(target_text="old", replacement_text="new")
        with patch.object(articles.httpx.AsyncClient, "post", new_callable=AsyncMock) as post:
            post.return_value.status_code = 204
            await articles.propose_suggestion(1, data, self.owner, self.db)
            self.assertEqual(post.await_args.kwargs["json"]["authorId"], self.owner.id)
        with self.assertRaises(HTTPException) as denied:
            await update_article(1, ArticleUpdateRequest(content="new"), self.owner, self.db)
        self.assertEqual(denied.exception.status_code, 403)
        self.owner._api_key.scopes = "articles:read"
        with self.assertRaises(HTTPException) as denied:
            await articles.propose_suggestion(1, data, self.owner, self.db)
        self.assertEqual(denied.exception.status_code, 403)

    async def test_my_articles_project_filter(self):
        from types import SimpleNamespace

        async def listing(user, **filters):
            response = Response()
            items = await articles.list_my_articles(
                response, page=1, size=1, q=None, roles=None, access=None,
                current_user=user, session=self.db, **filters)
            return int(response.headers["X-Total-Count"]), items

        await p.place(self.pid, 1, p.Placement(), self.db, self.owner)
        await p.place(self.pid, 2, p.Placement(), self.db, self.owner)
        self.assertEqual((await listing(self.owner))[0], 3)
        count, rows = await listing(self.owner, in_project=False)
        self.assertEqual((count, rows[0].id), (1, 3))
        count, rows = await listing(self.owner, in_project=True)
        self.assertEqual(count, 2)
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0].project_id, rows[0].project_name), (self.pid, "Wiki"))
        await p.invite(self.pid, p.Invitation(nickname="member", role="editor"), self.db, self.owner)
        self.assertEqual((await listing(self.member, in_project=True))[0], 0)
        await p.accept(self.pid, self.db, self.member)
        self.assertEqual((await listing(self.member, in_project=True))[0], 2)
        self.assertEqual((await listing(self.member, in_project=False))[0], 0)
        # Article access alone does not grant access to project metadata.
        other = User(nickname="guest", email="support@example.com", password_hash="unused")
        self.db.add(other)
        await self.db.flush()
        self.db.add(CollaborationMember(article_id=1, user_id=other.id, role="editor", accepted=True))
        await self.db.flush()
        self.assertEqual((await listing(other, in_project=False))[0], 0)
        count, rows = await listing(other, in_project=True)
        self.assertEqual((count, rows[0].id, rows[0].project_name), (1, 1, None))
        self.owner._api_key = SimpleNamespace(scopes="articles:read")
        self.assertIsNone((await listing(self.owner))[1][0].project_name)
        with self.assertRaises(HTTPException):
            await listing(self.owner, in_project=True)

    def test_board_scope_dependencies(self):
        from app.schemas import ApiKeyCreateRequest
        for scopes in (["board:read"], ["projects:read", "board:move"]):
            with self.assertRaises(ValueError):
                ApiKeyCreateRequest(name="Board", scopes=scopes)
        ApiKeyCreateRequest(name="Board", scopes=["projects:read", "board:read", "board:move"])

    async def test_board_rights_and_publication(self):
        pid, db = self.pid, self.db
        await p.place(pid, 1, p.Placement(), db, self.owner)
        await p.invite(pid, p.Invitation(nickname="member", role="editor"), db, self.owner)
        await p.accept(pid, db, self.member)
        change = p.StageChange(expected="idea", stage="ready")
        with self.assertRaises(HTTPException) as invalid:
            await p.update_member(pid, self.member.id, p.Membership(role="editor", permissions=["board_move"]), db, self.owner)
        self.assertEqual(invalid.exception.status_code, 422)
        await p.place(pid, 3, p.Placement(), db, self.owner)
        self.assertNotIn("board_stage", (await p.contents(db, pid, public=True))[0])
        self.assertNotIn("board_stage", (await p.detail(pid, db, self.member))["articles"][0])
        for permissions in (["board_read"], ["board_read", "board_move"]):
            await p.update_member(pid, self.member.id, p.Membership(role="editor", permissions=permissions), db, self.owner)
            card = (await p.detail(pid, db, self.member))["articles"][0]
            self.assertEqual((card["board_stage"], card["my_role"]), ("idea", "editor"))
            if "board_move" not in permissions:
                with self.assertRaises(HTTPException) as denied:
                    await p.move_card(pid, 1, change, db, self.member)
                self.assertEqual(denied.exception.status_code, 403)
        await p.move_card(pid, 1, change, db, self.member)
        self.assertEqual((await db.get(Article, 1)).access_state, "private")
        with self.assertRaises(HTTPException) as stale:
            await p.move_card(pid, 1, change, db, self.owner)
        self.assertEqual(stale.exception.status_code, 409)

    async def test_columns_and_archive_keep_article_and_reject_stale_changes(self):
        pid, db, owner = self.pid, self.db, self.owner
        await p.place(pid, 3, p.Placement(), db, owner)
        key = (await p.add_column(pid, p.ColumnName(name="Next"), db, owner))["id"]
        with self.assertRaises(HTTPException):
            await p.add_column(pid, p.ColumnName(name=" next "), db, owner)
        await p.move_card(pid, 3, p.StageChange(expected="idea", stage=key), db, owner)
        rename = p.RenameColumn(name="Later", expected="Next")
        await p.rename_column(pid, key, rename, db, owner)
        with self.assertRaises(HTTPException):
            await p.rename_column(pid, key, rename, db, owner)
        await p.archive_card(pid, 3, p.ArchiveChange(expected=key, archived=True), db, owner)
        with self.assertRaises(HTTPException):
            await p.move_card(pid, 3, p.StageChange(expected=key, stage="review"), db, owner)
        with self.assertRaises(HTTPException):
            await p.remove_column(pid, key, p.RemoveColumn(expected="Later"), db, owner)
        await p.remove_column(pid, key, p.RemoveColumn(expected="Later", destination="ready"), db, owner)
        card = (await p.detail(pid, db, owner))["articles"][0]
        self.assertTrue(card["board_archived"])
        self.assertEqual(card["board_stage"], "ready")
        public = (await p.contents(db, pid, public=True))[0]
        self.assertEqual(public["id"], 3)
        self.assertNotIn("board_archived", public)
        await p.archive_card(pid, 3, p.ArchiveChange(expected="ready", archived=False), db, owner)
        for stage in ("idea", "writing", "review"):
            await p.remove_column(pid, stage, p.RemoveColumn(expected=None), db, owner)
        with self.assertRaises(HTTPException):
            await p.remove_column(pid, "ready", p.RemoveColumn(expected=None), db, owner)
        await p.place(pid, 1, p.Placement(), db, owner)
        await p.draft(pid, p.Draft(title="New"), db, owner)
        cards = (await p.detail(pid, db, owner))["articles"]
        self.assertEqual(len(cards), 3)
        self.assertTrue(all(c["board_stage"] == "ready" and not c["board_archived"] for c in cards))

    async def test_board_controls_are_independent(self):
        pid, db, owner, member = self.pid, self.db, self.owner, self.member
        await p.place(pid, 1, p.Placement(), db, owner)
        await p.invite(pid, p.Invitation(nickname="member", role="editor"), db, owner)
        await p.accept(pid, db, member)
        self.assertNotIn("board_columns", await p.detail(pid, db, member))
        async def grant(*permissions):
            await p.update_member(pid, member.id, p.Membership(role="editor", permissions=set(permissions)), db, owner)
        with self.assertRaises(HTTPException):
            await grant("board_archive")
        await grant("board_read", "board_archive", "board_add_column")
        await p.archive_card(pid, 1, p.ArchiveChange(expected="idea", archived=True), db, member)
        key = (await p.add_column(pid, p.ColumnName(name="Later"), db, member))["id"]
        with self.assertRaises(HTTPException):
            await p.archive_card(pid, 1, p.ArchiveChange(expected="idea", archived=False), db, member)
        with self.assertRaises(HTTPException):
            await p.rename_column(pid, key, p.RenameColumn(expected="Later", name="Next"), db, member)
        with self.assertRaises(HTTPException):
            await p.remove_column(pid, key, p.RemoveColumn(expected="Later"), db, member)
        await grant("board_read", "board_restore", "board_delete_column")
        await p.archive_card(pid, 1, p.ArchiveChange(expected="idea", archived=False), db, member)
        await p.remove_column(pid, key, p.RemoveColumn(expected="Later"), db, member)
        with self.assertRaises(HTTPException):
            await p.remove_column(pid, "idea", p.RemoveColumn(expected=None, destination="ready"), db, member)

    async def test_project_key_scopes_and_invite_privacy(self):
        from types import SimpleNamespace
        from fastapi import FastAPI
        from httpx import ASGITransport, AsyncClient
        from app.routers.auth import get_current_user

        await p.place(self.pid, 1, p.Placement(), self.db, self.owner)
        await p.generate_link(self.pid, "editor", self.db, self.owner)
        self.owner.email_verified = True
        key = SimpleNamespace(scopes="articles:read,articles:write,articles:manage")
        self.owner._api_key = key
        app = FastAPI()
        app.include_router(p.router)
        app.dependency_overrides[get_current_user] = lambda: self.owner
        app.dependency_overrides[p.get_session] = lambda: self.db
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as client:
            path = f"/api/projects/{self.pid}"
            self.assertEqual((await client.get(path)).status_code, 403)
            key.scopes = "projects:read"
            self.assertEqual((await client.get(path)).json()["links"], {})
            self.assertEqual((await client.get(path + "/messages")).status_code, 403)
            self.assertEqual((await client.post(path + "/folders", json={"folder": "A"})).status_code, 403)
            self.assertNotIn("board_stage", (await client.get(path)).json()["articles"][0])
            route = path + "/articles/1/stage"
            body = {"expected": "idea", "stage": "review"}
            key.scopes = "projects:read,board:read"
            self.assertEqual((await client.get(path)).json()["articles"][0]["board_stage"], "idea")
            self.assertEqual((await client.patch(route, json=body)).status_code, 403)
            key.scopes += ",board:move"
            self.assertEqual((await client.patch(route, json=body)).status_code, 200)
            key.scopes = "projects:write"
            self.assertEqual((await client.post(path + "/folders", json={"folder": "A"})).status_code, 200)
            self.assertEqual((await client.post(path + "/articles/1", json={})).status_code, 403)
            key.scopes = "chat:read"
            self.assertEqual((await client.get(path + "/messages")).status_code, 200)
            self.assertEqual((await client.post(path + "/messages", json={"body": "Hello"})).status_code, 403)

    async def test_checkbox_scopes_preserve_existing_keys(self):
        from types import SimpleNamespace
        from app.schemas import TaskStateRequest

        payload = TaskStateRequest(task_id="1:2:0", checked=True)
        for scopes, expected in (("articles:read", 403), ("articles:read, articles:write", 404),
                                 ("tasks:write", 404)):
            self.owner._api_key = SimpleNamespace(scopes=scopes)
            # Authorized keys reach the article lookup without contacting a live server.
            with self.assertRaises(HTTPException) as error:
                await articles.update_task_state(999, payload, self.owner, self.db)
            self.assertEqual(error.exception.status_code, expected)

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

    async def test_project_invitation_email(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        with patch.object(p.config, "smtp_host", "localhost"), patch("app.mail.send_email") as send:
            await p.invite(pid, p.Invitation(nickname="member", role="editor"), db, owner)
            with self.assertRaises(HTTPException):
                await p.invitation(pid, db, owner)
            preview = await p.invitation(pid, db, member)
            self.assertFalse(preview["already_joined"])
            self.assertEqual(preview["nickname"], "owner")
            await p.update_member(pid, member.id, p.Membership(role="co_author", permissions=[]), db, owner)
            self.assertTrue(await _send_project_invitation(db))
            self.assertFalse(await _send_project_invitation(db))
            send.assert_awaited_once()
            to, _, html = send.await_args.args
            self.assertEqual(to, member.email)
            self.assertIn(f"/projects/invite/{pid}", html)
            self.assertIn("co-author", html)
            self.assertIn("Wiki", html)
            self.assertIn("@owner", html)
            await p.accept(pid, db, member)
            self.assertTrue((await p.invitation(pid, db, member))["already_joined"])

    async def test_invitation_retry_and_cancellation(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        invitation = p.Invitation(nickname="member", role="editor")
        with patch.object(p.config, "smtp_host", "localhost"), patch("app.mail.send_email", side_effect=OSError) as send:
            await p.invite(pid, invitation, db, owner)
            self.assertTrue(await _send_project_invitation(db))
            self.assertIsNotNone((await db.get(ProjectMember, (pid, member.id))).email_due_at)
            self.assertFalse(await _send_project_invitation(db))
            await p.revoke(pid, member.id, db, owner)
            with self.assertRaises(HTTPException):
                await p.invitation(pid, db, member)
            await p.invite(pid, invitation, db, owner)
            await p.accept(pid, db, member)
            self.assertFalse(await _send_project_invitation(db))
            send.assert_awaited_once()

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
        notifications = list(await db.scalars(select(Notification).order_by(Notification.id)))
        self.assertEqual([(n.type, n.user_id) for n in notifications], [
            ("project_invite", member.id), ("project_reply", member.id)])
        invite = _to_response(notifications[0])
        self.assertEqual(invite.link, f"/projects/invite/{pid}")
        self.assertEqual(invite.message, "Wiki")
        self.assertEqual(invite.sender_id, owner.id)
        self.assertEqual(_to_response(notifications[1]).link, f"/my-articles?chat={pid}&message={mid + 1}")

    async def test_sidebar_placement_and_folder_permissions(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        self.assertIn("manage_folders", (await p.projects(db, owner, tree=True))[0]["permissions"])
        await p.invite(pid, p.Invitation(nickname="member", role="editor"), db, owner)
        self.assertNotIn("permissions", (await p.projects(db, member, tree=True))[0])
        await p.accept(pid, db, member)
        await p.update_member(pid, member.id, p.Membership(role="editor", permissions=["create_articles"]), db, owner)
        await p.create_folder(pid, p.Placement(folder="A/B"), db, owner)
        await p.place(pid, 1, p.Placement(folder="A"), db, owner)
        aid = (await p.draft(pid, p.Draft(title="Note", folder="A/B"), db, member))["id"]
        row = (await p.projects(db, member, tree=True))[0]
        self.assertEqual(row["permissions"], ["create_articles"])
        self.assertEqual(next(a["folder"] for a in row["articles"] if a["id"] == aid), "A/B")
        with self.assertRaises(HTTPException):
            await p.place(pid, aid, p.Placement(folder="A"), db, member)
        await p.place(pid, aid, p.Placement(folder="A"), db, owner)
        await p.change_folder(pid, p.Folder(path="A", name="Docs"), db, owner)
        self.assertEqual({a["folder"] for a in await p.contents(db, pid)}, {"Docs"})
        await p.change_folder(pid, p.Folder(path="Docs"), db, owner)
        self.assertEqual({a["folder"] for a in await p.contents(db, pid)}, {""})

    async def test_access_and_visibility(self):
        db, pid, owner, member = self.db, self.pid, self.owner, self.member
        await p.place(pid, 1, p.Placement(folder="World / Cities"), db, owner)
        await p.invite(pid, p.Invitation(nickname="member", role="co_author"), db, owner)
        self.assertFalse((await p.projects(db, member))[0]["accepted"])
        with self.assertRaises(HTTPException):
            await p.detail(pid, db, member)
        with self.assertRaises(HTTPException):
            await p.public_project(str(pid), db)
        await p.accept(pid, db, member)
        await p.place(pid, 2, p.Placement(), db, owner)
        await p.place(pid, 3, p.Placement(), db, owner)
        self.assertEqual(len((await p.detail(pid, db, member))["articles"]), 3)
        self.assertEqual(len(list(await db.scalars(select(CollaborationMember)))), 3)
        with self.assertRaises(HTTPException):
            await p.visibility(pid, True, db, member)
        await p.visibility(pid, True, db, owner)
        token = (await p.detail(pid, db, owner))["reader_token"]
        self.assertRegex(token, r"^[A-Za-z0-9_-]{32}$")
        self.assertEqual([a["id"] for a in (await p.public_project(token, db))["articles"]], [3])
        with self.assertRaises(HTTPException):
            await p.public_project(str(pid), db)
        with self.assertRaises(HTTPException):
            await p.rotate_reader_link(pid, db, member)
        await p.visibility(pid, True, db, owner, include_links=True)
        self.assertEqual(sorted(a["id"] for a in (await p.public_project(token, db))["articles"]), [2, 3])
        new = (await p.rotate_reader_link(pid, db, owner))["reader_token"]
        self.assertNotEqual(token, new)
        with self.assertRaises(HTTPException):
            await p.public_project(token, db)
        self.assertEqual((await p.public_project(new, db))["name"], "Wiki")
        await p.visibility(pid, False, db, owner)
        with self.assertRaises(HTTPException):
            await p.public_project(new, db)
        await p.visibility(pid, True, db, owner)
        self.assertNotEqual((await p.detail(pid, db, owner))["reader_token"], new)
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

    async def test_reader_never_receives_local_notes(self):
        db, owner, member = self.db, self.owner, self.member
        notes = (
            '<span class="suggestion-note" data-note-id="local" data-sug-author-id="0" '
            'data-sug-author-name="Anonymous" data-note-text="secret > line&#10;two" '
            'data-replies="%5B%22private-reply%22%5D"></span>'
            '<span class="suggestion-note" data-od-id="old" data-sug-note-text="legacy"></span>'
            '<span class="suggestion-note" data-sug-author-id="42" data-note-text="draft"></span>'
        )
        before, after = '# Title\n\n- **one**', ' and <span class="other">two</span>  \n'
        source = before + notes + after
        clean = before + after
        publication = PublicationOptions(download_roles=["reader", "co_author", "editor"], checkbox_mode="disabled")
        created = await articles.create_article(ArticleCreateRequest(
            title="Notes", slug="notes", content=source, access_state="link", publication=publication), owner, db)
        aid = created.id
        signature = f' data-sug-author-id="{owner.id}" data-sug-author-name="owner"'
        source = source.replace(' data-sug-author-id="0" data-sug-author-name="Anonymous"', '')
        source = source.replace('class="suggestion-note"', 'class="suggestion-note"' + signature, 2)
        self.assertEqual(created.content, source)
        grant = CollaborationMember(article_id=aid, user_id=member.id, role="editor", accepted=False)
        db.add(grant)
        await db.commit()
        db.session.expire_all()
        for state in ("link", "public"):
            await update_article(aid, ArticleUpdateRequest(access_state=state), owner, db)
            for reader in (None, member):
                self.assertEqual((await articles.get_article(aid, reader, db)).content, clean)
                self.assertEqual((await articles.get_article_by_path("owner", "notes", reader, db)).content, clean)
                self.assertEqual((await articles.download_article(aid, reader, db))["content"], clean)
            from starlette.requests import Request
            request = Request({"type": "http", "path": "/", "headers": [], "query_string": b""})
            preview = await og.og_article("owner", "notes", request, db)
            self.assertNotIn(b"secret", preview.body)
            self.assertNotIn(b"private-reply", preview.body)
            self.assertEqual((await articles.get_article(aid, owner, db)).content, source)
            self.assertEqual((await articles.download_article(aid, owner, db, include_notes=False))["content"], clean)
            self.assertEqual((await articles.download_article(aid, owner, db, include_notes=True))["content"], source)
        grant.accepted = True
        for role in ("editor", "co_author"):
            grant.role = role
            await db.commit()
            self.assertEqual((await articles.get_article(aid, member, db)).content, source)
            self.assertEqual((await articles.download_article(aid, member, db))["content"], source)
            self.assertEqual((await articles.download_article(aid, member, db, include_notes=False))["content"], clean)
        self.assertEqual((await db.get(Article, aid)).content, source)

    async def test_server_visibility_limits_apply_to_projects_and_article_updates(self):
        from app.models import Instance
        config = await self.db.get(Instance, 1)
        config.publication_policy = "links"
        aid = (await p.draft(self.pid, p.Draft(title="Local", content="Text"), self.db, self.owner))["id"]
        for change in (
            lambda: p.settings(self.pid, aid, p.Metadata(title="Local", access_state="public"), self.db, self.owner),
            lambda: update_article(aid, ArticleUpdateRequest(access_state="public"), self.owner, self.db),
        ):
            with self.assertRaises(HTTPException) as denied:
                await change()
            self.assertEqual(denied.exception.status_code, 403)
        await p.settings(self.pid, aid, p.Metadata(title="Local", access_state="link"), self.db, self.owner)
        config.publication_policy = "private"
        await update_article(aid, ArticleUpdateRequest(access_state="private"), self.owner, self.db)
        with self.assertRaises(HTTPException) as denied:
            await update_article(aid, ArticleUpdateRequest(access_state="link"), self.owner, self.db)
        self.assertEqual(denied.exception.status_code, 403)

    async def test_publish_imported_notes_with_publisher_identity(self):
        db, owner, member = self.db, self.owner, self.member
        note = '<span class="suggestion-note" data-sug-author-id="0" data-sug-author-name="Советчик" data-note-text="text"></span>'
        named = '<span class="suggestion-note" data-sug-author-id="0" data-sug-author-name="AI" data-note-text="other"></span>'
        expected = note.replace('id="0"', f'id="{owner.id}"').replace("Советчик", "owner") + named
        aid = (await p.draft(self.pid, p.Draft(title="Local", content=note + named), db, owner))["id"]
        await p.invite(self.pid, p.Invitation(nickname="member", role="editor"), db, owner)
        await p.accept(self.pid, db, member)
        await p.update_member(self.pid, member.id, p.Membership(role="editor", permissions={"manage_articles"}), db, owner)
        with patch.object(p, "notify_collab_server_reload") as reload:
            for visibility in ("link", "public"):
                with self.assertRaises(HTTPException) as denied:
                    await p.settings(self.pid, aid, p.Metadata(title="Rejected", access_state=visibility), db, member)
                self.assertEqual(denied.exception.status_code, 403)
            reload.assert_not_awaited()
            self.assertEqual((await db.get(Article, aid)).title, "Local")
            await p.settings(self.pid, aid, p.Metadata(title="Local", access_state="public"), db, owner)
            reload.assert_awaited_once_with(aid, expected)
            with self.assertRaises(HTTPException) as denied:
                await p.settings(self.pid, aid, p.Metadata(title="Local", access_state="private"), db, member)
            self.assertEqual(denied.exception.status_code, 403)
        self.assertEqual((await articles.get_article(aid, owner, db)).content, expected)
        self.assertEqual((await articles.get_article(aid, None, db)).content, "")

        # A previous desktop version may already have uploaded an unsigned draft.
        article = await db.get(Article, 1)
        article.content = note
        await db.commit()
        with patch.object(articles, "notify_collab_server_reload") as reload:
            saved = await update_article(1, ArticleUpdateRequest(access_state="link"), owner, db)
            self.assertIn(f'data-sug-author-id="{owner.id}" data-sug-author-name="owner"', saved.content)
            reload.assert_awaited_once_with(1, saved.content)

    async def test_migration_idempotent_and_private_articles_stay_private(self):
        from app.publication import backfill_publications
        db = self.db
        blocked = Article(author_id=self.owner.id, title="blocked", slug="blocked", access_state="blocked")
        db.add(blocked)
        await db.commit()
        await db.execute(backfill_publications())
        await db.commit()
        for aid in (1, blocked.id):
            self.assertIsNone((await db.get(Article, aid)).published_title)
        for aid in (2, 3):
            item = await db.get(Article, aid)
            self.assertEqual(item.published_title, item.title)
            self.assertEqual(item.published_content, "")
            item.title = "unreviewed"
            item.content = "unreviewed"
        await db.commit()
        await db.execute(backfill_publications())
        await db.commit()
        for aid in (2, 3):
            item = await articles.get_article(aid, None, db)
            self.assertEqual(item.content, "")
            self.assertNotEqual(item.title, "unreviewed")

    async def test_relative_link_never_reveals_private_target_or_draft_title(self):
        source = (await p.draft(self.pid, p.Draft(title="A", folder="Docs", content="[B](../B.md#top)"),
                                self.db, self.owner))["id"]
        target = (await p.draft(self.pid, p.Draft(title="B", content="draft"), self.db, self.owner))["id"]
        await update_article(source, ArticleUpdateRequest(access_state="public"), self.owner, self.db)
        async def resolve(user=None):
            return await articles.resolve_relative(source, "../B.md#top", bool(user), user, self.db)
        with self.assertRaises(HTTPException):
            await resolve()
        self.assertEqual((await resolve(self.owner))["path"], f"/editor/{target}")
        published = await update_article(target, ArticleUpdateRequest(access_state="link",
            publication=PublicationOptions(download_roles=[], checkbox_mode="disabled", auto_update=False)),
            self.owner, self.db)
        await update_article(target, ArticleUpdateRequest(title="Secret"), self.owner, self.db)
        self.assertEqual((await resolve())["path"], "/owner/" + published.slug)

    async def test_batch_checks_current_author_membership_placement_and_access(self):
        from app.schemas import PublicationSnapshot
        aid = (await p.draft(self.pid, p.Draft(title="Review", content="draft"), self.db, self.owner))["id"]
        request = ArticleUpdateRequest(publication_project=self.pid, expected_access="private",
            publish_snapshot=PublicationSnapshot(title="Review", content="approved"), access_state="link")
        for request_user, candidate in [
            (self.member, request),
            (self.owner, request.model_copy(update={"publication_project": self.pid + 1})),
            (self.owner, request.model_copy(update={"expected_access": "link"})),
        ]:
            with self.assertRaises(HTTPException):
                await update_article(aid, candidate, request_user, self.db)
        result = await update_article(aid, request, self.owner, self.db)
        self.assertEqual((result.access_state, result.content), ("link", "draft"))
        self.assertEqual((await articles.get_article(aid, None, self.db)).content, "approved")

    async def test_project_trash_revokes_grants_and_returns_with_private_listing(self):
        from app.routers import trash
        aid = (await p.draft(self.pid, p.Draft(title="Page", folder="Docs", content="draft"),
                             self.db, self.owner))["id"]
        await p.create_folder(self.pid, p.Placement(folder="Empty"), self.db, self.owner)
        member = ProjectMember(project_id=self.pid, user_id=self.member.id, accepted=True, role="co_author")
        self.db.add(member)
        project = await p.access(self.db, self.pid, self.owner)
        project.listed = True
        await p.reconcile(self.db, project)
        await self.db.commit()
        with self.assertRaises(HTTPException):
            await trash.remove_project(self.pid, self.member, self.db)
        await trash.remove_project(self.pid, self.owner, self.db)
        self.db.session.expunge_all()
        self.assertEqual(await trash.list_projects(self.member, self.db), [])
        self.assertEqual((await trash.list_projects(self.owner, self.db))[0]["id"], self.pid)
        with self.assertRaises(HTTPException):
            await p.detail(self.pid, self.db, self.member)
        self.assertIsNone(await self.db.scalar(select(CollaborationMember).where(CollaborationMember.article_id == aid)))
        self.assertEqual((await self.db.get(Article, aid)).content, "draft")
        await trash.restore_project(self.pid, self.owner, self.db)
        data = await p.detail(self.pid, self.db, self.member)
        self.assertFalse(data["listed"])
        self.assertIn("Empty", data["folders"])
        self.assertEqual(data["articles"][0]["id"], aid)
        self.assertEqual(data["articles"][0]["access_state"], "private")

    async def test_trash_is_scoped_preserves_editions_and_expires(self):
        from app.routers import trash
        from datetime import timedelta
        created = await articles.create_article(ArticleCreateRequest(
            title="Before", slug="before", access_state="public", content="Original"), self.owner, self.db)
        aid = created.id
        await articles.delete_article(aid, self.owner, self.db)
        self.db.session.expunge_all()
        self.assertIsNone(await self.db.get(Article, aid))
        self.assertEqual(await trash.list_trash(self.member, self.db), [])
        with self.assertRaises(HTTPException):
            await trash.restore(aid, self.member, self.db)
        await trash.restore(aid, self.owner, self.db)
        restored = await self.db.get(Article, aid)
        self.assertEqual((restored.access_state, restored.published_content), ("private", "Original"))
        await articles.delete_article(aid, self.owner, self.db)
        restored.deleted_at = trash.cutoff() - timedelta(seconds=1)
        await self.db.commit()
        with self.assertRaises(HTTPException):
            await trash.restore(aid, self.owner, self.db)
        await trash.purge_expired(self.db)
        self.assertIsNone(await self.db.scalar(select(Article).where(
            Article.id == aid).execution_options(include_trashed=True)))

    async def test_reader_version_matches_article_timestamp(self):
        from datetime import datetime, timezone
        from fastapi import FastAPI
        from httpx import ASGITransport, AsyncClient

        article = await self.db.get(Article, 3)
        article.publication_updated_at = datetime.now(timezone.utc)
        await self.db.flush()
        # Read both values back from SQLite, which stores naive datetimes.
        await self.db.refresh(article)
        app = FastAPI()
        app.include_router(articles.router)
        app.dependency_overrides[articles.get_optional_user] = lambda: None
        app.dependency_overrides[articles.get_session] = lambda: self.db
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as client:
            response = await client.get("/api/articles/3/publication-version")
            page = await client.get("/api/articles/lookup/owner/public")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertEqual(response.json()["publication_updated_at"], page.json()["publication_updated_at"])

    async def test_automatic_reader_updates(self):
        from app.schemas import SyncStateRequest
        db, owner = self.db, self.owner
        article = await articles.create_article(ArticleCreateRequest(
            title="Live", slug="live", access_state="link", content="Original"), owner, db)
        self.assertTrue(article.publication.auto_update)
        aid = article.id

        async def reader():
            return await articles.get_article_by_path("owner", "live", None, db)

        await articles.sync_state(aid, SyncStateRequest(content="Pending", saved_by=self.member.id), None, db)
        await update_article(aid, ArticleUpdateRequest(title="New title"), owner, db)
        self.assertEqual(((await reader()).title, (await reader()).content), ("New title", "Original"))
        await articles.sync_state(aid, SyncStateRequest(
            content='Saved<span class="suggestion-insert">hidden</span>', saved_by=owner.id), None, db)
        self.assertEqual((await reader()).content, "Saved")
        options = PublicationOptions(download_roles=[], checkbox_mode="disabled", auto_update=False)
        await update_article(aid, ArticleUpdateRequest(publication=options), owner, db)
        await articles.sync_state(aid, SyncStateRequest(content="Draft", saved_by=owner.id), None, db)
        self.assertEqual((await reader()).content, "Saved")
        options.auto_update = True
        await update_article(aid, ArticleUpdateRequest(publication=options), owner, db)
        self.assertEqual((await reader()).content, "Saved")
        await articles.sync_state(aid, SyncStateRequest(content="Next", saved_by=owner.id), None, db)
        self.assertEqual((await reader()).content, "Next")
        version = await articles.publication_version(aid, Response(), db)
        self.assertEqual(version["publication_updated_at"], (await reader()).publication_updated_at)
        with patch.object(articles.settings, "publication_updates_enabled", False):
            await articles.sync_state(aid, SyncStateRequest(content="Paused", saved_by=owner.id), None, db)
        self.assertEqual((await reader()).content, "Next")
        await update_article(aid, ArticleUpdateRequest(access_state="private"), owner, db)
        with self.assertRaises(HTTPException):
            await articles.publication_version(aid, Response(), db)

    async def test_reviewed_snapshot_preserves_concurrent_changes(self):
        from app.schemas import SyncStateRequest, PublicationSnapshot
        db, owner = self.db, self.owner
        created = await articles.create_article(ArticleCreateRequest(
            title="Reviewed", slug="reviewed", access_state="public", content="Original",
            publication=PublicationOptions(download_roles=["reader"], checkbox_mode="disabled", auto_update=False)), owner, db)
        aid = created.id
        self.assertEqual(created.publication_status, "published")
        await articles.sync_state(aid, SyncStateRequest(content="Later edit", saved_by=owner.id), None, db)
        updated = await update_article(aid, ArticleUpdateRequest(title="New draft"), owner, db)
        self.assertEqual(updated.publication_status, "changed")
        self.assertEqual((await articles.get_article(aid, None, db)).content, "Original")
        self.assertEqual((await articles.get_article_by_path("owner", "reviewed", owner, db)).title, "Reviewed")
        self.assertEqual((await articles.download_article(aid, None, db))["content"], "Original")
        self.assertFalse(await articles.list_articles(Response(), 1, 20, "New draft", None, None, db))
        snapshot = PublicationSnapshot(title="Approved", content="Second version")
        with patch.object(articles.settings, "publication_updates_enabled", False):
            with self.assertRaises(HTTPException) as denied:
                await update_article(aid, ArticleUpdateRequest(publish_snapshot=snapshot), owner, db)
            self.assertEqual(denied.exception.status_code, 503)
            self.assertEqual((await articles.get_article(aid, None, db)).content, "Original")
        updated = await update_article(aid, ArticleUpdateRequest(publish_snapshot=snapshot), owner, db)
        self.assertEqual((updated.title, updated.content), ("New draft", "Later edit"))
        self.assertEqual(updated.publication_status, "changed")
        reader = await articles.get_article(aid, None, db)
        self.assertEqual((reader.title, reader.content), ("Approved", "Second version"))
        self.assertIsNone(reader.publication_status)
        hidden = await update_article(aid, ArticleUpdateRequest(access_state="private"), owner, db)
        self.assertEqual(hidden.publication_status, "withdrawn")
        with self.assertRaises(HTTPException):
            await articles.get_article(aid, None, db)

    async def test_unaccepted_changes_are_filtered_from_publications(self):
        from app.reader import reader_markdown
        source = ('one <span class="suggestion-insert"><span class="other">new</span></span>'
                  '<span class="suggestion-delete">old</span> two')
        self.assertEqual(reader_markdown(source), "one old two")
        self.assertEqual(reader_markdown('plain <span class="other">text</span>'),
                         'plain <span class="other">text</span>')

    async def test_shared_task_survives_reordering_without_mutating_the_draft(self):
        from app.schemas import TaskStateRequest, PublicationSnapshot
        from app.publication import capture
        db, owner = self.db, self.owner
        item = await db.get(Article, 3)
        item.checkbox_mode = "document"
        item.content = "Independent draft"
        capture(item, "Tasks", "- [ ] One\n- [ ] Two")
        await db.commit()
        ids = {"3:1:0", "3:2:0"}
        with patch.object(articles, "task_ids", return_value=ids):
            await articles.update_task_state(3, TaskStateRequest(task_id="3:1:0", checked=True), owner, db)
            with self.assertRaises(HTTPException) as stale:
                await articles.update_task_state(3, TaskStateRequest(task_id="3:5:0", checked=True), owner, db)
            self.assertEqual(stale.exception.status_code, 409)
        with patch("app.publication.task_ids", return_value=ids):
            await update_article(3, ArticleUpdateRequest(publish_snapshot=PublicationSnapshot(
                title="Tasks", content="- [ ] Two\n- [ ] One")), owner, db)
        self.assertEqual((await articles.get_article(3, None, db)).shared_tasks, {"3:1:0": True})
        self.assertEqual(item.content, "Independent draft")
        with patch("app.publication.task_ids", side_effect=[ids, {"3:2:0"}]):
            await update_article(3, ArticleUpdateRequest(publish_snapshot=PublicationSnapshot(
                title="Tasks", content="- [ ] Two")), owner, db)
        self.assertEqual(item.shared_tasks, {})

    async def test_release_date(self):
        async def patch(**changes):
            return await update_article(1, ArticleUpdateRequest(**changes), self.owner, self.db)
        first = (await patch(access_state="public")).published_at
        self.assertIsNotNone(first)
        self.assertEqual((await patch(access_state="public", slug="renamed")).published_at, first)
        await patch(access_state="link")
        self.assertGreater((await patch(access_state="public")).published_at, first)
