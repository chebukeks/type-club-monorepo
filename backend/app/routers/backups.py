"""Owner-only access to the self-hosted logical backup worker."""
import re
import time
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.auth import verify_password_async
from app.config import settings
from app.models import User, ModerationEvent
from app.database import get_session
from sqlalchemy.ext.asyncio import AsyncSession
from app.rate_limit import limiter
from app.routers.auth import get_account_user
from app.routers.instance import owner

router = APIRouter(prefix="/api/instance/backups", dependencies=[Depends(owner)], tags=["instance"])
NAME = re.compile(r"(?:auto-)?typeclub-[0-9]{8}-[0-9]{6}\.tar\.gz")
LIMIT = 5


def catalog(root: Path):
    items = sorted((p for p in root.iterdir() if NAME.fullmatch(p.name)
                    and not p.is_symlink() and p.is_file()), reverse=True)
    ready = root / "heartbeat"
    return dict(online=ready.exists() and time.time() - ready.stat().st_mtime < 30,
                running=(root / "queued").exists(), failed=(root / "failed").exists(),
                limit=LIMIT, files=[dict(name=p.name, size=p.stat().st_size) for p in items])


@router.get("")
async def list_backups(response: Response):
    response.headers["Cache-Control"] = "no-store"
    if not settings.backup_dir:
        return {"enabled": False}
    return dict(enabled=True, **catalog(Path(settings.backup_dir)))


class BackupRequest(BaseModel):
    action: Literal["create", "download", "delete"]
    password: str
    name: str = ""


@router.post("")
@limiter.limit("5/minute")
async def manage(request: Request, data: BackupRequest, actor: User = Depends(get_account_user),
                 db: AsyncSession = Depends(get_session)):
    if not settings.backup_dir:
        raise HTTPException(409, "Backups unavailable")
    if len(data.password.encode()) > 72 or not await verify_password_async(data.password, actor.password_hash):
        raise HTTPException(403, "Password confirmation failed")
    root = Path(settings.backup_dir)
    db.add(ModerationEvent(actor_id=actor.id, target_id=actor.id, action="backup_" + data.action))
    if data.action == "create":
        current = catalog(root)
        if not current["online"] or sum(f["name"].startswith("typeclub-") for f in current["files"]) >= LIMIT:
            raise HTTPException(409, "Backup unavailable or limit reached")
        try:
            (root / "queued").touch(exist_ok=False)
        except FileExistsError:
            raise HTTPException(409, "Backup already running") from None
        await db.commit()
        return Response(status_code=202)
    file = root / data.name
    if not NAME.fullmatch(data.name) or file.is_symlink() or not file.is_file():
        raise HTTPException(404, "Backup not found")
    if data.action == "delete":
        file.unlink()
        await db.commit()
        return Response(status_code=204)
    await db.commit()
    return FileResponse(file, filename=file.name, media_type="application/gzip",
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})
