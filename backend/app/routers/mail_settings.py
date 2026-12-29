from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app import mail, smtp
from app.config import settings
from app.database import get_session
from app.instance import instance_config
from app.models import MailConfig, ModerationEvent, User
from app.rate_limit import limiter
from app.routers.auth import get_account_user
from app.routers.instance import owner

router = APIRouter(prefix="/api/instance/mail", dependencies=[Depends(owner)], tags=["instance"])


def writable():
    if settings.smtp_host or not smtp.cipher():
        raise HTTPException(409, "Mail configuration managed by operator")


def read_profile(row):
    try:
        return smtp.unseal(row)
    except ValueError:
        raise HTTPException(503, "Check SMTP encryption key") from None


@router.get("")
async def read(response: Response, db: AsyncSession = Depends(get_session)):
    response.headers["Cache-Control"] = "no-store"
    if settings.smtp_host:
        return {"source": "environment"}
    if not smtp.cipher():
        return {"source": "missing_key"}
    row = await db.get(MailConfig, 1)
    return {"source": "server", "profile": read_profile(row).public() if row else None}


@router.post("/{action}", status_code=204)
@limiter.limit("6/minute")
async def configure(request: Request, action: str, data: smtp.Profile,
                    current: User = Depends(get_account_user), db: AsyncSession = Depends(get_session)):
    writable()
    if action not in ("test", "save"):
        raise HTTPException(404)
    row = await db.get(MailConfig, 1)
    if data.username and not data.password:
        previous = read_profile(row) if row else None
        if not previous or previous.destination() != data.destination():
            raise HTTPException(422, "Re-enter SMTP password")
        data.password = previous.password
    if bool(data.username) != bool(data.password) or (data.mode == "relay" and data.username):
        raise HTTPException(422, "Relay mode requires anonymous access")
    try:
        await mail.deliver_profile(data, current.email, "Type Club SMTP",
                                   "<p>SMTP OK · Type Club</p>")
    except Exception:
        raise HTTPException(502, "SMTP delivery failed") from None
    if action == "save":
        db.add(ModerationEvent(actor_id=current.id, target_id=current.id, action="mail_save"))
        await db.merge(MailConfig(id=1, encrypted=smtp.seal(data)))
        await db.commit()


@router.delete("", status_code=204)
async def disable(db: AsyncSession = Depends(get_session)):
    writable()
    config = await instance_config(db, lock=True)
    if config.registration_open:
        raise HTTPException(409, "Close registration before disabling mail")
    row = await db.get(MailConfig, 1)
    if row:
        db.add(ModerationEvent(actor_id=config.owner_id, target_id=config.owner_id, action="mail_off"))
        await db.delete(row)
        await db.commit()
