import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from html import escape

from sqlalchemy import select

from app.config import settings
from app.database import async_session
from app.mail import send_email
from app.models import Notification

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


async def run_collaboration_mail() -> None:
    if not settings.smtp_host:
        return
    while True:
        try:
            while await _send_due_email():
                pass
        except Exception:
            logger.exception("Could not process collaboration email queue")
        await asyncio.sleep(15)
