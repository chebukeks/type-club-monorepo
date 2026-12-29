import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from html import escape

from sqlalchemy import select

from app import smtp
from app.config import settings
from app.database import async_session
from app.mail import send_email, send_project_invitation
from app.models import Notification, Project, ProjectMember, User

logger = logging.getLogger(__name__)


async def _send_due_email() -> bool:
    async with async_session() as session:
        notification = await session.scalar(
            select(Notification)
            .where(Notification.email_due_at <= datetime.now(timezone.utc))
            .order_by(Notification.email_due_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if not notification:
            return False

        data = json.loads(notification.data)
        article_url = f"{settings.frontend_url.rstrip('/')}/editor/{notification.article_id}"
        html = (
            f"<p>{escape(data['nickname'])} завершил(а) сеанс редактирования "
            f"статьи «{escape(data['article_title'])}».</p>"
            f'<p><a href="{escape(article_url)}">Открыть статью в редакторе</a></p>'
        )
        try:
            await send_email(notification.user.email, "Завершён сеанс редактирования — Type Club", html)
            notification.email_due_at = None
        except Exception:
            notification.email_due_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        await session.commit()
        return True


async def _send_project_invitation(session) -> bool:
    # The pending membership is the queue item. Revocation deletes it and
    # acceptance clears the due date, including acceptance via a shared link.
    row = (await session.execute(
        select(ProjectMember, User.email, Project.name)
        .join(User, User.id == ProjectMember.user_id)
        .join(Project, Project.id == ProjectMember.project_id)
        .where(ProjectMember.accepted.is_(False), ProjectMember.email_due_at <= datetime.now(timezone.utc))
        .order_by(ProjectMember.email_due_at)
        .limit(1)
        .with_for_update(of=ProjectMember, skip_locked=True)
    )).first()
    if not row:
        return False
    member, email, project = row
    try:
        await send_project_invitation(email, member.invited_by, project, member.role, member.project_id)
        member.email_due_at = None
    except Exception:
        member.email_due_at = datetime.now(timezone.utc) + timedelta(minutes=5)
    await session.commit()
    return True


async def run_collaboration_mail() -> None:
    while True:
        try:
            while True:
                async with async_session() as session:
                    if not await smtp.enabled(session):
                        break
                    invited = await _send_project_invitation(session)
                if not await _send_due_email() and not invited:
                    break
        except Exception:
            logger.exception("Could not process collaboration email queue")
        await asyncio.sleep(15)
