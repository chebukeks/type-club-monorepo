import logging
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from email.utils import formataddr
from pathlib import Path

import aiosmtplib
from jinja2 import Environment, FileSystemLoader

from app.config import settings

logger = logging.getLogger(__name__)

_templates = Environment(
    loader=FileSystemLoader(Path(__file__).parent / "templates"),
    autoescape=True,
)


def _render(template_name: str, **kwargs) -> str:
    return _templates.get_template(template_name).render(**kwargs)


async def deliver(to, subject, html, *, host, port, sender, username, password, mode):
    message = MIMEMultipart("alternative")
    message["From"] = formataddr(("Type Club", sender))
    message["To"] = to
    message["Subject"] = subject
    message.attach(MIMEText(html, "html", "utf-8"))
    options = dict(use_tls=mode == "tls", start_tls=True if mode == "starttls" else None)
    if mode == "tls":
        options.pop("start_tls")
    await aiosmtplib.send(message, hostname=host, port=port, username=username or None,
                          password=password or None, timeout=15, **options)


async def deliver_profile(profile, to, subject, html):
    await deliver(to, subject, html, host=profile.host, port=profile.port,
                  sender=profile.sender, username=profile.username,
                  password=profile.password.get_secret_value(), mode=profile.mode)


async def send_email(to: str, subject: str, html: str) -> None:
    if settings.smtp_host:
        mode = "starttls" if settings.smtp_start_tls else "tls" if settings.smtp_use_tls else "relay"
        await deliver(to, subject, html, host=settings.smtp_host, port=settings.smtp_port,
                      sender=settings.smtp_from, username=settings.smtp_user,
                      password=settings.smtp_pass, mode=mode)
        return
    from app.database import async_session
    from app.models import MailConfig
    from app.smtp import unseal
    async with async_session() as db:
        profile = await db.get(MailConfig, 1)
    if profile:
        await deliver_profile(unseal(profile), to, subject, html)


async def send_verification_email(to: str, nickname: str, code: str) -> None:
    html = _render("verify_email.html", nickname=nickname, code=code)
    await send_email(to, f"Код подтверждения Type Club: {code}", html)


async def send_reset_password_email(to: str, nickname: str, token: str) -> None:
    link = f"{settings.frontend_url}/reset-password?token={token}"
    html = _render("reset_password.html", nickname=nickname, link=link)
    await send_email(to, "Reset your password — Type Club", html)


async def send_project_invitation(to: str, inviter: str, project: str, role: str, project_id: int) -> None:
    link = f"{settings.frontend_url.rstrip('/')}/projects/invite/{project_id}"
    html = _render("project_invitation.html", inviter=inviter, project=project, role=role, link=link)
    await send_email(to, "Приглашение в проект / Project invitation — Type Club", html)
