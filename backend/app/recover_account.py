"""Issue a short-lived reset link from the private server console."""
import argparse
import asyncio
from datetime import timedelta
from pathlib import Path

from sqlalchemy import update

from app.auth import generate_token
from app.auth_sessions import utcnow
from app.config import settings
from app.models import User, VerificationToken


async def recover(uid: int | None):
    # docker exec does not inherit variables exported by the container's shell.
    if not settings.database_url and Path("/database/password").is_file():
        password = Path("/database/password").read_text().strip()
        settings.database_url = f"postgresql+asyncpg://typeclub:{password}@postgres:5432/typeclub"
    from app.database import async_session
    from app.instance import instance_config
    async with async_session() as db:
        instance = await instance_config(db)
        if not instance.scoped_uploads or not instance.owner_id:
            raise SystemExit("Recovery requires an initialized self-hosted instance.")
        user = await db.get(User, uid if uid is not None else instance.owner_id, with_for_update=True)
        if not user or user.suspended:
            raise SystemExit("Account not available.")
        await db.execute(update(VerificationToken).where(
            VerificationToken.user_id == user.id,
            VerificationToken.purpose.in_(("password_reset", "activation")),
            VerificationToken.used.is_(False)
        ).values(used=True))
        token = generate_token()
        db.add(VerificationToken(user_id=user.id, token=token, purpose="password_reset",
                                 expires_at=utcnow() + timedelta(minutes=15)))
        await db.commit()
        print(f"Account {user.id} (@{user.nickname}), single use, expires in 15 minutes")
        print(settings.frontend_url.rstrip("/") + "/reset-password#activate=" + token)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("user_id", type=int, nargs="?", help="Omit to recover the owner")
    asyncio.run(recover(parser.parse_args().user_id))
